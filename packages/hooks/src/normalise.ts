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

/** Paths named in an apply_patch body: "*** Update File: src/a.ts". */
function patchPaths(patch: string | undefined): string[] {
  if (!patch) return [];
  return [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) =>
    (m[1] ?? "").trim(),
  );
}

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
    case "apply_patch": {
      const first = patchPaths(str(args.patchText) ?? str(args.patch))[0];
      action = { ...base, kind: "file_write", path: absolute(cwd, first) };
      break;
    }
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
