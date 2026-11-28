import { appendFileSync } from "node:fs";
import type { AgentTool } from "@leash/core";
import { type LeashConfig, loadConfig } from "./config";
import { type Classifier, evaluate, type Verdict } from "./decide";
import { createGatewayClient, type FetchLike } from "./gateway-client";
import { type GitRunner, resolveAgent } from "./identity";
import {
  ClaudeCodePayloadSchema,
  fromClaudeCode,
  fromOpenCode,
  type NormalisedCall,
  OpenCodePayloadSchema,
} from "./normalise";

/** What the CLI prints and exits with. */
export interface HookResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/** Injection points for tests; production uses the real environment. */
export interface HookDeps {
  env?: Record<string, string | undefined>;
  fetch?: FetchLike;
  classify?: Classifier;
  git?: GitRunner;
  host?: string;
  config?: (cwd: string) => LeashConfig;
}

export async function decideCall(
  call: NormalisedCall,
  tool: AgentTool,
  deps: HookDeps = {},
): Promise<Verdict> {
  const env = deps.env ?? process.env;
  const config = deps.config ? deps.config(call.cwd) : loadConfig({ cwd: call.cwd, env });
  const client = createGatewayClient({
    url: config.gatewayUrl,
    token: config.token,
    fetch: deps.fetch,
  });
  return evaluate(call.action, {
    client,
    classify: deps.classify,
    timeoutMs: (config.approvalTimeoutSeconds + 5) * 1000,
    agent: () =>
      resolveAgent({
        tool,
        cwd: call.cwd,
        sessionId: call.sessionId,
        config,
        env,
        git: deps.git,
        host: deps.host,
      }),
  });
}

/** Appends `{payload, verdict}` to $LEASH_HOOK_LOG, for recording real payloads. Never throws. */
function record(
  env: Record<string, string | undefined>,
  hook: string,
  payload: unknown,
  verdict: unknown,
) {
  const file = env.LEASH_HOOK_LOG;
  if (!file) return;
  try {
    appendFileSync(
      file,
      `${JSON.stringify({ at: new Date().toISOString(), hook, payload, verdict })}\n`,
    );
  } catch {
    // Logging must never change a decision.
  }
}

function parseJson(stdin: string): unknown {
  try {
    return JSON.parse(stdin);
  } catch {
    return undefined;
  }
}

/** Maps a Verdict to Claude Code's PreToolUse output (https://code.claude.com/docs/en/hooks#pretooluse-decision-control). */
export function claudeCodeOutput(verdict: Verdict): HookResult {
  if (verdict.outcome === "pass") return { stdout: "", stderr: "", exitCode: 0 };
  const output = {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: verdict.outcome,
      // deny: Claude reads this. ask: shown to the human in the permission prompt.
      permissionDecisionReason: verdict.reason,
      // allow: the reason only reaches the debug log, so tell Claude via additionalContext.
      ...(verdict.outcome === "allow" ? { additionalContext: verdict.reason } : {}),
    },
  };
  return { stdout: JSON.stringify(output), stderr: "", exitCode: 0 };
}

/** `leash hook claude-code`: PreToolUse JSON on stdin → decision JSON on stdout. */
export async function runClaudeCodeHook(stdin: string, deps: HookDeps = {}): Promise<HookResult> {
  const env = deps.env ?? process.env;
  const parsed = ClaudeCodePayloadSchema.safeParse(parseJson(stdin));
  if (!parsed.success) {
    // Exit 2 blocks the call and hands stderr to Claude. We can't check what we can't read.
    return {
      stdout: "",
      stderr:
        "Leash could not read the PreToolUse payload, so it blocked this call. Check the Leash hook install.",
      exitCode: 2,
    };
  }
  const payload = parsed.data;
  if (payload.hook_event_name && payload.hook_event_name !== "PreToolUse") {
    return { stdout: "", stderr: "", exitCode: 0 };
  }
  const call = fromClaudeCode(payload);
  const verdict: Verdict = call
    ? await decideCall(call, "claude-code", deps)
    : { outcome: "pass", findings: [] };
  record(env, "claude-code", payload, verdict);
  return claudeCodeOutput(verdict);
}

/** The JSON `leash hook opencode` prints for the OpenCode plugin. */
export interface OpenCodeVerdict {
  outcome: Verdict["outcome"];
  reason?: string;
  capabilities?: string[];
}

export function openCodeOutput(verdict: Verdict): HookResult {
  const body: OpenCodeVerdict =
    verdict.outcome === "pass"
      ? { outcome: "pass" }
      : {
          outcome: verdict.outcome,
          reason: verdict.reason,
          capabilities: [...new Set(verdict.findings.map((f) => f.capability))],
        };
  return { stdout: JSON.stringify(body), stderr: "", exitCode: 0 };
}

/** `leash hook opencode`: the plugin's payload on stdin → OpenCodeVerdict on stdout. */
export async function runOpenCodeHook(stdin: string, deps: HookDeps = {}): Promise<HookResult> {
  const env = deps.env ?? process.env;
  const parsed = OpenCodePayloadSchema.safeParse(parseJson(stdin));
  if (!parsed.success) {
    return openCodeOutput({
      outcome: "deny",
      findings: [],
      source: "fail-closed",
      reason:
        "Leash could not read the OpenCode tool call, so it blocked it. Check the Leash plugin install.",
    });
  }
  const call = fromOpenCode(parsed.data);
  const verdict: Verdict = call
    ? await decideCall(call, "opencode", deps)
    : { outcome: "pass", findings: [] };
  record(env, "opencode", parsed.data, verdict);
  return openCodeOutput(verdict);
}
