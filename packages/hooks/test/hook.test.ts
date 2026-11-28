import { describe, expect, test } from "bun:test";
import { agents } from "../src/agents";
import { evaluate, failClosed } from "../src/decide";
import { createGatewayClient } from "../src/gateway-client";
import { runHook } from "../src/hook";
import { bashPayload, critical, decision, deps, high, json, mockFetch, refused } from "./helpers";

const parse = (stdout: string) => JSON.parse(stdout).hookSpecificOutput;

describe("Claude Code output mapping", () => {
  test("pass prints nothing and exits 0, so Claude's own permission flow applies", () => {
    expect(agents["claude-code"].output({ outcome: "pass", findings: [] })).toEqual({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
  });

  test("deny / ask / allow map to permissionDecision with the reason", () => {
    for (const outcome of ["deny", "ask", "allow"] as const) {
      const out = agents["claude-code"].output({
        outcome,
        findings: [critical],
        reason: "because",
        source: "gateway",
      });
      expect(out.exitCode).toBe(0);
      const hso = parse(out.stdout);
      expect(hso.hookEventName).toBe("PreToolUse");
      expect(hso.permissionDecision).toBe(outcome);
      expect(hso.permissionDecisionReason).toBe("because");
      // Claude never sees the reason of an allow, so it goes to additionalContext too.
      expect(hso.additionalContext).toBe(outcome === "allow" ? "because" : undefined);
    }
  });
});

describe("leash hook claude-code", () => {
  test("ordinary work: no findings → silent allow with no network call", async () => {
    const { fetch, calls } = mockFetch(() => json({}));
    const result = await runHook("claude-code", bashPayload("ls -la"), deps({ fetch }));
    expect(result).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(calls).toHaveLength(0);
  });

  test("risky: POSTs /v1/decide with bearer token, wait:true, agent identity and findings", async () => {
    const { fetch, calls } = mockFetch(() => json(decision("deny")));
    const result = await runHook(
      "claude-code",
      bashPayload('npx prisma migrate diff --shadow-database-url "$PROD_DATABASE_URL"'),
      deps({ fetch, findings: [critical] }),
    );
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe("http://gateway.test/v1/decide");
    expect(call?.init?.method).toBe("POST");
    expect((call?.init?.headers as Record<string, string> | undefined)?.authorization).toBe(
      "Bearer t0k3n",
    );
    const body = JSON.parse(String(call?.init?.body));
    expect(body).toEqual({
      agent: {
        id: "claude-code@test",
        tool: "claude-code",
        repo: "repo",
        sessionId: "sess-1",
        host: "test",
      },
      action: {
        kind: "shell",
        toolName: "Bash",
        command: 'npx prisma migrate diff --shadow-database-url "$PROD_DATABASE_URL"',
        cwd: "/repo",
        input: { command: 'npx prisma migrate diff --shadow-database-url "$PROD_DATABASE_URL"' },
      },
      findings: [critical],
      wait: true,
    });
    const hso = parse(result.stdout);
    expect(hso.permissionDecision).toBe("deny");
    expect(hso.permissionDecisionReason).toContain("prod_db_write is off for claude-code@test");
    expect(hso.permissionDecisionReason).toContain("prisma.shadow-db-is-prod");
  });

  test("gateway allow (a grant) → allow, naming the grant", async () => {
    const { fetch } = mockFetch(() =>
      json(decision("allow", { reason: "granted for 10 min", grantId: "grt_1" })),
    );
    const hso = parse(
      (await runHook("claude-code", bashPayload("psql"), deps({ fetch, findings: [high] }))).stdout,
    );
    expect(hso.permissionDecision).toBe("allow");
    expect(hso.permissionDecisionReason).toContain("grant grt_1");
  });

  test("the gateway's reason is passed on once, behind a single Leash: prefix", async () => {
    const reasons = {
      allow: "Allowed: Priya approved prod_db_read for claude-code@test for 10 min.",
      deny: "Blocked: Priya denied prod_db_write for claude-code@test.",
      ask: "Blocked: prod_db_write is off for claude-code@test and nobody answered within 120 s.",
    } as const;
    for (const outcome of ["allow", "deny", "ask"] as const) {
      const { fetch } = mockFetch(() => json(decision(outcome, { reason: reasons[outcome] })));
      const hso = parse(
        (await runHook("claude-code", bashPayload("x"), deps({ fetch, findings: [critical] })))
          .stdout,
      );
      expect(hso.permissionDecisionReason).toStartWith(`Leash: ${reasons[outcome]}`);
      expect(hso.permissionDecisionReason).not.toContain("..");
    }
  });

  test("kill switch deny tells the agent to stop", async () => {
    const { fetch } = mockFetch(() =>
      json(decision("deny", { killSwitch: true, reason: "leash_kill_switch is ON" })),
    );
    const hso = parse(
      (await runHook("claude-code", bashPayload("x"), deps({ fetch, findings: [high] }))).stdout,
    );
    expect(hso.permissionDecision).toBe("deny");
    expect(hso.permissionDecisionReason).toContain("kill switch is on");
  });

  test("an unanswered ask stays blocked for critical, falls back to Claude's prompt for high", async () => {
    const { fetch } = mockFetch(() =>
      json(decision("ask", { approvalId: "apr_9", reason: "no one answered" })),
    );
    const crit = parse(
      (await runHook("claude-code", bashPayload("x"), deps({ fetch, findings: [critical] })))
        .stdout,
    );
    expect(crit.permissionDecision).toBe("deny");
    expect(crit.permissionDecisionReason).toContain("apr_9");
    const { fetch: fetch2 } = mockFetch(() =>
      json(decision("ask", { findings: [high], approvalId: "apr_9", reason: "no one answered" })),
    );
    const hi = parse(
      (await runHook("claude-code", bashPayload("x"), deps({ fetch: fetch2, findings: [high] })))
        .stdout,
    );
    expect(hi.permissionDecision).toBe("ask");
  });

  test("unparseable stdin blocks with exit 2 and a stderr reason", async () => {
    const result = await runHook("claude-code", "not json", deps());
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("Leash");
  });

  test("other hook events pass through untouched", async () => {
    const payload = JSON.stringify({
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      tool_input: { command: "x" },
    });
    expect(await runHook("claude-code", payload, deps({ findings: [critical] }))).toEqual({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
  });
});

describe("fail closed", () => {
  test("gateway unreachable: critical → deny with a clear reason", async () => {
    const hso = parse(
      (
        await runHook(
          "claude-code",
          bashPayload("x"),
          deps({ fetch: refused, findings: [critical, high] }),
        )
      ).stdout,
    );
    expect(hso.permissionDecision).toBe("deny");
    expect(hso.permissionDecisionReason).toContain(
      "could not reach its gateway at http://gateway.test",
    );
    expect(hso.permissionDecisionReason).toContain("fails closed");
  });

  test("gateway unreachable: high only → ask (Claude Code's own prompt)", async () => {
    const hso = parse(
      (await runHook("claude-code", bashPayload("x"), deps({ fetch: refused, findings: [high] })))
        .stdout,
    );
    expect(hso.permissionDecision).toBe("ask");
    expect(hso.permissionDecisionReason).toContain("secrets_read");
  });

  test("HTTP errors and malformed answers fail closed too", async () => {
    const responses = [
      () => json({ error: "unauthorized" }, 401),
      () => new Response("<html>oops</html>", { status: 200 }),
      () => json({ outcome: "allow" }),
    ];
    for (const respond of responses) {
      const { fetch } = mockFetch(respond);
      const hso = parse(
        (await runHook("claude-code", bashPayload("x"), deps({ fetch, findings: [critical] })))
          .stdout,
      );
      expect(hso.permissionDecision).toBe("deny");
    }
  });

  test("a revoked token fails closed and says so, not that the gateway is down", async () => {
    const { fetch } = mockFetch(() => json({ error: "Unknown or revoked agent token." }, 401));
    const hso = parse(
      (await runHook("claude-code", bashPayload("x"), deps({ fetch, findings: [critical] })))
        .stdout,
    );
    expect(hso.permissionDecision).toBe("deny");
    expect(hso.permissionDecisionReason).toContain(
      "had its agent token refused by its gateway at http://gateway.test",
    );
    expect(hso.permissionDecisionReason).not.toContain("gateway is down");
  });

  test("a gateway that holds past the approval timeout fails closed", async () => {
    const hanging = mockFetch(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const started = Date.now();
    const verdict = await evaluate(
      { kind: "shell", toolName: "Bash", command: "x" },
      {
        client: createGatewayClient({ url: "http://gateway.test", fetch: hanging.fetch }),
        agent: () => ({ id: "claude-code@test", tool: "claude-code" }),
        timeoutMs: 150,
        classify: () => [critical],
      },
    );
    expect(Date.now() - started).toBeLessThan(2000);
    expect(verdict.outcome).toBe("deny");
    if (verdict.outcome !== "pass")
      expect(verdict.reason).toContain("at http://gateway.test (no answer within");
  });

  test("a classify() crash asks a human instead of guessing", async () => {
    const result = await runHook(
      "claude-code",
      bashPayload("x"),
      deps({
        classify: () => {
          throw new Error("boom");
        },
      }),
    );
    expect(parse(result.stdout).permissionDecision).toBe("ask");
  });

  test("failClosed lists every finding", () => {
    const v = failClosed([critical, high], "down", "http://g");
    expect(v.outcome).toBe("deny");
    if (v.outcome !== "pass") {
      expect(v.reason).toContain("prod_db_write (critical)");
      expect(v.reason).toContain("secrets_read (high)");
    }
  });
});

describe("leash hook opencode", () => {
  const ocPayload = JSON.stringify({
    tool: "bash",
    sessionID: "ses_1",
    args: { command: "cat .env" },
    directory: "/p",
  });

  test("pass → {outcome: pass} without a network call", async () => {
    const { fetch, calls } = mockFetch(() => json({}));
    const out = await runHook("opencode", ocPayload, deps({ fetch }));
    expect(JSON.parse(out.stdout)).toEqual({ outcome: "pass" });
    expect(calls).toHaveLength(0);
  });

  test("deny carries the reason and capabilities; agent tool is opencode", async () => {
    const { fetch, calls } = mockFetch(() => json(decision("deny", { findings: [high] })));
    const out = JSON.parse(
      (await runHook("opencode", ocPayload, deps({ fetch, findings: [high] }))).stdout,
    );
    expect(out.outcome).toBe("deny");
    expect(out.capabilities).toEqual(["secrets_read"]);
    expect(out.reason).toStartWith("Leash: prod_db_write is off for claude-code@test");
    expect(JSON.parse(String(calls[0]?.init?.body)).agent.id).toBe("opencode@test");
  });

  test("unreadable payload → deny", async () => {
    expect(JSON.parse((await runHook("opencode", "{", deps())).stdout).outcome).toBe("deny");
  });
});
