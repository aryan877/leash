import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
// Embedded as text, so the compiled binary can install the plugin without the repo next to it.
import openCodePlugin from "../opencode/leash.ts" with { type: "text" };
import { agents, type HookName, type LifecycleKind } from "./agents";
import { COMPILED, leashHome, samePath } from "./config";

export const CLI_PATH = resolve(import.meta.dir, "cli.ts");
export const OPENCODE_PLUGIN_SOURCE = resolve(import.meta.dir, "../opencode/leash.ts");
/** TypeScript types the import by the module, not by the `text` attribute. */
const OPENCODE_PLUGIN_TEXT = openCodePlugin as unknown as string;
const BAKED_MARKER = "null; // leash:installed-command";
const INSTALLED_MARKER = "// leash:installed-command";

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
  /** bun when running from source, or the standalone leash binary when `cliPath` is null. */
  bunPath: string;
  /** The CLI source bun runs; null when `bunPath` is the compiled binary. Default: this repo's. */
  cliPath?: string | null;
  /** How long the agent may wait on the hook: the approval hold plus a margin. */
  timeoutSeconds: number;
  /** User-level install: write the agent's config under this home directory, not `projectDir`. */
  home?: string;
  /** For CODEX_HOME, COPILOT_HOME and XDG_CONFIG_HOME in user-level installs. */
  env?: Record<string, string | undefined>;
  /** Opt-in: also send the user's prompts (up to 2,000 chars) to the session timeline. */
  capturePrompts?: boolean;
}

/**
 * How agents start this leash: `[binary]` when compiled, else `[bun, cli.ts]`. The installed
 * binary is spelled `$HOME/.leash/bin/leash`, not the resolved path the OS reports.
 */
export function launcher(execPath: string = process.execPath, compiled: boolean = COMPILED) {
  if (!compiled) return { bunPath: execPath, cliPath: CLI_PATH };
  const installed = join(leashHome(), "bin", "leash");
  return { bunPath: samePath(installed, execPath) ? installed : execPath, cliPath: null };
}

const shellQuote = (s: string): string =>
  /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Shell-form command, so it works in every agent that runs hook commands through a shell.
 * Lifecycle hooks name their event, so they never fail closed even on a payload Leash can't read.
 */
export function hookCommand(
  agent: HookName,
  bunPath: string,
  cliPath: string | null = CLI_PATH,
  event?: string,
): string {
  const argv = cliPath === null ? [bunPath] : [bunPath, cliPath];
  return `${argv.map(shellQuote).join(" ")} hook ${agent}${event ? ` --event ${event}` : ""}`;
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
  return Boolean(
    text && new RegExp(`\\bhook ${agent}\\b`).test(text) && /leash|cli\.ts/.test(text),
  );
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
function upsertGroup(
  settings: Json,
  event: string,
  group: MatcherGroup,
  mine: (h: Json) => boolean,
): Json {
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
  const next =
    at === -1 ? [...others, entry] : [...others.slice(0, at), entry, ...others.slice(at)];
  return { ...file, version: file.version ?? 1, hooks: { ...hooks, [event]: next } };
}

/** Removes Leash's handlers from one event only. */
function dropEvent(file: Json, event: string, mine: (h: Json) => boolean): Json {
  const hooks = (file.hooks ?? {}) as Json;
  if (!Array.isArray(hooks[event])) return file;
  const { [event]: entries, ...others } = hooks;
  const kept = (withoutLeash({ hooks: { [event]: entries } }, mine).hooks ?? {}) as Json;
  return { ...file, hooks: { ...others, ...kept } };
}

/**
 * Session start/end (always) and prompt submit (only with capturePrompts) for the session
 * timeline, where the agent's docs define them. Without capturePrompts, an earlier prompt hook goes.
 */
function withLifecycle(
  agent: HookName,
  file: Json,
  o: InstallOptions,
  shape: "group" | "flat",
  handler: (event: string, kind: LifecycleKind) => Json,
): Json {
  const events = agents[agent].lifecycle;
  if (!events) return file;
  const mine = isLeash(agent);
  let next = file;
  for (const kind of ["session_start", "session_end", "prompt"] as const) {
    const event = events[kind];
    if (kind === "prompt" && !o.capturePrompts) {
      next = dropEvent(next, event, mine);
      continue;
    }
    const entry = handler(event, kind);
    next =
      shape === "group"
        ? upsertGroup(next, event, { hooks: [entry] }, mine)
        : upsertFlat(next, event, entry, mine);
  }
  return next;
}

/** A lifecycle hook's command: the same leash, told which event it is. */
const eventCommand = (agent: HookName, o: InstallOptions, event: string) =>
  hookCommand(agent, o.bunPath, o.cliPath, event);

function noted(
  result: Omit<InstallResult, "notes">,
  label: string,
  extra: string[] = [],
  o?: InstallOptions,
  agent?: HookName,
): InstallResult {
  const head = result.changed
    ? `${result.created ? "created" : "updated"} ${result.path} with the Leash ${label} hook`
    : `${result.path} already has the current Leash ${label} hook; nothing changed`;
  const events = agent ? agents[agent].lifecycle : undefined;
  const timeline = events
    ? [
        o?.capturePrompts
          ? `session start/end and prompts (${events.prompt}, up to 2,000 chars) go to the Leash timeline`
          : "session start/end go to the Leash timeline; prompts aren't sent (opt in: --capture-prompts)",
      ]
    : [];
  return { ...result, notes: [head, ...timeline, ...extra] };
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

/** The agent's user-level config, the one `leash install <agent> --global` writes. */
export function userConfigPath(
  agent: HookName,
  home: string,
  env: Record<string, string | undefined> = process.env,
): string {
  switch (agent) {
    case "claude-code":
      return join(home, ".claude", "settings.json");
    case "codex":
      return join(env.CODEX_HOME || join(home, ".codex"), "hooks.json");
    case "gemini":
      return join(home, ".gemini", "settings.json");
    case "copilot":
      return join(env.COPILOT_HOME || join(home, ".copilot"), "hooks", "leash.json");
    case "cursor":
      return join(home, ".cursor", "hooks.json");
    case "opencode":
      return join(env.XDG_CONFIG_HOME || join(home, ".config"), "opencode", "plugins", "leash.ts");
  }
}

const target = (agent: HookName, o: Pick<InstallOptions, "projectDir" | "home" | "env">) =>
  o.home ? userConfigPath(agent, o.home, o.env) : configPath(agent, o.projectDir);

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
  const r = editJson(target("claude-code", o), (s) =>
    withLifecycle(
      "claude-code",
      upsertGroup(
        s,
        "PreToolUse",
        { matcher: CLAUDE_CODE_MATCHER, hooks: [handler] },
        isLeash("claude-code"),
      ),
      o,
      "group",
      // `async` runs them in the background: a session or prompt never waits on Leash.
      // SessionEnd stays synchronous inside Claude Code's 1.5 s exit budget (we take ~30 ms).
      (event, kind) => ({
        type: "command",
        command: eventCommand("claude-code", o, event),
        ...(kind === "session_end" ? {} : { timeout: 10, async: true }),
      }),
    ),
  );
  return noted(r, "PreToolUse", [], o, "claude-code");
}

/** Codex: `.codex/hooks.json` PreToolUse (https://learn.chatgpt.com/codex/hooks). */
export function installCodex(o: InstallOptions): InstallResult {
  const handler = {
    type: "command",
    command: hookCommand("codex", o.bunPath, o.cliPath),
    timeout: o.timeoutSeconds,
    // Without it, a hook that times out, can't start or prints garbage lets the call run.
    onFailure: "block",
    statusMessage: STATUS,
  };
  const r = editJson(target("codex", o), (s) =>
    withLifecycle(
      "codex",
      upsertGroup(s, "PreToolUse", { matcher: CODEX_MATCHER, hooks: [handler] }, isLeash("codex")),
      o,
      "group",
      // Codex caps SessionEnd at 3 s and warns about anything longer.
      (event, kind) => ({
        type: "command",
        command: eventCommand("codex", o, event),
        timeout: kind === "session_end" ? 3 : 10,
      }),
    ),
  );
  return noted(
    r,
    "PreToolUse",
    o.home
      ? ["Codex runs a new or changed hook only after you trust it: open Codex and run /hooks."]
      : [
          "Codex loads project hooks only in a trusted project, after you trust them in /hooks",
          "(or per run with --dangerously-bypass-hook-trust, for automation that vets hooks itself).",
        ],
    o,
    "codex",
  );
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
  const r = editJson(target("gemini", o), (s) =>
    withLifecycle(
      "gemini",
      upsertGroup(
        s,
        "BeforeTool",
        { matcher: GEMINI_MATCHER, hooks: [handler] },
        isLeash("gemini"),
      ),
      o,
      "group",
      (event) => ({
        name: "leash",
        type: "command",
        command: eventCommand("gemini", o, event),
        timeout: 10_000,
      }),
    ),
  );
  return noted(
    r,
    "BeforeTool",
    o.home
      ? []
      : ["Gemini CLI fingerprints project hooks: approve the 'leash' hook the first time it asks."],
    o,
    "gemini",
  );
}

/** Copilot CLI: `.github/hooks/leash.json` preToolUse (https://docs.github.com/en/copilot/reference/hooks-reference). */
export function installCopilot(o: InstallOptions): InstallResult {
  const entry = {
    type: "command",
    bash: hookCommand("copilot", o.bunPath, o.cliPath),
    // Copilot treats a timed-out preToolUse hook as "no decision", so outlast the approval hold.
    timeoutSec: o.timeoutSeconds,
  };
  const r = editJson(target("copilot", o), (s) =>
    withLifecycle(
      "copilot",
      upsertFlat(s, "preToolUse", entry, isLeash("copilot")),
      o,
      "flat",
      (event) => ({ type: "command", bash: eventCommand("copilot", o, event), timeoutSec: 10 }),
    ),
  );
  const extra: string[] = [];
  // Copilot reads the repository's .claude/settings.json, not the user's.
  const claude = configPath("claude-code", o.projectDir);
  if (!o.home && existsSync(claude) && readFileSync(claude, "utf8").includes("hook claude-code")) {
    extra.push(
      "Copilot CLI also runs hooks from .claude/settings.json, so with both installed it checks each call twice.",
    );
  }
  return noted(r, "preToolUse", extra, o, "copilot");
}

/**
 * Cursor: `.cursor/hooks.json` (https://cursor.com/docs/agent/hooks). Shell and MCP calls use the
 * hooks that can ask; reads and writes use the allow/deny ones. `failClosed` blocks on hook errors.
 */
export function installCursor(o: InstallOptions): InstallResult {
  const command = hookCommand("cursor", o.bunPath, o.cliPath);
  const base = { command, timeout: o.timeoutSeconds, failClosed: true };
  const mine = isLeash("cursor");
  const r = editJson(target("cursor", o), (s) => {
    let next = upsertFlat(s, "beforeShellExecution", base, mine);
    next = upsertFlat(next, "beforeMCPExecution", base, mine);
    next = upsertFlat(next, "beforeReadFile", base, mine);
    next = upsertFlat(next, "preToolUse", { ...base, matcher: "Write|Delete" }, mine);
    // No failClosed here: these only report, and must never block a session or a prompt.
    return withLifecycle("cursor", next, o, "flat", (event) => ({
      command: eventCommand("cursor", o, event),
      timeout: 10,
    }));
  });
  return noted(
    r,
    "beforeShellExecution/beforeMCPExecution/beforeReadFile/preToolUse",
    o.home ? [] : ["Cursor runs project hooks in trusted workspaces."],
    o,
    "cursor",
  );
}

/**
 * OpenCode: copies the plugin to `.opencode/plugins/leash.ts` (or the user's
 * `~/.config/opencode/plugins/leash.ts`) with the CLI command baked in.
 */
export function installOpenCode(
  o: Omit<InstallOptions, "timeoutSeconds"> & { pluginSource?: string },
): InstallResult {
  const source = o.pluginSource ? readFileSync(o.pluginSource, "utf8") : OPENCODE_PLUGIN_TEXT;
  if (!source.includes(BAKED_MARKER))
    throw new Error("OpenCode plugin source is missing its install marker");
  const cliPath = o.cliPath === undefined ? CLI_PATH : o.cliPath;
  const command = JSON.stringify(cliPath === null ? [o.bunPath] : [o.bunPath, cliPath]);
  const text = source.replace(BAKED_MARKER, `${command}; ${INSTALLED_MARKER}`);
  const path = target("opencode", o);
  const created = !existsSync(path);
  const changed = created || readFileSync(path, "utf8") !== text;
  if (changed) writeAtomic(path, text);
  return {
    path,
    changed,
    created,
    notes: [
      changed
        ? `${created ? "installed" : "updated"} ${path}`
        : `${path} is current; nothing changed`,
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

/** Each agent's pre-tool event, the one that decides (OpenCode's plugin has none). */
const GATE_EVENTS: Record<HookName, string> = {
  "claude-code": "PreToolUse",
  codex: "PreToolUse",
  gemini: "BeforeTool",
  copilot: "preToolUse",
  cursor: "beforeShellExecution",
  opencode: "",
};

/** Whether the agent's own prompt hook from Leash is installed (opt-in prompt capture). */
export function capturesPrompts(agent: HookName, path: string): boolean {
  const event = agents[agent].lifecycle?.prompt;
  if (!event || !existsSync(path)) return false;
  try {
    const entries = (JSON.parse(readFileSync(path, "utf8")) as { hooks?: Json }).hooks?.[event];
    if (!Array.isArray(entries)) return false;
    const mine = isLeash(agent);
    return (entries as Json[]).some((e) =>
      Array.isArray(e.hooks) ? (e.hooks as Json[]).some(mine) : mine(e),
    );
  } catch {
    return false;
  }
}

/** Whether the agent's project config already has a Leash hook. */
export function isInstalled(agent: HookName, projectDir: string): boolean {
  return installedCommand(agent, configPath(agent, projectDir)) !== undefined;
}

/** The Leash hook command in `path` (for OpenCode, the plugin's baked argv), if there is one. */
export function installedCommand(agent: HookName, path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, "utf8");
  if (agent === "opencode") {
    const baked = new RegExp(`= (\\[.*\\]); ${INSTALLED_MARKER}`).exec(text)?.[1];
    if (!baked) return undefined;
    try {
      return `${(JSON.parse(baked) as string[]).map(shellQuote).join(" ")} hook opencode`;
    } catch {
      return baked;
    }
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const mine = isLeash(agent);
  const hooks = (json as { hooks?: Record<string, unknown> } | null)?.hooks ?? {};
  // The gate (the pre-tool event) first; lifecycle hooks carry an --event suffix.
  const gate = GATE_EVENTS[agent];
  const ordered = [
    hooks[gate],
    ...Object.entries(hooks)
      .filter(([e]) => e !== gate)
      .map(([, v]) => v),
  ];
  for (const entries of ordered) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries as Json[]) {
      const handlers = Array.isArray(entry.hooks) ? (entry.hooks as Json[]) : [entry];
      const found = handlers.find(mine);
      if (found) return [found.command, found.bash].find((v): v is string => typeof v === "string");
    }
  }
  return undefined;
}

/** Drops Leash's handlers from every event; groups and events left empty go too. */
function withoutLeash(file: Json, mine: (h: Json) => boolean): Json {
  if (!file.hooks || typeof file.hooks !== "object") return file;
  const hooks: Json = {};
  for (const [event, entries] of Object.entries(file.hooks as Json)) {
    if (!Array.isArray(entries)) {
      hooks[event] = entries;
      continue;
    }
    const kept: Json[] = [];
    for (const entry of entries as Json[]) {
      if (!Array.isArray(entry.hooks)) {
        if (!mine(entry)) kept.push(entry);
        continue;
      }
      const handlers = (entry.hooks as Json[]).filter((h) => !mine(h));
      if (handlers.length === entry.hooks.length) kept.push(entry);
      else if (handlers.length > 0) kept.push({ ...entry, hooks: handlers });
    }
    if (kept.length > 0 || entries.length === 0) hooks[event] = kept;
  }
  const { hooks: _, ...rest } = file;
  return Object.keys(hooks).length > 0 ? { ...rest, hooks } : rest;
}

/**
 * Removes only Leash's own entries from the agent's config at `path`; everything else stays.
 * Files that are Leash's alone (Copilot's `leash.json`, the OpenCode plugin) are deleted.
 */
export function uninstall(agent: HookName, path: string): InstallResult {
  const result = (changed: boolean, note: string): InstallResult => ({
    path,
    changed,
    created: false,
    notes: [note],
  });
  if (installedCommand(agent, path) === undefined) {
    return result(false, `${path} has no Leash hook; nothing changed`);
  }
  if (agent === "opencode") {
    rmSync(path);
    return result(true, `removed the Leash plugin ${path}`);
  }
  const r = editJson(path, (s) => withoutLeash(s, isLeash(agent)));
  const left = JSON.parse(readFileSync(path, "utf8")) as Json;
  if (agent === "copilot" && !left.hooks) {
    rmSync(path);
    return result(true, `removed ${path} (it only held the Leash hook)`);
  }
  return result(r.changed, `removed the Leash hook from ${path}; other settings kept`);
}
