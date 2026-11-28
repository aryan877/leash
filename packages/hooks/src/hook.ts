import { appendFileSync } from "node:fs";
import { type AgentAdapter, agents, type HookName, type HookResult } from "./agents";
import { type LeashConfig, loadConfig } from "./config";
import { type Classifier, evaluate, type Verdict } from "./decide";
import { createGatewayClient, type FetchLike } from "./gateway-client";
import { type GitRunner, resolveAgent } from "./identity";
import type { NormalisedCall } from "./normalise";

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
  agent: Pick<AgentAdapter, "tool" | "idPrefix">,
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
    // The gateway holds the request until a human answers; give it the full approval window.
    timeoutMs: (config.approvalTimeoutSeconds + 5) * 1000,
    agent: () =>
      resolveAgent({
        tool: agent.tool,
        idPrefix: agent.idPrefix,
        cwd: call.cwd,
        sessionId: call.sessionId,
        config,
        env,
        git: deps.git,
        host: deps.host,
      }),
  });
}

/** For agents with no prompt of their own, an unanswered "ask" can only become a deny. */
export function withoutAsk(verdict: Verdict, label: string): Verdict {
  if (verdict.outcome !== "ask") return verdict;
  return {
    ...verdict,
    outcome: "deny",
    reason: `${verdict.reason}\n${label} can't show an approval prompt for this, so Leash blocked it. A human can approve it in the Leash console; then retry.`,
  };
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
  // Cursor's beforeReadFile sends the whole file; don't copy secrets into a log.
  const redacted =
    payload && typeof payload === "object" && "content" in payload
      ? { ...(payload as Record<string, unknown>), content: "[redacted]" }
      : payload;
  try {
    appendFileSync(
      file,
      `${JSON.stringify({ at: new Date().toISOString(), hook, payload: redacted, verdict })}\n`,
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

/**
 * `leash hook <agent>`: the agent's hook payload on stdin → its decision format on stdout. Every
 * agent shares one path: normalise, classify locally (no network for ordinary work), ask the
 * gateway and wait for a human if needed, fail closed if the gateway can't answer.
 */
export async function runHook(
  name: HookName,
  stdin: string,
  deps: HookDeps = {},
): Promise<HookResult> {
  const agent = agents[name];
  const env = deps.env ?? process.env;
  const payload = parseJson(stdin);
  const parsed = agent.parse(payload);
  if (!parsed.ok) {
    return agent.unreadable(
      `Leash could not read the ${agent.label} hook payload, so it blocked this call. Check the Leash hook install.`,
    );
  }
  let verdict: Verdict = parsed.call
    ? await decideCall(parsed.call, agent, deps)
    : { outcome: "pass", findings: [] };
  if (!agent.canAsk(parsed.event)) verdict = withoutAsk(verdict, agent.label);
  if (parsed.call) record(env, name, payload, verdict);
  return agent.output(verdict, parsed.event);
}
