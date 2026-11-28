import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type AgentTool, AgentToolSchema } from "@leash/core";
import { z } from "zod";

export const DEFAULT_GATEWAY_URL = "http://localhost:8788";
export const DEFAULT_APPROVAL_TIMEOUT_SECONDS = 120;

/** The leash repo root, where `scripts/bootstrap.ts` writes `.env.local`. */
export const LEASH_REPO_ROOT = resolve(import.meta.dir, "../../..");

export interface LeashConfig {
  gatewayUrl: string;
  token?: string;
  approvalTimeoutSeconds: number;
  agentId?: string;
  agentTool?: AgentTool;
  owner?: string;
  repo?: string;
  /** Files that contributed values, nearest first. */
  sources: string[];
}

const FileConfigSchema = z
  .object({
    gatewayUrl: z.url(),
    token: z.string().min(1),
    approvalTimeoutSeconds: z.coerce.number().int().positive(),
    agentId: z.string().min(1),
    agentTool: AgentToolSchema,
    owner: z.string().min(1),
    repo: z.string().min(1),
  })
  .partial();
type FileConfig = z.infer<typeof FileConfigSchema>;

const ENV_KEYS: Record<string, keyof FileConfig> = {
  LEASH_GATEWAY_URL: "gatewayUrl",
  LEASH_TOKEN: "token",
  LEASH_APPROVAL_TIMEOUT_SECONDS: "approvalTimeoutSeconds",
  LEASH_AGENT_ID: "agentId",
  LEASH_AGENT_TOOL: "agentTool",
  LEASH_OWNER: "owner",
  LEASH_REPO: "repo",
};

/** Parses KEY=VALUE lines (dotenv style), keeping only keys with `prefix`. */
export function parseEnvFile(text: string, prefix = "LEASH_"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, "");
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!key.startsWith(prefix)) continue;
    let value = line.slice(eq + 1).trim();
    const quoted = /^(['"])(.*)\1$/.exec(value);
    if (quoted) value = quoted[2] ?? "";
    else value = value.replace(/\s+#.*$/, "");
    out[key] = value;
  }
  return out;
}

function fromEnvRecord(env: Record<string, string | undefined>): FileConfig {
  const picked: Record<string, string> = {};
  for (const [envKey, key] of Object.entries(ENV_KEYS)) {
    const value = env[envKey];
    if (value) picked[key] = value;
  }
  return validated(picked);
}

function validated(raw: unknown): FileConfig {
  if (!raw || typeof raw !== "object") return {};
  // Validate field by field so one bad value doesn't discard the rest.
  const out: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(FileConfigSchema.shape)) {
    const value = (raw as Record<string, unknown>)[key];
    if (value === undefined || value === "") continue;
    const parsed = schema.safeParse(value);
    if (parsed.success) out[key] = parsed.data;
  }
  return out as FileConfig;
}

function readJson(path: string): FileConfig {
  try {
    return validated(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return {};
  }
}

function readEnvFile(path: string): FileConfig {
  try {
    return fromEnvRecord(parseEnvFile(readFileSync(path, "utf8")));
  } catch {
    return {};
  }
}

/** Walks up from `cwd` to the repo root (the first folder with `.git`), or the filesystem root. */
export function nearest(cwd: string, file: string): string | undefined {
  let dir = resolve(cwd);
  for (;;) {
    const candidate = join(dir, file);
    if (existsSync(candidate)) return candidate;
    if (existsSync(join(dir, ".git"))) return undefined;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export interface LoadConfigOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  home?: string;
  leashRoot?: string;
}

/**
 * Config precedence, highest first: environment, the project's `.leash/config.json`, the project's
 * `.env.local`, the leash repo's `.env.local` (written by bootstrap), `~/.leash/config.json`.
 */
export function loadConfig(options: LoadConfigOptions = {}): LeashConfig {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const leashRoot = options.leashRoot ?? LEASH_REPO_ROOT;

  const layers: { source: string; values: FileConfig }[] = [];
  const add = (source: string | undefined, read: (p: string) => FileConfig) => {
    if (!source || layers.some((l) => l.source === source) || !existsSync(source)) return;
    const values = read(source);
    if (Object.keys(values).length > 0) layers.push({ source, values });
  };
  layers.push({ source: "env", values: fromEnvRecord(env) });
  add(nearest(cwd, join(".leash", "config.json")), readJson);
  add(nearest(cwd, ".env.local"), readEnvFile);
  add(join(leashRoot, ".env.local"), readEnvFile);
  add(join(home, ".leash", "config.json"), readJson);

  const merged: FileConfig = {};
  for (const layer of [...layers].reverse()) Object.assign(merged, layer.values);

  return {
    gatewayUrl: (merged.gatewayUrl ?? DEFAULT_GATEWAY_URL).replace(/\/+$/, ""),
    token: merged.token,
    approvalTimeoutSeconds: merged.approvalTimeoutSeconds ?? DEFAULT_APPROVAL_TIMEOUT_SECONDS,
    agentId: merged.agentId,
    agentTool: merged.agentTool,
    owner: merged.owner,
    repo: merged.repo,
    sources: layers.filter((l) => Object.keys(l.values).length > 0).map((l) => l.source),
  };
}
