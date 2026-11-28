import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Every tool Leash governs in Claude Code. Anchored, because a matcher with `|`/`.` is a regex. */
export const CLAUDE_CODE_MATCHER =
  "^(Bash|PowerShell|Monitor|Read|Glob|Grep|Write|Edit|MultiEdit|NotebookEdit|WebFetch|mcp__.*)$";

export const CLI_PATH = resolve(import.meta.dir, "cli.ts");
export const OPENCODE_PLUGIN_SOURCE = resolve(import.meta.dir, "../opencode/leash.ts");
const BAKED_MARKER = "null; // leash:installed-command";

export interface InstallResult {
  path: string;
  changed: boolean;
  created: boolean;
  notes: string[];
}

const shellQuote = (s: string): string =>
  /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;

/** Shell-form command, so it works on every Claude Code version that has hooks. */
export function claudeHookCommand(bunPath: string, cliPath: string = CLI_PATH): string {
  return `${shellQuote(bunPath)} ${shellQuote(cliPath)} hook claude-code`;
}

type Json = Record<string, unknown>;
interface MatcherGroup {
  matcher?: string;
  hooks?: Json[];
  [key: string]: unknown;
}

const isLeashHandler = (h: Json): boolean =>
  typeof h.command === "string" &&
  /\bhook claude-code\b/.test(h.command) &&
  /leash|cli\.ts/.test(h.command);

export interface InstallClaudeCodeOptions {
  settingsPath: string;
  bunPath: string;
  cliPath?: string;
  /** Claude Code's per-hook timeout. Must outlast the approval hold. */
  timeoutSeconds: number;
}

function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.leash-${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/**
 * Adds (or updates) the Leash PreToolUse hook in a Claude Code settings file. Idempotent: other
 * settings and hooks are kept, an existing Leash entry is replaced in place, and an unchanged file
 * isn't rewritten.
 */
export function installClaudeCode(options: InstallClaudeCodeOptions): InstallResult {
  const { settingsPath } = options;
  const created = !existsSync(settingsPath);
  const before = created ? "" : readFileSync(settingsPath, "utf8");
  let settings: Json;
  try {
    settings = before.trim() ? (JSON.parse(before) as Json) : {};
  } catch (error) {
    throw new Error(
      `${settingsPath} isn't valid JSON (${(error as Error).message}); not touching it.`,
    );
  }
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
    throw new Error(`${settingsPath} isn't a JSON object; not touching it.`);
  }

  const handler: Json = {
    type: "command",
    command: claudeHookCommand(options.bunPath, options.cliPath),
    timeout: options.timeoutSeconds,
    // Fail closed if the hook can't start, crashes or times out (Claude Code ≥ 2.1.295).
    onFailure: "block",
    statusMessage: "Leash is checking this action",
  };
  const group: MatcherGroup = { matcher: CLAUDE_CODE_MATCHER, hooks: [handler] };

  const hooks = (settings.hooks ?? {}) as Json;
  const existing = Array.isArray(hooks.PreToolUse) ? (hooks.PreToolUse as MatcherGroup[]) : [];
  const notes: string[] = [];
  const next: MatcherGroup[] = [];
  let placed = false;
  for (const g of existing) {
    const handlers = Array.isArray(g.hooks) ? g.hooks : [];
    if (!handlers.some(isLeashHandler)) {
      next.push(g);
      continue;
    }
    if (!placed) {
      next.push(group);
      placed = true;
    }
    const others = handlers.filter((h) => !isLeashHandler(h));
    if (others.length > 0) next.push({ ...g, hooks: others });
  }
  if (!placed) next.push(group);

  const updated: Json = { ...settings, hooks: { ...hooks, PreToolUse: next } };
  const after = `${JSON.stringify(updated, null, 2)}\n`;
  const changed = after !== before && JSON.stringify(updated) !== JSON.stringify(settings);
  if (changed) {
    writeAtomic(settingsPath, after);
    notes.push(
      created
        ? `created ${settingsPath} with the Leash PreToolUse hook`
        : existing.some((g) => (g.hooks ?? []).some(isLeashHandler))
          ? `updated the Leash PreToolUse hook in ${settingsPath}`
          : `added the Leash PreToolUse hook to ${settingsPath} (other settings kept)`,
    );
  } else {
    notes.push(`${settingsPath} already has the current Leash hook; nothing changed`);
  }
  return { path: settingsPath, changed, created, notes };
}

export interface InstallOpenCodeOptions {
  projectDir: string;
  bunPath: string;
  cliPath?: string;
  pluginSource?: string;
}

/** Copies the OpenCode plugin into `<project>/.opencode/plugins/leash.ts` with the CLI path baked in. */
export function installOpenCode(options: InstallOpenCodeOptions): InstallResult {
  const source = readFileSync(options.pluginSource ?? OPENCODE_PLUGIN_SOURCE, "utf8");
  if (!source.includes(BAKED_MARKER))
    throw new Error("OpenCode plugin source is missing its install marker");
  const command = JSON.stringify([options.bunPath, options.cliPath ?? CLI_PATH]);
  const text = source.replace(BAKED_MARKER, `${command}; // leash:installed-command`);
  const target = join(options.projectDir, ".opencode", "plugins", "leash.ts");
  const created = !existsSync(target);
  const changed = created || readFileSync(target, "utf8") !== text;
  if (changed) writeAtomic(target, text);
  return {
    path: target,
    changed,
    created,
    notes: [
      changed
        ? `${created ? "installed" : "updated"} ${target}`
        : `${target} is current; nothing changed`,
    ],
  };
}
