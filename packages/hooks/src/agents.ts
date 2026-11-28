import type { AgentTool } from "@leash/core";
import type { Verdict } from "./decide";
import {
  ClaudeCodePayloadSchema,
  CodexPayloadSchema,
  CopilotPayloadSchema,
  CursorPayloadSchema,
  fromClaudeCode,
  fromCodex,
  fromCopilot,
  fromCursor,
  fromGemini,
  fromOpenCode,
  GeminiPayloadSchema,
  type NormalisedCall,
  OpenCodePayloadSchema,
} from "./normalise";

/** What the CLI prints and exits with. */
export interface HookResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export const hookNames = [
  "claude-code",
  "codex",
  "cursor",
  "gemini",
  "copilot",
  "opencode",
] as const;
export type HookName = (typeof hookNames)[number];

export type Parsed =
  | { ok: true; call: NormalisedCall | null; event?: string }
  | { ok: false; error: string };

export type LifecycleKind = "session_start" | "session_end" | "prompt";

/**
 * The agent's own names for the events Leash reports to the session timeline, where its hook docs
 * define them. These hooks only report; they never block and never add context.
 */
export type LifecycleEvents = Record<LifecycleKind, string>;

/** Everything that differs between agents. The decision path in between is shared. */
export interface AgentAdapter {
  name: HookName;
  label: string;
  /** `AgentRef.tool` in the contract. */
  tool: AgentTool;
  /** Flagsmith identity prefix: `<prefix>@<host>`. */
  idPrefix: string;
  docs: string;
  parse(payload: unknown): Parsed;
  /** Whether the agent can show its own prompt for "ask" at this event. */
  canAsk(event?: string): boolean;
  output(verdict: Verdict, event?: string): HookResult;
  /** The payload couldn't be read: block in the agent's own terms. */
  unreadable(message: string): HookResult;
  lifecycle?: LifecycleEvents;
  /** The do-nothing answer to a lifecycle event (no context added, nothing blocked). */
  quiet?(kind: LifecycleKind): HookResult;
}

const ok = (stdout = "", exitCode = 0): HookResult => ({ stdout, stderr: "", exitCode });
const json = (body: unknown): HookResult => ok(JSON.stringify(body));
const block = (reason: string): HookResult => ({ stdout: "", stderr: reason, exitCode: 2 });

function parseWith<T>(
  schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } },
  payload: unknown,
  toCall: (data: T) => NormalisedCall | null,
  event: (data: T) => string | undefined,
  governed: (event: string | undefined) => boolean,
): Parsed {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) return { ok: false, error: "unreadable payload" };
  const name = event(parsed.data);
  return { ok: true, event: name, call: governed(name) ? toCall(parsed.data) : null };
}

const is =
  (...names: string[]) =>
  (event: string | undefined) =>
    !event || names.includes(event);
const eventOf = (data: { hook_event_name?: string }) => data.hook_event_name;

const claudeCode: AgentAdapter = {
  name: "claude-code",
  label: "Claude Code",
  tool: "claude-code",
  idPrefix: "claude-code",
  docs: "https://code.claude.com/docs/en/hooks",
  parse: (p) =>
    parseWith(ClaudeCodePayloadSchema, p, (d) => fromClaudeCode(d), eventOf, is("PreToolUse")),
  canAsk: () => true,
  output(verdict) {
    if (verdict.outcome === "pass") return ok();
    return json({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: verdict.outcome,
        // deny: Claude reads this. ask: shown to the human in the permission prompt.
        permissionDecisionReason: verdict.reason,
        // allow: the reason only reaches the debug log, so tell Claude via additionalContext.
        ...(verdict.outcome === "allow" ? { additionalContext: verdict.reason } : {}),
      },
    });
  },
  unreadable: block,
  // https://code.claude.com/docs/en/hooks: stdout on SessionStart/UserPromptSubmit becomes context.
  lifecycle: {
    session_start: "SessionStart",
    session_end: "SessionEnd",
    prompt: "UserPromptSubmit",
  },
  quiet: () => ok(),
};

const codex: AgentAdapter = {
  name: "codex",
  label: "Codex",
  tool: "codex",
  idPrefix: "codex",
  docs: "https://learn.chatgpt.com/codex/hooks#pretooluse",
  parse: (p) => parseWith(CodexPayloadSchema, p, (d) => fromCodex(d), eventOf, is("PreToolUse")),
  // Codex parses "ask" but doesn't support it yet: it would mark the hook failed and run the call.
  canAsk: () => false,
  output(verdict) {
    if (verdict.outcome === "pass") return ok();
    if (verdict.outcome === "deny") return block(verdict.reason);
    return json({
      hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: verdict.reason },
    });
  },
  unreadable: block,
  // https://learn.chatgpt.com/codex/hooks: plain stdout on SessionStart/UserPromptSubmit is context.
  lifecycle: {
    session_start: "SessionStart",
    session_end: "SessionEnd",
    prompt: "UserPromptSubmit",
  },
  quiet: () => ok(),
};

const gemini: AgentAdapter = {
  name: "gemini",
  label: "Gemini CLI",
  tool: "other",
  idPrefix: "gemini-cli",
  docs: "https://geminicli.com/docs/hooks/reference/#beforetool",
  parse: (p) => parseWith(GeminiPayloadSchema, p, (d) => fromGemini(d), eventOf, is("BeforeTool")),
  canAsk: () => false,
  output(verdict) {
    if (verdict.outcome === "pass") return ok("{}");
    if (verdict.outcome === "deny") return json({ decision: "deny", reason: verdict.reason });
    return json({ decision: "allow", systemMessage: verdict.reason });
  },
  unreadable: block,
  // https://geminicli.com/docs/hooks/reference/: BeforeAgent carries the prompt; stdout is JSON.
  lifecycle: { session_start: "SessionStart", session_end: "SessionEnd", prompt: "BeforeAgent" },
  quiet: () => ok("{}"),
};

const copilot: AgentAdapter = {
  name: "copilot",
  label: "Copilot CLI",
  tool: "other",
  idPrefix: "copilot-cli",
  docs: "https://docs.github.com/en/copilot/reference/hooks-reference#pretooluse-decision-control",
  parse: (p) =>
    parseWith(
      CopilotPayloadSchema,
      p,
      (d) => fromCopilot(d),
      eventOf,
      is("PreToolUse", "preToolUse"),
    ),
  canAsk: () => true,
  output(verdict) {
    if (verdict.outcome === "pass") return ok();
    return json({ permissionDecision: verdict.outcome, permissionDecisionReason: verdict.reason });
  },
  // A non-zero exit already denies in Copilot, but a JSON deny carries the reason.
  unreadable: (message) => json({ permissionDecision: "deny", permissionDecisionReason: message }),
  // https://docs.github.com/en/copilot/reference/hooks-reference: their output is ignored or optional.
  lifecycle: {
    session_start: "sessionStart",
    session_end: "sessionEnd",
    prompt: "userPromptSubmitted",
  },
  quiet: () => ok(),
};

const CURSOR_ASKS = new Set(["beforeShellExecution", "beforeMCPExecution"]);
const CURSOR_PERMISSION = new Set([...CURSOR_ASKS, "beforeReadFile", "preToolUse"]);

const cursor: AgentAdapter = {
  name: "cursor",
  label: "Cursor",
  tool: "cursor",
  idPrefix: "cursor",
  docs: "https://cursor.com/docs/agent/hooks",
  parse: (p) =>
    parseWith(
      CursorPayloadSchema,
      p,
      (d) => fromCursor(d),
      eventOf,
      () => true,
    ),
  // preToolUse accepts "ask" but doesn't enforce it, and beforeReadFile is allow/deny only.
  canAsk: (event) => CURSOR_ASKS.has(event ?? ""),
  output(verdict, event) {
    if (!CURSOR_PERMISSION.has(event ?? "")) return ok("{}");
    if (verdict.outcome === "pass") return json({ permission: "allow" });
    const first = verdict.reason.split("\n")[0] ?? verdict.reason;
    if (event === "beforeReadFile")
      return json({ permission: verdict.outcome, user_message: first });
    return json({
      permission: verdict.outcome,
      user_message: first,
      agent_message: verdict.reason,
    });
  },
  unreadable: (message) =>
    json({ permission: "deny", user_message: message, agent_message: message }),
  // https://cursor.com/docs/agent/hooks: sessionStart/End are fire-and-forget; the prompt hook answers.
  lifecycle: {
    session_start: "sessionStart",
    session_end: "sessionEnd",
    prompt: "beforeSubmitPrompt",
  },
  quiet: (kind) => (kind === "prompt" ? json({ continue: true }) : ok("{}")),
};

const opencode: AgentAdapter = {
  name: "opencode",
  label: "OpenCode",
  tool: "opencode",
  idPrefix: "opencode",
  docs: "https://opencode.ai/v1/docs/plugins",
  parse: (p) =>
    parseWith(
      OpenCodePayloadSchema,
      p,
      (d) => fromOpenCode(d),
      () => undefined,
      () => true,
    ),
  // A plugin can only throw, so "ask" blocks with the reason (packages/hooks/opencode/leash.ts).
  canAsk: () => false,
  output(verdict) {
    if (verdict.outcome === "pass") return json({ outcome: "pass" });
    return json({
      outcome: verdict.outcome,
      reason: verdict.reason,
      capabilities: [...new Set(verdict.findings.map((f) => f.capability))],
    });
  },
  unreadable: (message) => json({ outcome: "deny", reason: message }),
};

export const agents: Record<HookName, AgentAdapter> = {
  "claude-code": claudeCode,
  codex,
  cursor,
  gemini,
  copilot,
  opencode,
};

export const isHookName = (value: string | undefined): value is HookName =>
  (hookNames as readonly string[]).includes(value ?? "");
