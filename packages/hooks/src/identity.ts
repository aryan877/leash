import { execFileSync } from "node:child_process";
import { hostname } from "node:os";
import { basename } from "node:path";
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
 * folder name).
 */
export function resolveAgent(options: ResolveAgentOptions): AgentRef {
  const env = options.env ?? process.env;
  const git = options.git ?? runGit;
  const tool = options.config.agentTool ?? options.tool;
  const prefix = options.config.agentTool ? tool : (options.idPrefix ?? tool);
  const id = options.config.agentId ?? `${prefix}@${shortHostname(options.host)}`;
  const owner =
    options.config.owner ?? git(["config", "user.name"], options.cwd) ?? env.USER ?? env.USERNAME;
  const repo = options.config.repo ?? repoName(options.cwd, git);
  return {
    id,
    tool,
    ...(owner ? { owner } : {}),
    ...(repo ? { repo } : {}),
    ...(options.sessionId ? { sessionId: options.sessionId } : {}),
  };
}
