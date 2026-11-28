import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActivityRequest } from "@leash/core";
import {
  clipPrompt,
  flush,
  forTimeline,
  kickFlush,
  SPOOL_MAX_BYTES,
  SPOOL_MAX_TOTAL_BYTES,
  type SpoolEntry,
  spool,
} from "../src/activity";
import { runHook } from "../src/hook";
import { cachedGit } from "../src/identity";
import { bashPayload, config, critical, deps, json, mockFetch } from "./helpers";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "leash-activity-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const at = "2026-11-28T10:00:00.000Z";
const action = (command: string, cwd = "/repo/a"): SpoolEntry => ({
  hook: "claude-code",
  cwd,
  sessionId: "s1",
  item: {
    kind: "action",
    at,
    action: { kind: "shell", toolName: "Bash", command, cwd },
    latencyMs: 0.4,
  },
});
const git = (args: string[]) =>
  args[0] === "branch" ? "feature/timeline" : args[0] === "config" ? "Aryan" : undefined;
const flushOpts = (fetch: ReturnType<typeof mockFetch>["fetch"]) => ({
  dir,
  env: {},
  fetch,
  git,
  host: "Mac.local",
  config: () => config,
});
const bodies = (calls: ReturnType<typeof mockFetch>["calls"]) =>
  calls.map((c) => JSON.parse(String(c.init?.body)) as ActivityRequest);

describe("spool and flush", () => {
  test("posts each session's items with host and branch, then empties the spool", async () => {
    spool(action("git status"), dir);
    spool(action("ls"), dir);
    spool(action("pwd", "/repo/b"), dir);
    const { fetch, calls } = mockFetch(() => new Response(null, { status: 204 }));
    const result = await flush(flushOpts(fetch));
    expect(result).toEqual({ busy: false, sent: 3, requests: 2, kept: 0, dropped: 0 });
    expect(calls.map((c) => c.url)).toEqual([
      "http://gateway.test/v1/activity",
      "http://gateway.test/v1/activity",
    ]);
    const headers = (calls[0]?.init?.headers ?? {}) as Record<string, string>;
    expect(headers.authorization).toBe("Bearer t0k3n");
    const [first, second] = bodies(calls);
    expect(first).toEqual({
      agent: {
        id: "claude-code@mac",
        tool: "claude-code",
        owner: "Aryan",
        repo: "a",
        sessionId: "s1",
        host: "mac",
        branch: "feature/timeline",
      },
      items: [action("git status").item, action("ls").item],
    });
    expect(second?.agent.repo).toBe("b");
    expect(readdirSync(dir).filter((f) => f.endsWith(".jsonl"))).toEqual([]);
    expect(existsSync(join(dir, "flush.lock"))).toBe(false);
  });

  test("a gateway without /v1/activity yet (404) keeps everything for a later flush", async () => {
    spool(action("git status"), dir);
    const missing = mockFetch(() => json({ error: "No route" }, 404));
    expect(await flush({ ...flushOpts(missing.fetch), force: true })).toMatchObject({
      sent: 0,
      kept: 1,
    });
    // A fresh lock is the backoff: hooks won't start another flusher for a while.
    expect(existsSync(join(dir, "flush.lock"))).toBe(true);
    expect(kickFlush(["leash"], {}, dir, () => {})).toBe(false);
    const ok = mockFetch(() => json({ ok: true }));
    expect(await flush({ ...flushOpts(ok.fetch), force: true })).toMatchObject({
      sent: 1,
      kept: 0,
    });
    expect(bodies(ok.calls)[0]?.items).toEqual([action("git status").item]);
  });

  test("after a partial failure, only what wasn't sent is sent again", async () => {
    spool(action("one", "/repo/a"), dir);
    spool(action("two", "/repo/b"), dir);
    let n = 0;
    const flaky = mockFetch(() => (n++ === 0 ? json({}) : json({ error: "down" }, 503)));
    expect(await flush({ ...flushOpts(flaky.fetch), force: true })).toMatchObject({
      sent: 1,
      kept: 1,
    });
    const ok = mockFetch(() => json({}));
    await flush({ ...flushOpts(ok.fetch), force: true });
    expect(bodies(ok.calls).map((b) => b.items[0]?.action?.command)).toEqual(["two"]);
  });

  test("refused (401) or tokenless entries are dropped, not retried forever", async () => {
    spool(action("git status"), dir);
    const refused = mockFetch(() => json({ error: "revoked" }, 401));
    expect(await flush(flushOpts(refused.fetch))).toMatchObject({ sent: 0, kept: 0, dropped: 1 });
    spool(action("ls"), dir);
    const none = mockFetch(() => json({}));
    const result = await flush({
      ...flushOpts(none.fetch),
      config: () => ({ ...config, token: undefined }),
    });
    expect(result).toMatchObject({ dropped: 1 });
    expect(none.calls).toHaveLength(0);
  });

  test("the live spool stops growing at its cap, and torn lines are skipped", async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "activity.jsonl"), `${"x".repeat(SPOOL_MAX_BYTES)}\n`);
    expect(spool(action("ls"), dir)).toBe(false);
    writeFileSync(join(dir, "activity.jsonl"), `{"torn\n${JSON.stringify(action("ls"))}\n`);
    const { fetch, calls } = mockFetch(() => json({}));
    expect(await flush(flushOpts(fetch))).toMatchObject({ sent: 1 });
    expect(bodies(calls)[0]?.items).toHaveLength(1);
  });

  test("offline, the kept batches still stop at the total cap, oldest dropped first", async () => {
    mkdirSync(dir, { recursive: true });
    const line = `${JSON.stringify(action("x".repeat(1000)))}\n`;
    const batch = line.repeat(Math.ceil(SPOOL_MAX_BYTES / line.length));
    for (let i = 1; i <= 5; i++) writeFileSync(join(dir, `batch-${i}-1.jsonl`), batch);
    spool(action("newest"), dir);
    const down = mockFetch(() => {
      throw new TypeError("Unable to connect");
    });
    const result = await flush({ ...flushOpts(down.fetch), force: true });
    expect(result.dropped).toBeGreaterThan(0);
    const left = readdirSync(dir).filter((f) => f.startsWith("batch-"));
    const total = left.reduce((n, f) => n + statSync(join(dir, f)).size, 0);
    expect(total).toBeLessThanOrEqual(SPOOL_MAX_TOTAL_BYTES);
    expect(left).not.toContain("batch-1-1.jsonl");
    expect(left.some((f) => readFileSync(join(dir, f), "utf8").includes('"newest"'))).toBe(true);
  });

  test("one flusher at a time; kickFlush only starts one when nobody is flushing", async () => {
    const started: string[][] = [];
    const spawner = (argv: string[]) => {
      started.push(argv);
    };
    expect(kickFlush(["/x/leash"], {}, dir, spawner)).toBe(true);
    expect(started).toEqual([["/x/leash", "flush", "--quiet"]]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "flush.lock"), String(process.pid));
    expect(kickFlush(["/x/leash"], {}, dir, spawner)).toBe(false);
    spool(action("ls"), dir);
    // Held by a live process (this one): even a forced flush waits its turn.
    expect(
      await flush({ ...flushOpts(mockFetch(() => json({})).fetch), force: true }),
    ).toMatchObject({ busy: true });
    // A lock left by a process that exited is taken over by `leash flush`.
    writeFileSync(join(dir, "flush.lock"), "999999");
    expect(
      await flush({ ...flushOpts(mockFetch(() => json({})).fetch), force: true }),
    ).toMatchObject({ sent: 1 });
    // And a stale one by anybody.
    writeFileSync(join(dir, "flush.lock"), String(process.pid));
    utimesSync(join(dir, "flush.lock"), new Date(0), new Date(0));
    expect(kickFlush(["/x/leash"], {}, dir, spawner)).toBe(true);
  });
});

describe("what the timeline gets", () => {
  test("actions lose their raw input and long commands are clipped; prompts stop at 2,000 chars", () => {
    const write = forTimeline({
      kind: "file_write",
      toolName: "Write",
      path: "/repo/.env",
      input: { file_path: "/repo/.env", content: "SECRET=1" },
    });
    expect(write).toEqual({ kind: "file_write", toolName: "Write", path: "/repo/.env" });
    expect(
      forTimeline({ kind: "shell", toolName: "Bash", command: "x".repeat(5000) }).command,
    ).toHaveLength(2000);
    expect(clipPrompt("p".repeat(5000))).toHaveLength(2000);
    expect(clipPrompt("short")).toBe("short");
  });

  test("git answers are cached per cwd for 30 s", () => {
    let runs = 0;
    let now = 1_000;
    const counted = () => {
      runs++;
      return "main";
    };
    const file = join(dir, "git.json");
    expect(cachedGit(counted, file, 30_000, () => now)(["branch", "--show-current"], "/r")).toBe(
      "main",
    );
    // A new process (new wrapper) reads the same cache file.
    const again = cachedGit(counted, file, 30_000, () => now);
    expect(again(["branch", "--show-current"], "/r")).toBe("main");
    expect(again(["branch", "--show-current"], "/other")).toBe("main");
    expect(runs).toBe(2);
    now += 31_000;
    again(["branch", "--show-current"], "/r");
    expect(runs).toBe(3);
  });
});

describe("hook → activity", () => {
  const sink = () => {
    const entries: SpoolEntry[] = [];
    return { entries, activity: (e: SpoolEntry) => void entries.push(e) };
  };

  test("an ordinary call is reported with its local latency; a risky one isn't (decide records it)", async () => {
    const s = sink();
    const out = await runHook(
      "claude-code",
      bashPayload("git status"),
      deps({ activity: s.activity }),
    );
    expect(out).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(s.entries).toHaveLength(1);
    expect(s.entries[0]).toMatchObject({
      hook: "claude-code",
      cwd: "/repo",
      sessionId: "sess-1",
      item: { kind: "action", action: { kind: "shell", toolName: "Bash", command: "git status" } },
    });
    expect(s.entries[0]?.item.action?.input).toBeUndefined();
    expect(typeof s.entries[0]?.item.latencyMs).toBe("number");

    const { fetch } = mockFetch(() => json({}, 500));
    await runHook(
      "claude-code",
      bashPayload("x"),
      deps({ activity: s.activity, fetch, findings: [critical] }),
    );
    expect(s.entries).toHaveLength(1);
  });

  test("nothing is reported with LEASH_ACTIVITY=off or without a token", async () => {
    const s = sink();
    await runHook(
      "claude-code",
      bashPayload("ls"),
      deps({ activity: s.activity, env: { LEASH_ACTIVITY: "off" } }),
    );
    await runHook(
      "claude-code",
      bashPayload("ls"),
      deps({ activity: s.activity, config: () => ({ ...config, token: undefined }) }),
    );
    expect(s.entries).toEqual([]);
  });

  test("Claude Code lifecycle: session start/end and prompts, silent, never blocking", async () => {
    const s = sink();
    const d = deps({ activity: s.activity });
    const base = { session_id: "s9", cwd: "/repo", transcript_path: "/t.jsonl" };
    const start = await runHook(
      "claude-code",
      JSON.stringify({ ...base, hook_event_name: "SessionStart", source: "startup" }),
      d,
      "SessionStart",
    );
    const prompt = await runHook(
      "claude-code",
      JSON.stringify({
        ...base,
        hook_event_name: "UserPromptSubmit",
        prompt: "fix the drift ".repeat(400),
      }),
      d,
      "UserPromptSubmit",
    );
    // No --event: the payload's hook_event_name is enough.
    const end = await runHook(
      "claude-code",
      JSON.stringify({ ...base, hook_event_name: "SessionEnd", reason: "other" }),
      d,
    );
    for (const r of [start, prompt, end])
      expect(r).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(s.entries.map((e) => [e.item.kind, e.sessionId, e.cwd])).toEqual([
      ["session_start", "s9", "/repo"],
      ["prompt", "s9", "/repo"],
      ["session_end", "s9", "/repo"],
    ]);
    expect(s.entries[1]?.item.prompt).toHaveLength(2000);
    // A prompt hook must never block the prompt, even on garbage.
    expect(await runHook("claude-code", "not json", d, "UserPromptSubmit")).toEqual({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
  });

  test("other agents answer lifecycle events in their own do-nothing format", async () => {
    const s = sink();
    const d = deps({ activity: s.activity });
    const cursor = await runHook(
      "cursor",
      JSON.stringify({
        hook_event_name: "beforeSubmitPrompt",
        conversation_id: "c1",
        workspace_roots: ["/w"],
        prompt: "hi",
      }),
      d,
    );
    expect(JSON.parse(cursor.stdout)).toEqual({ continue: true });
    expect(
      (
        await runHook(
          "gemini",
          JSON.stringify({ hook_event_name: "SessionStart", session_id: "g", cwd: "/g" }),
          d,
        )
      ).stdout,
    ).toBe("{}");
    const copilot = await runHook(
      "copilot",
      JSON.stringify({ sessionId: "cp", cwd: "/c", source: "new" }),
      d,
      "sessionStart",
    );
    expect(copilot.exitCode).toBe(0);
    expect(s.entries.map((e) => [e.hook, e.item.kind, e.sessionId, e.cwd])).toEqual([
      ["cursor", "prompt", "c1", "/w"],
      ["gemini", "session_start", "g", "/g"],
      ["copilot", "session_start", "cp", "/c"],
    ]);
  });
});
