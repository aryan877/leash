import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Approval, ApprovalAnswer } from "@leash/core";
import { parseArgs } from "../src/cli";
import { runHook } from "../src/hook";
import { bashPayload, critical, decision, high } from "./helpers";

const CLI = join(import.meta.dir, "..", "src", "cli.ts");
let home: string;
let server: ReturnType<typeof Bun.serve>;
const seen: { method: string; path: string; auth: string | null; body: unknown }[] = [];
let killOn = false;

const approval: Approval = {
  id: "apr_1",
  createdAt: new Date().toISOString(),
  agent: { id: "claude-code@demo", tool: "claude-code" },
  action: { kind: "shell", toolName: "Bash", command: 'psql "$PROD_DATABASE_URL" -c "select 1"' },
  findings: [{ ...high, capability: "prod_db_read" }],
  status: "pending",
};

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "leash-cli-"));
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body = req.method === "POST" ? await req.json().catch(() => null) : null;
      seen.push({
        method: req.method,
        path: url.pathname + url.search,
        auth: req.headers.get("authorization"),
        body,
      });
      const route = `${req.method} ${url.pathname}`;
      if (route === "GET /health") return Response.json({ ok: true, flagsmith: true });
      if (route === "POST /v1/activity") {
        if (req.headers.get("authorization") !== "Bearer cli-token") {
          return Response.json({ error: "unknown token" }, { status: 401 });
        }
        return new Response(null, { status: 204 });
      }
      if (route === "GET /v1/whoami") {
        if (req.headers.get("authorization") !== "Bearer cli-token") {
          return Response.json(
            { error: "That agent token is unknown or revoked." },
            { status: 401 },
          );
        }
        return Response.json({
          organization: { id: "org_1", name: "Flowtest Co", slug: "flowtest-co" },
          token: { name: "laptop", prefix: "lsh_abcdef" },
        });
      }
      if (route === "GET /v1/kill") return Response.json({ on: killOn });
      if (route === "POST /v1/kill") {
        killOn = (body as { on: boolean }).on;
        return Response.json({
          on: killOn,
          reason: (body as { reason?: string }).reason,
          changedAt: new Date().toISOString(),
        });
      }
      if (route === "GET /v1/approvals") return Response.json([approval]);
      if (route === "POST /v1/approvals/apr_1") {
        const answer = body as ApprovalAnswer;
        return Response.json({
          ...approval,
          status: "approved",
          grantMinutes: answer.minutes,
          decidedBy: answer.by,
        });
      }
      if (route === "GET /v1/grants") return Response.json([]);
      if (route === "POST /v1/decide") return Response.json(decision("deny"));
      return new Response("not found", { status: 404 });
    },
  });
});
afterAll(() => {
  server.stop(true);
  rmSync(home, { recursive: true, force: true });
});

async function leash(
  args: string[],
  stdin?: string,
  extraEnv: Record<string, string> = {},
  cwd: string = home,
) {
  const proc = Bun.spawn([process.execPath, CLI, ...args], {
    cwd,
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env.PATH ?? "",
      HOME: home,
      NO_COLOR: "1",
      LEASH_GATEWAY_URL: `http://127.0.0.1:${server.port}`,
      LEASH_TOKEN: "cli-token",
      // Tests must never reach a real Flagsmith: no CLI unless a test passes a fake one.
      LEASH_FLAGSMITH_CLI: "off",
      // No background flushers outliving a test, unless a test turns activity on.
      LEASH_ACTIVITY: "off",
      ...extraEnv,
    },
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

describe("arg parsing", () => {
  test("flags, values, booleans and --", () => {
    expect(
      parseArgs([
        "grant",
        "a@b",
        "prod_db_read",
        "--minutes",
        "10",
        "--global",
        "--reason=x y",
        "--",
        "--raw",
      ]),
    ).toEqual({
      positionals: ["grant", "a@b", "prod_db_read", "--raw"],
      flags: { minutes: "10", global: true, reason: "x y" },
    });
  });
});

describe("leash CLI (subprocess, against a mock gateway)", () => {
  test("hook claude-code: ordinary work prints nothing", async () => {
    const r = await leash(["hook", "claude-code"], bashPayload("git status"));
    expect(r).toEqual({ stdout: "", stderr: "", code: 0 });
  });

  test("install claude-code --global writes $HOME/.claude/settings.json, idempotently", async () => {
    const first = await leash(["install", "claude-code", "--global"]);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain("created");
    const path = join(home, ".claude", "settings.json");
    expect(existsSync(path)).toBe(true);
    expect(readFileSync(path, "utf8")).toContain("hook claude-code");
    const second = await leash(["install", "claude-code", "--global"]);
    expect(second.stdout).toContain("nothing changed");
  });

  test("install opencode --project", async () => {
    const r = await leash(["install", "opencode", "--project", join(home, "proj")]);
    expect(r.code).toBe(0);
    expect(existsSync(join(home, "proj", ".opencode", "plugins", "leash.ts"))).toBe(true);
  });

  test("kill flips leash_kill_switch with the Flagsmith CLI, and status lists cap_* flags", async () => {
    const fake = join(home, "fake-flagsmith");
    const calls = join(home, "fs-calls.jsonl");
    const state = join(home, "fs-kill.json");
    writeFileSync(state, JSON.stringify({ on: false, reason: null }));
    writeFileSync(
      fake,
      `#!${process.execPath}
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const argv = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ argv, env: Object.keys(process.env).filter((k) => k.startsWith("FLAGSMITH_")) }) + "\\n");
const [a, b, feature] = argv;
if (a === "flag" && b === "get" && feature === "leash_kill_switch") console.log(readFileSync(${JSON.stringify(state)}, "utf8"));
else if (a === "flag" && b === "update" && feature === "leash_kill_switch") {
  writeFileSync(${JSON.stringify(state)}, JSON.stringify({ on: argv.includes("--enable"), reason: argv[argv.indexOf("--value") + 1] }));
} else if (a === "flag" && b === "list") console.log(JSON.stringify([{ flag: "cap_prod_db_read", on: false, mode: "ask", segments: 1, identities: 0 }]));
else { console.error("unknown"); process.exit(1); }
`,
    );
    chmodSync(fake, 0o755);
    const on = await leash(["kill", "on", "--reason", "storm"], undefined, {
      LEASH_FLAGSMITH_CLI: fake,
    });
    expect(on.stdout).toContain("kill switch ON");
    expect(on.stdout).toContain("Flagsmith CLI");
    expect(on.stdout).toContain(
      "flagsmith flag update leash_kill_switch --enable --value storm --yes",
    );
    const logged = readFileSync(calls, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(logged[0].argv).toEqual([
      "flag",
      "update",
      "leash_kill_switch",
      "--enable",
      "--value",
      "storm",
      "--yes",
    ]);
    const status = await leash(["status"], undefined, { LEASH_FLAGSMITH_CLI: fake });
    expect(status.stdout).toContain("cap_prod_db_read");
    expect(status.stdout).toContain("overrides: 1 segment");
    const off = await leash(["kill", "off"], undefined, { LEASH_FLAGSMITH_CLI: fake });
    expect(off.stdout).toContain("kill switch off");
    expect(JSON.parse(readFileSync(state, "utf8")).on).toBe(false);
  });

  test("kill on/off and status via the gateway when there's no Flagsmith CLI", async () => {
    const on = await leash(["kill", "on", "--reason", "storm"]);
    expect(on.stdout).toContain("kill switch ON");
    expect(seen.at(-1)).toMatchObject({
      method: "POST",
      path: "/v1/kill",
      auth: "Bearer cli-token",
      body: { on: true, reason: "storm" },
    });
    const status = await leash(["status"]);
    expect(status.code).toBe(0);
    expect(status.stdout).toContain("kill switch  ON");
    expect(status.stdout).toContain("apr_1");
    await leash(["kill", "off"]);
    expect(killOn).toBe(false);
  });

  test("grant approves the matching pending request", async () => {
    const r = await leash([
      "grant",
      "claude-code@demo",
      "prod_db_read",
      "--minutes",
      "10",
      "--by",
      "Aryan",
    ]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("approved apr_1");
    expect(seen.at(-1)).toMatchObject({
      method: "POST",
      path: "/v1/approvals/apr_1",
      body: { decision: "approve", minutes: 10, by: "Aryan" },
    });
  });

  test("grant with no pending request explains there is no direct grant route", async () => {
    const r = await leash(["grant", "codex@ci", "prod_deploy", "--minutes", "5"]);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("no direct grant route");
  });

  test("status with the gateway down exits 1 and explains fail-closed", async () => {
    const proc = Bun.spawn([process.execPath, CLI, "status"], {
      cwd: home,
      stdout: "pipe",
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home,
        NO_COLOR: "1",
        LEASH_GATEWAY_URL: "http://127.0.0.1:9",
      },
    });
    const out = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(1);
    expect(out).toContain("down");
  });
});

describe("whoami, doctor, uninstall (own HOME)", () => {
  let own: string;
  beforeAll(() => {
    own = mkdtempSync(join(tmpdir(), "leash-doctor-"));
  });
  afterAll(() => rmSync(own, { recursive: true, force: true }));
  const run = (args: string[], env: Record<string, string> = {}) =>
    leash(args, undefined, { HOME: own, ...env }, own);
  const settings = () => join(own, ".claude", "settings.json");

  test("whoami names the organisation and token; a refused token exits 1 and says so", async () => {
    const ok = await run(["whoami"]);
    expect(ok).toMatchObject({ code: 0 });
    expect(ok.stdout).toContain("Flowtest Co (flowtest-co) · token “laptop” lsh_abcdef…");
    const json = JSON.parse((await run(["whoami", "--json"])).stdout);
    expect(json.organization).toEqual({ id: "org_1", name: "Flowtest Co", slug: "flowtest-co" });
    const bad = await run(["whoami"], { LEASH_TOKEN: "lsh_revoked0000" });
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("doesn't accept token lsh_revoke…: it's unknown or revoked");
    const down = await run(["whoami"], { LEASH_GATEWAY_URL: "http://127.0.0.1:9" });
    expect(down.code).toBe(1);
    expect(down.stderr).toContain("can't reach the Leash gateway at http://127.0.0.1:9");
  });

  test("doctor fails with no hooks, passes once installed, and uninstall removes only Leash", async () => {
    const before = await run(["doctor"]);
    expect(before.code).toBe(1);
    expect(before.stdout).toContain("none installed");
    mkdirSync(join(own, ".claude"), { recursive: true });
    writeFileSync(
      settings(),
      JSON.stringify({
        model: "opus",
        hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] },
      }),
    );
    expect((await run(["install", "claude-code", "--global"])).code).toBe(0);
    expect((await run(["install", "codex", "--global"])).code).toBe(0);

    const after = await run(["doctor"]);
    expect(after.code).toBe(0);
    expect(after.stdout).toContain("Flowtest Co");
    expect(after.stdout).toMatch(/Claude Code +user +on a Leash/);
    expect(after.stdout).toMatch(/Codex +user +on a Leash/);
    const report = JSON.parse((await run(["doctor", "--json"])).stdout);
    expect(report.ok).toBe(true);
    expect(report.whoami.organization.slug).toBe("flowtest-co");

    const removed = await run(["uninstall", "--agent", "claude-code"]);
    expect(removed.code).toBe(0);
    expect(removed.stdout).toContain("removed the Leash hook from");
    expect(JSON.parse(readFileSync(settings(), "utf8"))).toEqual({
      model: "opus",
      hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] },
    });
    const all = await run(["uninstall"]);
    expect(all.stdout).toContain("Codex");
    expect(existsSync(join(own, ".codex", "hooks.json"))).toBe(true);
    expect(readFileSync(join(own, ".codex", "hooks.json"), "utf8")).not.toContain("hook codex");
    expect((await run(["uninstall"])).stdout).toContain("nothing changed");
    expect((await run(["doctor"])).code).toBe(1);
  });

  test("install detected --global picks agents on PATH or with a config folder", async () => {
    const fresh = join(own, "fresh");
    const bin = join(fresh, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "gemini"), "#!/bin/sh\n");
    chmodSync(join(bin, "gemini"), 0o755);
    mkdirSync(join(fresh, ".cursor"), { recursive: true });
    const env = { HOME: fresh, PATH: `${bin}:/usr/bin:/bin` };
    const r = await run(["install", "detected", "--global", "--json"], env);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual([
      { agent: "cursor", path: join(fresh, ".cursor", "hooks.json"), changed: true },
      { agent: "gemini", path: join(fresh, ".gemini", "settings.json"), changed: true },
    ]);
    expect((await run(["uninstall"], env)).stdout).toContain("Gemini CLI");
  });
});

describe("session activity (subprocess, real detached flusher)", () => {
  let own: string;
  let repo: string;
  beforeAll(() => {
    own = mkdtempSync(join(tmpdir(), "leash-activity-cli-"));
    repo = join(own, "rentals-api");
    mkdirSync(repo, { recursive: true });
    Bun.spawnSync(["git", "init", "-q", "-b", "feature/timeline"], { cwd: repo });
  });
  afterAll(() => rmSync(own, { recursive: true, force: true }));
  const on = { HOME: "", LEASH_ACTIVITY: "on" };
  const run = (args: string[], stdin?: string) => leash(args, stdin, { ...on, HOME: own }, repo);
  const activity = () =>
    seen.filter((r) => r.path === "/v1/activity") as {
      body: {
        agent: Record<string, string>;
        items: { kind: string; action?: { command?: string } }[];
      };
    }[];
  async function until(check: () => boolean, ms = 8000) {
    const end = Date.now() + ms;
    while (!check() && Date.now() < end) await Bun.sleep(50);
    return check();
  }

  test("an ordinary call returns at once and reaches /v1/activity in the background", async () => {
    const payload = JSON.stringify({
      session_id: "sess-tl",
      cwd: repo,
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "git status" },
    });
    const r = await run(["hook", "claude-code"], payload);
    expect(r).toEqual({ stdout: "", stderr: "", code: 0 });
    expect(await until(() => activity().length > 0)).toBe(true);
    const [first] = activity();
    expect(first?.body.agent).toMatchObject({
      tool: "claude-code",
      repo: "rentals-api",
      sessionId: "sess-tl",
      branch: "feature/timeline",
    });
    expect(first?.body.agent.host).toBeString();
    expect(first?.body.items[0]).toMatchObject({
      kind: "action",
      action: { command: "git status" },
    });
    expect(await until(() => !existsSync(join(own, ".leash", "spool", "flush.lock")))).toBe(true);
  });

  test("lifecycle hooks are silent and land in the same session; flush by hand reports", async () => {
    const before = activity().length;
    const start = await run(
      ["hook", "claude-code", "--event", "SessionStart"],
      JSON.stringify({
        session_id: "sess-tl",
        cwd: repo,
        hook_event_name: "SessionStart",
        source: "startup",
      }),
    );
    expect(start).toEqual({ stdout: "", stderr: "", code: 0 });
    expect(await until(() => activity().length > before)).toBe(true);
    expect(
      activity()
        .at(-1)
        ?.body.items.map((i) => i.kind),
    ).toEqual(["session_start"]);
    expect(await until(() => !existsSync(join(own, ".leash", "spool", "flush.lock")))).toBe(true);
    const flushed = await run(["flush"]);
    expect(flushed.code).toBe(0);
    expect(flushed.stdout).toContain("activity: 0 sent");
  });

  test("install --capture-prompts adds the prompt hook, and doctor says so", async () => {
    expect((await run(["install", "claude-code", "--global", "--capture-prompts"])).code).toBe(0);
    const settings = JSON.parse(readFileSync(join(own, ".claude", "settings.json"), "utf8"));
    expect(Object.keys(settings.hooks).sort()).toEqual([
      "PreToolUse",
      "SessionEnd",
      "SessionStart",
      "UserPromptSubmit",
    ]);
    const doctor = await run(["doctor"]);
    expect(doctor.stdout).toMatch(/Claude Code +user +on a Leash · prompts captured/);
    expect(doctor.stdout).toContain("0 waiting to send");
    await run(["install", "claude-code", "--global"]);
    expect((await run(["doctor"])).stdout).not.toContain("prompts captured");
  });
});

describe("real HTTP round trip", () => {
  test("decide over the wire with the bearer token", async () => {
    const result = await runHook("claude-code", bashPayload("x"), {
      env: {},
      config: () => ({
        gatewayUrl: `http://127.0.0.1:${server.port}`,
        token: "wire",
        approvalTimeoutSeconds: 5,
        sources: [],
      }),
      git: () => undefined,
      host: "wire",
      classify: () => [critical],
    });
    expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
    expect(seen.at(-1)).toMatchObject({ method: "POST", path: "/v1/decide", auth: "Bearer wire" });
  });
});
