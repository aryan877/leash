import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type AgentTool, AgentToolSchema } from "@leash/core";
import { z } from "zod";

export const DEFAULT_GATEWAY_URL = "http://localhost:8788";
export const DEFAULT_APPROVAL_TIMEOUT_SECONDS = 120;

/**
 * Running as the standalone binary from `bun run build:cli` (installed by `<console>/install.sh`
 * at ~/.leash/bin/leash), rather than from this repo's source with bun.
 */
export const COMPILED = /^(\/\$bunfs\/|[A-Z]:\\~BUN\\)/.test(import.meta.dir);

/** Set by `bun build --define` in scripts/build-cli.ts; "dev" when running from source. */
declare const LEASH_VERSION: string | undefined;
export const VERSION = typeof LEASH_VERSION === "string" ? LEASH_VERSION : "dev";

/** The leash repo root, where `scripts/bootstrap.ts` writes `.env.local`. Meaningless when compiled. */
export const LEASH_REPO_ROOT = resolve(import.meta.dir, "../../..");

/** Where the installer puts the binary and `config.json`. */
export const leashHome = (home: string = homedir()) => join(home, ".leash");

/** The same file however it's spelled (macOS: /var → /private/var). */
export function samePath(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

export interface LeashConfig {
  gatewayUrl: string;
  /** The Leash console, for links in messages. */
  appUrl?: string;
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
    appUrl: z.url(),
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
  LEASH_APP_URL: "appUrl",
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

/**
 * A repo's own `.leash/config.json` may describe the project, but not where the hook sends the
 * token or which agent it claims to be: a cloned repo, or the agent itself, could otherwise point
 * the hook at a gateway that allows everything and collect the token.
 */
function readProjectJson(path: string): FileConfig {
  const { gatewayUrl: _g, token: _t, agentId: _a, agentTool: _at, ...project } = readJson(path);
  return project;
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
  /** Read `.env.local` files too. On when running from source; off for the compiled binary. */
  dev?: boolean;
}

/**
 * Config precedence, highest first: environment, the project's `.leash/config.json` (not the
 * gateway, token or agent identity), `~/.leash/config.json` (written by the installer), then in dev
 * only the project's `.env.local` and the leash repo's `.env.local` (written by bootstrap).
 */
export function loadConfig(options: LoadConfigOptions = {}): LeashConfig {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const leashRoot = options.leashRoot ?? LEASH_REPO_ROOT;
  const dev = options.dev ?? !COMPILED;

  const layers: { source: string; values: FileConfig }[] = [];
  const add = (source: string | undefined, read: (p: string) => FileConfig) => {
    if (!source || !existsSync(source) || layers.some((l) => samePath(l.source, source))) return;
    const values = read(source);
    if (Object.keys(values).length > 0) layers.push({ source, values });
  };
  layers.push({ source: "env", values: fromEnvRecord(env) });
  add(nearest(cwd, join(".leash", "config.json")), readProjectJson);
  add(join(leashHome(home), "config.json"), readJson);
  if (dev) {
    add(nearest(cwd, ".env.local"), readEnvFile);
    add(join(leashRoot, ".env.local"), readEnvFile);
  }

  const merged: FileConfig = {};
  for (const layer of [...layers].reverse()) Object.assign(merged, layer.values);

  return {
    gatewayUrl: (merged.gatewayUrl ?? DEFAULT_GATEWAY_URL).replace(/\/+$/, ""),
    appUrl: merged.appUrl?.replace(/\/+$/, ""),
    token: merged.token,
    approvalTimeoutSeconds: merged.approvalTimeoutSeconds ?? DEFAULT_APPROVAL_TIMEOUT_SECONDS,
    agentId: merged.agentId,
    agentTool: merged.agentTool,
    owner: merged.owner,
    repo: merged.repo,
    sources: layers.filter((l) => Object.keys(l.values).length > 0).map((l) => l.source),
  };
}
