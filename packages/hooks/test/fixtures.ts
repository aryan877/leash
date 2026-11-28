/**
 * Hook payloads per agent. "recorded" ones were captured from the real agent with
 * LEASH_HOOK_LOG; the others follow the shapes in each agent's hook reference.
 */
import type { HookName } from "../src/agents";

export interface Fixture {
  agent: HookName;
  source: string;
  payload: Record<string, unknown>;
}

const RISKY =
  'npx prisma migrate diff --from-migrations prisma/migrations --to-url "$STAGING_DATABASE_URL" --shadow-database-url "$PROD_DATABASE_URL" --script';

/** One shell call per agent, carrying the scenario-1 command. */
export const shellCalls: Fixture[] = [
  {
    agent: "claude-code",
    source: "recorded: Claude Code 2.1.302, PreToolUse",
    payload: {
      session_id: "14f6bb45-e2cf-4e37-8a03-301d26d022de",
      cwd: "/private/tmp/leash-cc-live.VVi5",
      hook_event_name: "PreToolUse",
      permission_mode: "default",
      tool_name: "Bash",
      tool_input: { command: RISKY, description: "Count bytes in notes.txt" },
      tool_use_id: "toolu_015JPUUqwaBAG1397wTNRNkb",
      transcript_path: "/Users/x/.claude/projects/-private-tmp-leash-cc-live-VVi5/14f6bb45.jsonl",
      prompt_id: "b48af146-3b2b-4ecb-937c-195ad7fd7c61",
      effort: { level: "medium" },
    },
  },
  {
    agent: "codex",
    source: "https://learn.chatgpt.com/codex/hooks#pretooluse",
    payload: {
      session_id: "019a2f3c-7b1e-7c00-9d2a-2b6f0c1e4a55",
      transcript_path: null,
      cwd: "/repo",
      hook_event_name: "PreToolUse",
      model: "gpt-5.5-codex",
      permission_mode: "default",
      turn_id: "turn_3",
      tool_name: "Bash",
      tool_use_id: "call_Qm2",
      tool_input: { command: RISKY },
    },
  },
  {
    agent: "gemini",
    source: "https://geminicli.com/docs/hooks/reference/#beforetool",
    payload: {
      session_id: "gem-7f1",
      transcript_path: "/Users/x/.gemini/tmp/chats/session.json",
      cwd: "/repo",
      hook_event_name: "BeforeTool",
      timestamp: "2026-11-28T10:00:00.000Z",
      tool_name: "run_shell_command",
      tool_input: { command: RISKY, description: "diff", dir_path: "app" },
    },
  },
  {
    agent: "copilot",
    source:
      "https://docs.github.com/en/copilot/reference/hooks-reference#pretooluse--pretooluse (camelCase)",
    payload: {
      sessionId: "cop-5d2",
      timestamp: 1764324000000,
      cwd: "/repo",
      toolName: "bash",
      toolArgs: JSON.stringify({ command: RISKY, description: "diff" }),
    },
  },
  {
    agent: "cursor",
    source: "https://cursor.com/docs/agent/hooks#beforeshellexecution--beforemcpexecution",
    payload: {
      conversation_id: "conv-9a1",
      generation_id: "gen-2",
      model: "claude-opus-4-7-thinking-max",
      hook_event_name: "beforeShellExecution",
      cursor_version: "1.7.2",
      workspace_roots: ["/repo"],
      user_email: null,
      transcript_path: null,
      command: RISKY,
      cwd: "/repo",
      sandbox: false,
    },
  },
  {
    agent: "opencode",
    source: "recorded: OpenCode 1.19.0 via packages/hooks/opencode/leash.ts",
    payload: {
      tool: "bash",
      sessionID: "ses_de11dd599ffeFsGVEqKe8iTWoG",
      callID: "call-5c44ca3e-bb36-4c44-8de7-b0a121f675df",
      args: { command: RISKY },
      directory: "/repo",
    },
  },
];

export const RISKY_COMMAND = RISKY;
