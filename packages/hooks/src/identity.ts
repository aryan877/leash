import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname } from "node:path";
import type { AgentRef, AgentTool } from "@leash/core";
import type { LeashConfig } from "./config";

/** "Aryans-MacBook-Pro-2.local" → "aryans-macbook-pro-2". */
export function shortHostname(name: string = hostname()): string {
  const first = name.split(".")[0] ?? name;
  const cleaned = first
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "localhost";
}

/** "git@github.com:acme/rental.git" or "https://github.com/acme/rental" → "acme/rental". */
export function repoFromRemote(url: string): string | undefined {
  const trimmed = url
    .trim()
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
  const match = /[:/]([^/:]+\/[^/:]+)$/.exec(trimmed);
  return match?.[1];
}

export type GitRunner = (args: string[], cwd: string) => string | undefined;

export const runGit: GitRunner = (args, cwd) => {
  try {
    const out = execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500,
    }).trim();
    return out || undefined;
  } catch {
    return undefined;
  }
};

/**
 * `git` with its answers cached in a JSON file per cwd and command for `ttlMs` (30 s), so a burst
 * of hook calls in one repo runs git once. Never throws; a broken cache file just misses.
 */
export function cachedGit(
  git: GitRunner,
  file: string,
  ttlMs = 30_000,
  now: () => number = Date.now,
): GitRunner {
  let table: Record<string, { at: number; out: string | null }> | undefined;
  const load = () => {
    if (table) return table;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
      table = parsed && typeof parsed === "object" ? (parsed as typeof table & object) : {};
    } catch {
      table = {};
    }
    return table;
  };
  return (args, cwd) => {
    const entries = load();
    const key = `${cwd}\u0000${args.join(" ")}`;
    const hit = entries[key];
    if (hit && now() - hit.at < ttlMs) return hit.out ?? undefined;
    const out = git(args, cwd);
    entries[key] = { at: now(), out: out ?? null };
    for (const [k, v] of Object.entries(entries)) if (now() - v.at > 20 * ttlMs) delete entries[k];
    try {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(entries));
      renameSync(tmp, file);
    } catch {
      // A cache that can't be written is just a slower lookup next time.
    }
    return out;
  };
}

function repoName(cwd: string, git: GitRunner): string {
  const remote = git(["remote", "get-url", "origin"], cwd);
  const fromRemote = remote ? repoFromRemote(remote) : undefined;
  return fromRemote ?? basename(git(["rev-parse", "--show-toplevel"], cwd) ?? cwd);
}

export interface ResolveAgentOptions {
  tool: AgentTool;
  /** Identity prefix when it differs from the tool, e.g. "gemini-cli" for tool "other". */
  idPrefix?: string;
  cwd: string;
  sessionId?: string;
  config: Pick<LeashConfig, "agentId" | "agentTool" | "owner" | "repo">;
  env?: Record<string, string | undefined>;
  git?: GitRunner;
  host?: string;
}

/**
 * The Flagsmith identity for this agent: `<tool>@<short hostname>` (or `<idPrefix>@…`) unless
 * LEASH_AGENT_ID is set.
 * Owner comes from `git config user.name` (else $USER); repo from the origin remote (else the
 * folder name); branch from `git branch --show-current` (none when detached); host is the short
 * machine name.
 */
export function resolveAgent(options: ResolveAgentOptions): AgentRef {
  const env = options.env ?? process.env;
  const git = options.git ?? runGit;
  const tool = options.config.agentTool ?? options.tool;
  const prefix = options.config.agentTool ? tool : (options.idPrefix ?? tool);
  const host = shortHostname(options.host);
  const id = options.config.agentId ?? `${prefix}@${host}`;
  const owner =
    options.config.owner ?? git(["config", "user.name"], options.cwd) ?? env.USER ?? env.USERNAME;
  const repo = options.config.repo ?? repoName(options.cwd, git);
  const branch = git(["branch", "--show-current"], options.cwd);
  return {
    id,
    tool,
    ...(owner ? { owner } : {}),
    ...(repo ? { repo } : {}),
    ...(options.sessionId ? { sessionId: options.sessionId } : {}),
    host,
    ...(branch ? { branch } : {}),
  };
}
