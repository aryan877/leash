import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Approval, ApprovalAnswer } from "@leash/core";
import { parseArgs } from "../src/cli";
import { runClaudeCodeHook } from "../src/hook";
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

async function leash(args: string[], stdin?: string) {
  const proc = Bun.spawn([process.execPath, CLI, ...args], {
    cwd: home,
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env.PATH ?? "",
      HOME: home,
      NO_COLOR: "1",
      LEASH_GATEWAY_URL: `http://127.0.0.1:${server.port}`,
      LEASH_TOKEN: "cli-token",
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

  test("kill on/off and status", async () => {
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

describe("real HTTP round trip", () => {
  test("decide over the wire with the bearer token", async () => {
    const result = await runClaudeCodeHook(bashPayload("x"), {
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
