/**
 * The session timeline's background feed: work allowed locally, session start/end and (opt-in)
 * prompts, sent to `POST /v1/activity` without ever making the agent wait.
 *
 * Hot path (inside the hook): one append to `~/.leash/spool/activity.jsonl`, plus, when no flusher
 * is running or backing off, a detached `leash flush` child. No git, no network, no waiting.
 * The flusher claims the spool by renaming it, resolves each entry's agent (git answers cached
 * 30 s per cwd), posts in batches of up to 200, and keeps what fails for the next flush.
 */
import { spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import type { ActionInput, ActivityItem, AgentRef } from "@leash/core";
import { agents, type HookName, isHookName } from "./agents";
import { type LeashConfig, leashHome, loadConfig } from "./config";
import { createGatewayClient, type FetchLike, GatewayError } from "./gateway-client";
import { cachedGit, type GitRunner, resolveAgent, runGit } from "./identity";

/** One line of the spool: what the flusher needs to post it later. */
export interface SpoolEntry {
  hook: HookName;
  cwd: string;
  sessionId?: string;
  item: ActivityItem;
}

/** The live spool stops growing at this size; the flusher drops the oldest batches beyond the total. */
export const SPOOL_MAX_BYTES = 2 * 1024 * 1024;
export const SPOOL_MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const PROMPT_MAX_CHARS = 2000;
const TEXT_MAX_CHARS = 2000;
const BATCH_MAX_ITEMS = 200;
/** A running flusher touches the lock every round; an older lock is stale (or a backoff). */
const LOCK_FRESH_MS = 30_000;
const IDLE_ROUNDS = 3;
const IDLE_MS = 250;

export const spoolDir = (home?: string) => join(leashHome(home), "spool");
const liveFile = (dir: string) => join(dir, "activity.jsonl");
const lockFile = (dir: string) => join(dir, "flush.lock");

export const activityOff = (env: Record<string, string | undefined>) =>
  ["off", "0", "false"].includes((env.LEASH_ACTIVITY ?? "").toLowerCase());

const clip = (text: string | undefined, max = TEXT_MAX_CHARS) =>
  text === undefined || text.length <= max ? text : `${text.slice(0, max - 1)}…`;

/** What the timeline shows of an action: never the raw tool input (file contents, patches). */
export function forTimeline(action: ActionInput): ActionInput {
  const { input: _raw, ...rest } = action;
  return {
    ...rest,
    ...(rest.command !== undefined ? { command: clip(rest.command) } : {}),
    ...(rest.url !== undefined ? { url: clip(rest.url) } : {}),
  };
}

export const clipPrompt = (prompt: string) => clip(prompt, PROMPT_MAX_CHARS) ?? "";

/** Appends one entry with a single O_APPEND write. Returns false (and never throws) if it can't. */
export function spool(entry: SpoolEntry, dir: string = spoolDir()): boolean {
  const line = `${JSON.stringify(entry)}\n`;
  const file = liveFile(dir);
  try {
    if (statSync(file).size + line.length > SPOOL_MAX_BYTES) return false;
  } catch {
    // No spool yet.
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(file, "a", 0o600);
      try {
        writeSync(fd, line);
      } finally {
        closeSync(fd);
      }
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || attempt > 0) return false;
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
      } catch {
        return false;
      }
    }
  }
  return false;
}

export type Spawner = (argv: string[], env: Record<string, string | undefined>) => void;

/** Detached, no stdio: the agent never waits for it, and its process group can't take it down. */
export const spawnDetached: Spawner = (argv, env) => {
  const [bin, ...args] = argv;
  if (!bin) return;
  const child = spawn(bin, args, { detached: true, stdio: "ignore", env });
  child.on("error", () => undefined);
  child.unref();
};

/**
 * Starts `leash flush` in the background unless one is running or backing off after a failure.
 * Returns whether it started one. Never throws.
 */
export function kickFlush(
  launcher: string[],
  env: Record<string, string | undefined>,
  dir: string = spoolDir(),
  spawner: Spawner = spawnDetached,
  now = Date.now(),
): boolean {
  try {
    if (now - statSync(lockFile(dir)).mtimeMs < LOCK_FRESH_MS) return false;
  } catch {
    // No lock: nobody is flushing.
  }
  try {
    spawner([...launcher, "flush", "--quiet"], env);
    return true;
  } catch {
    return false;
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Takes the flush lock: free, stale, or (with `force`) held by a process that has exited. */
function acquire(dir: string, force: boolean, now: number): boolean {
  const lock = lockFile(dir);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lock, "wx", 0o600);
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") return false;
      let stale = false;
      try {
        const age = now - statSync(lock).mtimeMs;
        const pid = Number(readFileSync(lock, "utf8"));
        stale = age >= LOCK_FRESH_MS || (force && (!Number.isInteger(pid) || !alive(pid)));
      } catch {
        stale = true;
      }
      if (!stale) return false;
      rmSync(lock, { force: true });
    }
  }
  return false;
}

export interface FlushOptions {
  dir?: string;
  env?: Record<string, string | undefined>;
  fetch?: FetchLike;
  git?: GitRunner;
  host?: string;
  config?: (cwd: string) => LeashConfig;
  /** Take over a lock whose owner has exited, even during a backoff (`leash flush` by hand). */
  force?: boolean;
  /** Wait for late lines before exiting (the background flusher); off for one-shot flushes. */
  linger?: boolean;
}

export interface FlushResult {
  /** Another flusher holds the lock. */
  busy: boolean;
  sent: number;
  requests: number;
  /** Kept for a later flush (gateway unreachable, or too old to know /v1/activity). */
  kept: number;
  /** Dropped for good (no token, refused by the gateway, unreadable, or over the cap). */
  dropped: number;
  error?: string;
}

interface Group {
  config: LeashConfig;
  agent: AgentRef;
  entries: SpoolEntry[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const touch = (file: string) => {
  try {
    utimesSync(file, new Date(), new Date());
  } catch {
    // Gone (taken over): nothing to refresh.
  }
};

/** Batches waiting to be sent, oldest first. */
const batches = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => /^batch-\d+-\d+\.jsonl$/.test(f))
        .sort((a, b) => Number(a.split("-")[1]) - Number(b.split("-")[1]) || a.localeCompare(b))
    : [];

function parseLines(text: string): SpoolEntry[] {
  const out: SpoolEntry[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as SpoolEntry;
      if (isHookName(entry.hook) && typeof entry.cwd === "string" && entry.item?.kind)
        out.push(entry);
    } catch {
      // A torn or foreign line: skip it.
    }
  }
  return out;
}

/** Drains the spool to the gateway. Safe to run concurrently: only one holds the lock. */
export async function flush(options: FlushOptions = {}): Promise<FlushResult> {
  const dir = options.dir ?? spoolDir();
  const env = options.env ?? process.env;
  const result: FlushResult = { busy: false, sent: 0, requests: 0, kept: 0, dropped: 0 };
  if (!existsSync(dir)) return result;
  if (!acquire(dir, Boolean(options.force), Date.now())) return { ...result, busy: true };

  const git = options.git ?? cachedGit(runGit, join(leashHome(), "cache", "git.json"));
  const configs = new Map<string, LeashConfig>();
  const configFor = (cwd: string) => {
    let config = configs.get(cwd);
    if (!config) {
      config = options.config ? options.config(cwd) : loadConfig({ cwd, env });
      configs.set(cwd, config);
    }
    return config;
  };
  let failed = false;
  try {
    for (let idle = 0; idle < (options.linger ? IDLE_ROUNDS : 1); ) {
      touch(lockFile(dir));
      const live = liveFile(dir);
      if (existsSync(live) && statSync(live).size > 0) {
        renameSync(live, join(dir, `batch-${Date.now()}-${process.pid}.jsonl`));
        // Let an append that opened the file just before the rename land in the batch.
        await sleep(20);
        idle = 0;
      }
      // Over the cap (kept while offline): the oldest batches go first.
      let total = batches(dir).reduce((n, f) => n + statSync(join(dir, f)).size, 0);
      for (const name of batches(dir)) {
        if (total <= SPOOL_MAX_TOTAL_BYTES) break;
        const size = statSync(join(dir, name)).size;
        result.dropped += parseLines(readFileSync(join(dir, name), "utf8")).length;
        rmSync(join(dir, name), { force: true });
        total -= size;
      }
      for (const name of batches(dir)) {
        const file = join(dir, name);
        const entries = parseLines(readFileSync(file, "utf8"));
        const groups = new Map<string, Group>();
        for (const entry of entries) {
          const config = configFor(entry.cwd);
          if (!config.token) {
            result.dropped++;
            continue;
          }
          const adapter = agents[entry.hook];
          const agent = resolveAgent({
            tool: adapter.tool,
            idPrefix: adapter.idPrefix,
            cwd: entry.cwd,
            sessionId: entry.sessionId,
            config,
            env,
            git,
            host: options.host,
          });
          const key = JSON.stringify([config.gatewayUrl, config.token, agent]);
          const group = groups.get(key) ?? { config, agent, entries: [] };
          group.entries.push(entry);
          groups.set(key, group);
        }
        // On a failure worth retrying, what's unsent goes back to the batch file; nothing is sent twice.
        let unsent: SpoolEntry[] | undefined;
        const ordered = [...groups.values()];
        for (const [g, group] of ordered.entries()) {
          const client = createGatewayClient({
            url: group.config.gatewayUrl,
            token: group.config.token,
            fetch: options.fetch,
          });
          for (let i = 0; i < group.entries.length; i += BATCH_MAX_ITEMS) {
            const chunk = group.entries.slice(i, i + BATCH_MAX_ITEMS);
            try {
              await client.activity({ agent: group.agent, items: chunk.map((e) => e.item) });
              result.sent += chunk.length;
              result.requests++;
            } catch (error) {
              const e = error as GatewayError;
              // Unreachable, slow, failing or not upgraded yet: keep it. Refused outright: drop it.
              const retry =
                !(e instanceof GatewayError) ||
                e.kind !== "http" ||
                (e.status ?? 500) >= 500 ||
                e.status === 404 ||
                e.status === 429;
              result.error = e.message;
              if (!retry) {
                result.dropped += chunk.length;
                continue;
              }
              unsent = [
                ...group.entries.slice(i),
                ...ordered.slice(g + 1).flatMap((later) => later.entries),
              ];
              break;
            }
          }
          if (unsent) break;
        }
        if (unsent) {
          result.kept += unsent.length;
          const tmp = `${file}.tmp`;
          writeFileSync(tmp, unsent.map((e) => `${JSON.stringify(e)}\n`).join(""), { mode: 0o600 });
          renameSync(tmp, file);
          failed = true;
          break;
        }
        rmSync(file, { force: true });
      }
      if (failed || !options.linger) break;
      await sleep(IDLE_MS);
      const pending = existsSync(live) && statSync(live).size > 0;
      idle = pending ? 0 : idle + 1;
    }
  } finally {
    // Back off after a failure: a fresh lock with no owner tells hooks not to start a flusher for
    // LOCK_FRESH_MS, while `leash flush` by hand may take it over at once.
    if (failed) {
      try {
        writeFileSync(lockFile(dir), "backoff");
      } catch {
        // Can't mark it: the next hook just tries again.
      }
    } else {
      rmSync(lockFile(dir), { force: true });
    }
  }
  return result;
}
