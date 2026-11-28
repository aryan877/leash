import { isAbsolute, join, resolve } from "node:path";
import type { ActionInput } from "@leash/core";
import { z } from "zod";

/** One agent tool call, in Leash's own shape. */
export interface NormalisedCall {
  action: ActionInput;
  sessionId?: string;
  cwd: string;
}

const Input = z.record(z.string(), z.unknown());

/**
 * Claude Code PreToolUse stdin (https://code.claude.com/docs/en/hooks#pretooluse-input).
 * Unknown fields are kept so new Claude Code versions don't break the hook.
 */
export const ClaudeCodePayloadSchema = z
  .object({
    session_id: z.string().optional(),
    cwd: z.string().optional(),
    hook_event_name: z.string().optional(),
    permission_mode: z.string().optional(),
    tool_name: z.string().min(1),
    tool_input: Input.default({}),
    tool_use_id: z.string().optional(),
  })
  .loose();
export type ClaudeCodePayload = z.infer<typeof ClaudeCodePayloadSchema>;

/**
 * What `packages/hooks/opencode/leash.ts` sends to `leash hook opencode`: the V1
 * `tool.execute.before` input (`tool`, `sessionID`, `callID`) plus `output.args`, or the V2
 * `execute.before` event (`tool`, `input`), and the plugin's directory.
 */
export const OpenCodePayloadSchema = z
  .object({
    tool: z.string().min(1),
    sessionID: z.string().optional(),
    callID: z.string().optional(),
    args: Input.default({}),
    directory: z.string().optional(),
  })
  .loose();
export type OpenCodePayload = z.infer<typeof OpenCodePayloadSchema>;

const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const under = (base: string, pattern: string | undefined): string =>
  pattern ? (isAbsolute(pattern) ? pattern : join(base, pattern)) : base;

const absolute = (cwd: string, path: string | undefined): string | undefined =>
  path ? resolve(cwd, path) : undefined;

/** MCP tools sometimes carry a command, query or URL; surface it so classify() can see it. */
function mcpFields(input: Record<string, unknown>): Pick<ActionInput, "command" | "url"> {
  const command = str(input.command) ?? str(input.sql) ?? str(input.query) ?? str(input.cmd);
  const url = str(input.url) ?? str(input.endpoint);
  return { ...(command ? { command } : {}), ...(url ? { url } : {}) };
}

function compact(action: ActionInput): ActionInput {
  return Object.fromEntries(
    Object.entries(action).filter(([, v]) => v !== undefined),
  ) as ActionInput;
}

/**
 * Maps a Claude Code tool call to an ActionInput. Returns null for tools Leash doesn't govern
 * (Agent, TodoWrite, WebSearch, …), which are allowed without a check.
 */
export function fromClaudeCode(
  payload: ClaudeCodePayload,
  fallbackCwd = process.cwd(),
): NormalisedCall | null {
  const cwd = payload.cwd ?? fallbackCwd;
  const input = payload.tool_input;
  const toolName = payload.tool_name;
  const base = { toolName, input, cwd };
  let action: ActionInput | null = null;

  switch (toolName) {
    case "Bash":
    case "PowerShell":
    case "Monitor": {
      const command = str(input.command);
      if (command) action = { ...base, kind: "shell", command };
      break;
    }
    case "Read":
      action = { ...base, kind: "file_read", path: str(input.file_path) };
      break;
    case "Glob":
      action = {
        ...base,
        kind: "file_read",
        path: under(str(input.path) ?? cwd, str(input.pattern)),
      };
      break;
    case "Grep":
      action = { ...base, kind: "file_read", path: under(str(input.path) ?? cwd, str(input.glob)) };
      break;
    case "Write":
    case "Edit":
    case "MultiEdit":
      action = { ...base, kind: "file_write", path: str(input.file_path) };
      break;
    case "NotebookEdit":
      action = { ...base, kind: "file_write", path: str(input.notebook_path) };
      break;
    case "WebFetch":
      action = { ...base, kind: "http", url: str(input.url), method: "GET" };
      break;
    default:
      if (toolName.startsWith("mcp__")) action = { ...base, kind: "mcp", ...mcpFields(input) };
  }
  if (!action) return null;
  return {
    action: compact(action),
    cwd,
    ...(payload.session_id ? { sessionId: payload.session_id } : {}),
  };
}

/** Every file an apply_patch body touches, absolute: "*** Update File: src/a.ts", "*** Move to: …". */
function patchPaths(patch: string | undefined, cwd: string): string[] {
  if (!patch) return [];
  return [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)]
    .map((m) => (m[1] ?? "").trim())
    .filter(Boolean)
    .map((p) => resolve(cwd, p));
}

/**
 * A file action on every path a call names: `path` is the first, `input.paths` lists them all.
 * classify() checks both, so a risky file can't hide behind an ordinary first one.
 */
const onPaths = (
  base: Pick<ActionInput, "toolName" | "input" | "cwd">,
  kind: "file_read" | "file_write",
  paths: string[],
): ActionInput => ({
  ...base,
  kind,
  path: paths[0],
  ...(paths.length > 1 ? { input: { ...base.input, paths } } : {}),
});

const OPENCODE_UNGOVERNED = new Set([
  "todowrite",
  "todoread",
  "task",
  "skill",
  "question",
  "websearch",
  "codesearch",
  "lsp",
  "invalid",
  "batch",
  "plan_enter",
  "plan_exit",
]);

/** Maps an OpenCode tool call (lower-case built-in names, `<server>_<tool>` for MCP). */
export function fromOpenCode(
  payload: OpenCodePayload,
  fallbackCwd = process.cwd(),
): NormalisedCall | null {
  const args = payload.args;
  const cwd = str(args.workdir) ?? payload.directory ?? fallbackCwd;
  const toolName = payload.tool;
  const base = { toolName, input: args, cwd };
  let action: ActionInput | null = null;

  switch (toolName) {
    case "bash": {
      const command = str(args.command);
      if (command) action = { ...base, kind: "shell", command };
      break;
    }
    case "read":
    case "list":
      action = {
        ...base,
        kind: "file_read",
        path: absolute(cwd, str(args.filePath) ?? str(args.path)),
      };
      break;
    case "glob":
      action = {
        ...base,
        kind: "file_read",
        path: under(absolute(cwd, str(args.path)) ?? cwd, str(args.pattern)),
      };
      break;
    case "grep":
      action = {
        ...base,
        kind: "file_read",
        path: under(absolute(cwd, str(args.path)) ?? cwd, str(args.include)),
      };
      break;
    case "write":
    case "edit":
    case "multiedit":
      action = { ...base, kind: "file_write", path: absolute(cwd, str(args.filePath)) };
      break;
    case "patch":
    case "apply_patch":
      action = onPaths(base, "file_write", patchPaths(str(args.patchText) ?? str(args.patch), cwd));
      break;
    case "webfetch":
      action = { ...base, kind: "http", url: str(args.url), method: "GET" };
      break;
    default:
      if (!OPENCODE_UNGOVERNED.has(toolName) && toolName.includes("_")) {
        action = { ...base, kind: "mcp", ...mcpFields(args) };
      }
  }
  if (!action) return null;
  return {
    action: compact(action),
    cwd,
    ...(payload.sessionID ? { sessionId: payload.sessionID } : {}),
  };
}

const done = (
  action: ActionInput | null,
  cwd: string,
  sessionId?: string,
): NormalisedCall | null =>
  action ? { action: compact(action), cwd, ...(sessionId ? { sessionId } : {}) } : null;

/** A JSON value that may arrive as a JSON string (Cursor MCP params, Copilot toolArgs). */
const objectish = z.preprocess((value) => {
  if (typeof value !== "string") return value ?? {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { value };
  } catch {
    return { value };
  }
}, Input);

/**
 * Codex PreToolUse (https://learn.chatgpt.com/codex/hooks#pretooluse). Same envelope as Claude
 * Code; `Bash` and `apply_patch` put their text in `tool_input.command`.
 */
export const CodexPayloadSchema = z
  .object({
    session_id: z.string().optional(),
    turn_id: z.string().optional(),
    cwd: z.string().optional(),
    hook_event_name: z.string().optional(),
    tool_name: z.string().min(1),
    tool_input: objectish.default({}),
    tool_use_id: z.string().optional(),
  })
  .loose();
export type CodexPayload = z.infer<typeof CodexPayloadSchema>;

/** Codex sometimes hands over argv (`["bash", "-lc", "…"]`) instead of a command line. */
function commandText(value: unknown): string | undefined {
  if (typeof value === "string") return str(value);
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) return undefined;
  const argv = value as string[];
  const shell = /(^|\/)(ba|z|da)?sh$/.test(argv[0] ?? "") && /^-l?c$/.test(argv[1] ?? "");
  return str(shell ? argv.slice(2).join(" ") : argv.join(" "));
}

export function fromCodex(
  payload: CodexPayload,
  fallbackCwd = process.cwd(),
): NormalisedCall | null {
  const cwd = payload.cwd ?? fallbackCwd;
  const input = payload.tool_input;
  const toolName = payload.tool_name;
  const base = { toolName, input, cwd };
  let action: ActionInput | null = null;
  if (toolName === "Bash") {
    const command = commandText(input.command);
    if (command) action = { ...base, kind: "shell", command };
  } else if (toolName === "apply_patch") {
    const paths = patchPaths(commandText(input.command) ?? str(input.input), cwd);
    action = onPaths(base, "file_write", paths);
  } else if (toolName.startsWith("mcp__")) {
    action = { ...base, kind: "mcp", ...mcpFields(input) };
  }
  return done(action, cwd, payload.session_id);
}

/** Gemini CLI BeforeTool (https://geminicli.com/docs/hooks/reference/#beforetool). */
export const GeminiPayloadSchema = z
  .object({
    session_id: z.string().optional(),
    cwd: z.string().optional(),
    hook_event_name: z.string().optional(),
    tool_name: z.string().min(1),
    tool_input: objectish.default({}),
  })
  .loose();
export type GeminiPayload = z.infer<typeof GeminiPayloadSchema>;

const firstUrl = (text: string | undefined) => text?.match(/https?:\/\/[^\s"'<>)]+/)?.[0];
const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is string => Boolean(str(v)));

/** Tool argument keys from https://geminicli.com/docs/reference/tools#tool-argument-keys. */
export function fromGemini(
  payload: GeminiPayload,
  fallbackCwd = process.cwd(),
): NormalisedCall | null {
  const root = payload.cwd ?? fallbackCwd;
  const input = payload.tool_input;
  const toolName = payload.tool_name;
  const dir = absolute(root, str(input.dir_path)) ?? root;
  const base = { toolName, input, cwd: root };
  let action: ActionInput | null = null;
  switch (toolName) {
    case "run_shell_command": {
      const command = str(input.command);
      if (command) action = { ...base, cwd: dir, kind: "shell", command };
      break;
    }
    case "read_file":
      action = { ...base, kind: "file_read", path: absolute(root, str(input.file_path)) };
      break;
    case "read_many_files": {
      const include = strings(input.include).map((p) => under(root, p));
      action = onPaths(base, "file_read", include.length > 0 ? include : [root]);
      break;
    }
    case "list_directory":
      action = { ...base, kind: "file_read", path: dir };
      break;
    case "glob":
      action = { ...base, kind: "file_read", path: under(dir, str(input.pattern)) };
      break;
    case "grep_search":
    case "search_file_content":
      action = { ...base, kind: "file_read", path: under(dir, str(input.include_pattern)) };
      break;
    case "write_file":
    case "replace":
      action = { ...base, kind: "file_write", path: absolute(root, str(input.file_path)) };
      break;
    case "web_fetch":
      action = { ...base, kind: "http", url: firstUrl(str(input.prompt)), method: "GET" };
      break;
    default:
      if (toolName.startsWith("mcp_")) action = { ...base, kind: "mcp", ...mcpFields(input) };
  }
  return done(action, action?.cwd ?? root, payload.session_id);
}

/**
 * GitHub Copilot CLI preToolUse (https://docs.github.com/en/copilot/reference/hooks-reference).
 * The native camelCase payload (`toolName`, `toolArgs`), or the VS Code compatible snake_case one
 * when a hook is configured as `PreToolUse`.
 */
export const CopilotPayloadSchema = z
  .object({
    sessionId: z.string().optional(),
    toolName: z.string().min(1).optional(),
    toolArgs: objectish.optional(),
    session_id: z.string().optional(),
    tool_name: z.string().min(1).optional(),
    tool_input: objectish.optional(),
    hook_event_name: z.string().optional(),
    cwd: z.string().optional(),
  })
  .loose()
  .refine((p) => p.toolName ?? p.tool_name, { message: "toolName (or tool_name) is required" });
export type CopilotPayload = z.infer<typeof CopilotPayloadSchema>;

const COPILOT_UNGOVERNED = new Set([
  "task",
  "ask_user",
  "update_todo",
  "web_search",
  "report_intent",
  "Agent",
  "AskUserQuestion",
  "TodoWrite",
  "WebSearch",
]);

export function fromCopilot(
  payload: CopilotPayload,
  fallbackCwd = process.cwd(),
): NormalisedCall | null {
  const toolName = payload.toolName ?? payload.tool_name ?? "";
  const input = payload.toolArgs ?? payload.tool_input ?? {};
  const sessionId = payload.sessionId ?? payload.session_id;
  const cwd = payload.cwd ?? fallbackCwd;
  const base = { toolName, input, cwd };
  const path = absolute(cwd, str(input.path) ?? str(input.file_path) ?? str(input.filePath));
  let action: ActionInput | null = null;
  switch (toolName) {
    case "bash":
    case "powershell":
    case "Bash": {
      const command = str(input.command);
      if (command) action = { ...base, kind: "shell", command };
      break;
    }
    case "view":
    case "Read":
      action = { ...base, kind: "file_read", path };
      break;
    case "glob":
    case "Glob":
      action = { ...base, kind: "file_read", path: under(path ?? cwd, str(input.pattern)) };
      break;
    case "grep":
    case "rg":
    case "Grep":
      action = { ...base, kind: "file_read", path: under(path ?? cwd, str(input.glob)) };
      break;
    case "create":
    case "edit":
    case "str_replace_editor":
    case "Write":
    case "Edit":
      action = { ...base, kind: "file_write", path };
      break;
    case "apply_patch": {
      const paths = patchPaths(str(input.input) ?? str(input.patch) ?? str(input.value), cwd);
      action = onPaths(base, "file_write", paths.length > 0 ? paths : path ? [path] : []);
      break;
    }
    case "web_fetch":
    case "WebFetch":
      action = { ...base, kind: "http", url: str(input.url), method: "GET" };
      break;
    default:
      // Anything else is an MCP or extension tool; classify() judges it by name and arguments.
      if (!COPILOT_UNGOVERNED.has(toolName)) action = { ...base, kind: "mcp", ...mcpFields(input) };
  }
  return done(action, cwd, sessionId);
}

/**
 * Cursor hooks (https://cursor.com/docs/agent/hooks). Leash registers one command for
 * `beforeShellExecution`, `beforeMCPExecution`, `beforeReadFile` and `preToolUse` (Write|Delete);
 * `hook_event_name` says which one fired.
 */
export const CursorPayloadSchema = z
  .object({
    hook_event_name: z.string().min(1),
    conversation_id: z.string().optional(),
    workspace_roots: z.array(z.string()).optional(),
    cwd: z.string().optional(),
    command: z.string().optional(),
    tool_name: z.string().optional(),
    tool_input: objectish.optional(),
    mcp_server_name: z.string().optional(),
    file_path: z.string().optional(),
  })
  .loose();
export type CursorPayload = z.infer<typeof CursorPayloadSchema>;

export function fromCursor(
  payload: CursorPayload,
  fallbackCwd = process.cwd(),
): NormalisedCall | null {
  const cwd = payload.cwd ?? payload.workspace_roots?.[0] ?? fallbackCwd;
  const input = payload.tool_input ?? {};
  let action: ActionInput | null = null;
  switch (payload.hook_event_name) {
    case "beforeShellExecution":
      if (payload.command) {
        action = {
          kind: "shell",
          toolName: "Shell",
          command: payload.command,
          cwd,
          input: { command: payload.command },
        };
      }
      break;
    case "beforeMCPExecution": {
      const toolName = `mcp__${payload.mcp_server_name ?? "unknown"}__${payload.tool_name ?? "unknown"}`;
      action = { kind: "mcp", toolName, cwd, input, ...mcpFields(input) };
      break;
    }
    case "beforeReadFile":
      // The payload carries the file's contents: never forward them to the gateway.
      action = {
        kind: "file_read",
        toolName: "Read",
        path: payload.file_path,
        cwd,
        input: { file_path: payload.file_path },
      };
      break;
    case "preToolUse": {
      const toolName = payload.tool_name ?? "";
      const path = absolute(cwd, str(input.file_path) ?? str(input.path) ?? str(input.target_file));
      if (toolName === "Write" || toolName === "Delete")
        action = { kind: "file_write", toolName, path, cwd, input };
      else if (toolName === "Shell" && str(input.command)) {
        action = {
          kind: "shell",
          toolName,
          command: str(input.command),
          cwd: str(input.working_directory) ?? cwd,
          input,
        };
      }
      break;
    }
  }
  return done(action, action?.cwd ?? cwd, payload.conversation_id);
}
