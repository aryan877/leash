import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { HookName } from "./agents";

export const CLI_PATH = resolve(import.meta.dir, "cli.ts");
export const OPENCODE_PLUGIN_SOURCE = resolve(import.meta.dir, "../opencode/leash.ts");
const BAKED_MARKER = "null; // leash:installed-command";

/** Anchored, because a matcher with `|` or `.` is an unanchored regex in Claude Code and Codex. */
export const CLAUDE_CODE_MATCHER =
  "^(Bash|PowerShell|Monitor|Read|Glob|Grep|Write|Edit|MultiEdit|NotebookEdit|WebFetch|mcp__.*)$";
export const CODEX_MATCHER = "^(Bash|apply_patch|mcp__.*)$";
export const GEMINI_MATCHER =
  "^(run_shell_command|read_file|read_many_files|list_directory|glob|grep_search|search_file_content|write_file|replace|web_fetch|mcp_.*)$";
const STATUS = "Leash is checking this action";

export interface InstallResult {
  path: string;
  changed: boolean;
  created: boolean;
  notes: string[];
}

export interface InstallOptions {
  projectDir: string;
  bunPath: string;
  cliPath?: string;
  /** How long the agent may wait on the hook: the approval hold plus a margin. */
  timeoutSeconds: number;
  /** Claude Code only: write this settings file instead (used for --global). */
  settingsPath?: string;
}

const shellQuote = (s: string): string =>
  /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;

/** Shell-form command, so it works in every agent that runs hook commands through a shell. */
export function hookCommand(agent: HookName, bunPath: string, cliPath: string = CLI_PATH): string {
  return `${shellQuote(bunPath)} ${shellQuote(cliPath)} hook ${agent}`;
}

type Json = Record<string, unknown>;
interface MatcherGroup {
  matcher?: string;
  hooks?: Json[];
  [key: string]: unknown;
}

/** A handler Leash wrote for this agent, whatever the bun/CLI path was at the time. */
const isLeash = (agent: HookName) => (h: Json) => {
  const text = [h.command, h.bash].find((v): v is string => typeof v === "string");
  return Boolean(text && new RegExp(`\\bhook ${agent}\\b`).test(text) && /leash|cli\.ts/.test(text));
};

function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.leash-${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/** Read → edit → write only if the JSON changed. Refuses to touch a file that isn't a JSON object. */
function editJson(path: string, edit: (current: Json) => Json): Omit<InstallResult, "notes"> {
  const created = !existsSync(path);
  const before = created ? "" : readFileSync(path, "utf8");
  let current: unknown;
  try {
    current = before.trim() ? JSON.parse(before) : {};
  } catch (error) {
    throw new Error(`${path} isn't valid JSON (${(error as Error).message}); not touching it.`);
  }
  if (typeof current !== "object" || current === null || Array.isArray(current)) {
    throw new Error(`${path} isn't a JSON object; not touching it.`);
  }
  const next = edit(structuredClone(current as Json));
  const changed = JSON.stringify(next) !== JSON.stringify(current) || created;
  if (changed) writeAtomic(path, `${JSON.stringify(next, null, 2)}\n`);
  return { path, changed, created };
}

/** Claude Code / Codex / Gemini shape: `hooks[event] = [{ matcher, hooks: [handler] }]`. */
function upsertGroup(settings: Json, event: string, group: MatcherGroup, mine: (h: Json) => boolean): Json {
  const hooks = (settings.hooks ?? {}) as Json;
  const existing = Array.isArray(hooks[event]) ? (hooks[event] as MatcherGroup[]) : [];
  const next: MatcherGroup[] = [];
  let placed = false;
  for (const g of existing) {
    const handlers = Array.isArray(g.hooks) ? g.hooks : [];
    if (!handlers.some(mine)) {
      next.push(g);
      continue;
    }
    if (!placed) next.push(group);
    placed = true;
    const others = handlers.filter((h) => !mine(h));
    if (others.length > 0) next.push({ ...g, hooks: others });
  }
  if (!placed) next.push(group);
  return { ...settings, hooks: { ...hooks, [event]: next } };
}

/** Cursor / Copilot shape: `hooks[event] = [handler]`. */
function upsertFlat(file: Json, event: string, entry: Json, mine: (h: Json) => boolean): Json {
  const hooks = (file.hooks ?? {}) as Json;
  const existing = Array.isArray(hooks[event]) ? (hooks[event] as Json[]) : [];
  const at = existing.findIndex(mine);
  const others = existing.filter((h) => !mine(h));
  const next = at === -1 ? [...others, entry] : [...others.slice(0, at), entry, ...others.slice(at)];
  return { ...file, version: file.version ?? 1, hooks: { ...hooks, [event]: next } };
}

function noted(result: Omit<InstallResult, "notes">, label: string, extra: string[] = []): InstallResult {
  const head = result.changed
    ? `${result.created ? "created" : "updated"} ${result.path} with the Leash ${label} hook`
    : `${result.path} already has the current Leash ${label} hook; nothing changed`;
  return { ...result, notes: [head, ...extra] };
}

export function configPath(agent: HookName, projectDir: string): string {
  switch (agent) {
    case "claude-code":
      return join(projectDir, ".claude", "settings.json");
    case "codex":
      return join(projectDir, ".codex", "hooks.json");
    case "gemini":
      return join(projectDir, ".gemini", "settings.json");
    case "copilot":
      return join(projectDir, ".github", "hooks", "leash.json");
    case "cursor":
      return join(projectDir, ".cursor", "hooks.json");
    case "opencode":
      return join(projectDir, ".opencode", "plugins", "leash.ts");
  }
}

/** Claude Code: one PreToolUse group (https://code.claude.com/docs/en/hooks). */
export function installClaudeCode(o: InstallOptions): InstallResult {
  const command = hookCommand("claude-code", o.bunPath, o.cliPath);
  const handler = {
    type: "command",
    command,
    timeout: o.timeoutSeconds,
    // Fail closed if the hook can't start, crashes or times out (Claude Code ≥ 2.1.295).
    onFailure: "block",
    statusMessage: STATUS,
  };
  const path = o.settingsPath ?? configPath("claude-code", o.projectDir);
  const r = editJson(path, (s) =>
    upsertGroup(s, "PreToolUse", { matcher: CLAUDE_CODE_MATCHER, hooks: [handler] }, isLeash("claude-code")),
  );
  return noted(r, "PreToolUse");
}

/** Codex: `.codex/hooks.json` PreToolUse (https://learn.chatgpt.com/codex/hooks). */
export function installCodex(o: InstallOptions): InstallResult {
  const handler = {
    type: "command",
    command: hookCommand("codex", o.bunPath, o.cliPath),
    timeout: o.timeoutSeconds,
    statusMessage: STATUS,
  };
  const r = editJson(configPath("codex", o.projectDir), (s) =>
    upsertGroup(s, "PreToolUse", { matcher: CODEX_MATCHER, hooks: [handler] }, isLeash("codex")),
  );
  return noted(r, "PreToolUse", [
    "Codex loads project hooks only in a trusted project, after you trust them in /hooks",
    "(or per run with --dangerously-bypass-hook-trust, for automation that vets hooks itself).",
  ]);
}

/** Gemini CLI: `.gemini/settings.json` BeforeTool (https://geminicli.com/docs/hooks/reference/). */
export function installGemini(o: InstallOptions): InstallResult {
  const handler = {
    name: "leash",
    type: "command",
    command: hookCommand("gemini", o.bunPath, o.cliPath),
    timeout: o.timeoutSeconds * 1000, // Gemini counts milliseconds
    description: "Leash: risky actions need a Flagsmith switch or a human",
  };
  const r = editJson(configPath("gemini", o.projectDir), (s) =>
    upsertGroup(s, "BeforeTool", { matcher: GEMINI_MATCHER, hooks: [handler] }, isLeash("gemini")),
  );
  return noted(r, "BeforeTool", [
    "Gemini CLI fingerprints project hooks: approve the 'leash' hook the first time it asks.",
  ]);
}

/** Copilot CLI: `.github/hooks/leash.json` preToolUse (https://docs.github.com/en/copilot/reference/hooks-reference). */
export function installCopilot(o: InstallOptions): InstallResult {
  const entry = {
    type: "command",
    bash: hookCommand("copilot", o.bunPath, o.cliPath),
    // Copilot treats a timed-out preToolUse hook as "no decision", so outlast the approval hold.
    timeoutSec: o.timeoutSeconds,
  };
  const r = editJson(configPath("copilot", o.projectDir), (s) =>
    upsertFlat(s, "preToolUse", entry, isLeash("copilot")),
  );
  const extra: string[] = [];
  const claude = configPath("claude-code", o.projectDir);
  if (existsSync(claude) && readFileSync(claude, "utf8").includes("hook claude-code")) {
    extra.push(
      "Copilot CLI also runs hooks from .claude/settings.json, so with both installed it checks each call twice.",
    );
  }
  return noted(r, "preToolUse", extra);
}

/**
 * Cursor: `.cursor/hooks.json` (https://cursor.com/docs/agent/hooks). Shell and MCP calls use the
 * hooks that can ask; reads and writes use the allow/deny ones. `failClosed` blocks on hook errors.
 */
export function installCursor(o: InstallOptions): InstallResult {
  const command = hookCommand("cursor", o.bunPath, o.cliPath);
  const base = { command, timeout: o.timeoutSeconds, failClosed: true };
  const mine = isLeash("cursor");
  const r = editJson(configPath("cursor", o.projectDir), (s) => {
    let next = upsertFlat(s, "beforeShellExecution", base, mine);
    next = upsertFlat(next, "beforeMCPExecution", base, mine);
    next = upsertFlat(next, "beforeReadFile", base, mine);
    return upsertFlat(next, "preToolUse", { ...base, matcher: "Write|Delete" }, mine);
  });
  return noted(r, "beforeShellExecution/beforeMCPExecution/beforeReadFile/preToolUse", [
    "Cursor runs project hooks in trusted workspaces.",
  ]);
}

/** OpenCode: copies the plugin to `.opencode/plugins/leash.ts` with the CLI command baked in. */
export function installOpenCode(o: Omit<InstallOptions, "timeoutSeconds"> & { pluginSource?: string }): InstallResult {
  const source = readFileSync(o.pluginSource ?? OPENCODE_PLUGIN_SOURCE, "utf8");
  if (!source.includes(BAKED_MARKER)) throw new Error("OpenCode plugin source is missing its install marker");
  const command = JSON.stringify([o.bunPath, o.cliPath ?? CLI_PATH]);
  const text = source.replace(BAKED_MARKER, `${command}; // leash:installed-command`);
  const target = configPath("opencode", o.projectDir);
  const created = !existsSync(target);
  const changed = created || readFileSync(target, "utf8") !== text;
  if (changed) writeAtomic(target, text);
  return {
    path: target,
    changed,
    created,
    notes: [
      changed ? `${created ? "installed" : "updated"} ${target}` : `${target} is current; nothing changed`,
    ],
  };
}

export const installers: Record<HookName, (o: InstallOptions) => InstallResult> = {
  "claude-code": installClaudeCode,
  codex: installCodex,
  cursor: installCursor,
  gemini: installGemini,
  copilot: installCopilot,
  opencode: installOpenCode,
};

/** Whether the agent's project config already has a Leash hook. */
export function isInstalled(agent: HookName, projectDir: string): boolean {
  const path = configPath(agent, projectDir);
  if (!existsSync(path)) return false;
  const text = readFileSync(path, "utf8");
  return agent === "opencode" ? text.includes("leash:installed-command") : text.includes(`hook ${agent}`);
}
