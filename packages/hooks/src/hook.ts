import { appendFileSync } from "node:fs";
import { join } from "node:path";
import type { ActivityItem } from "@leash/core";
import {
  activityOff,
  clipPrompt,
  forTimeline,
  kickFlush,
  type SpoolEntry,
  spool,
} from "./activity";
import {
  type AgentAdapter,
  agents,
  type HookName,
  type HookResult,
  type LifecycleKind,
} from "./agents";
import { type LeashConfig, leashHome, loadConfig } from "./config";
import { type Classifier, evaluate, type Verdict } from "./decide";
import { createGatewayClient, type FetchLike } from "./gateway-client";
import { cachedGit, type GitRunner, resolveAgent, runGit } from "./identity";
import { launcher } from "./install";
import type { NormalisedCall } from "./normalise";

/** Where activity goes: by default the spool plus a background flusher. */
export type ActivitySink = (entry: SpoolEntry, env: Record<string, string | undefined>) => void;

/** Appends to ~/.leash/spool and, if no flusher is running, starts `leash flush` detached. */
export const spoolActivity: ActivitySink = (entry, env) => {
  if (!spool(entry)) return;
  const { bunPath, cliPath } = launcher();
  kickFlush(cliPath === null ? [bunPath] : [bunPath, cliPath], env);
};

/** Injection points for tests; production uses the real environment. */
export interface HookDeps {
  env?: Record<string, string | undefined>;
  fetch?: FetchLike;
  classify?: Classifier;
  git?: GitRunner;
  host?: string;
  config?: (cwd: string) => LeashConfig;
  /** Background activity for the session timeline; `false` turns it off. */
  activity?: ActivitySink | false;
}

/** git, with answers cached per cwd for 30 s in ~/.leash/cache/git.json. */
const defaultGit = (): GitRunner => cachedGit(runGit, join(leashHome(), "cache", "git.json"));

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
        git: deps.git ?? defaultGit(),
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
  /** The agent event this hook was installed for (`--event`), when the payload may not say. */
  event?: string,
): Promise<HookResult> {
  const started = performance.now();
  const agent = agents[name];
  const env = deps.env ?? process.env;
  const payload = parseJson(stdin);
  const kind = lifecycleKind(agent, event ?? eventField(payload));
  if (kind) return lifecycle(name, kind, payload, deps, env);
  const parsed = agent.parse(payload);
  if (!parsed.ok) {
    return agent.unreadable(
      `Leash could not read the ${agent.label} hook payload, so it blocked this call. Check the Leash hook install.`,
    );
  }
  const call = parsed.call;
  const config = call ? configFor(call.cwd, deps, env) : undefined;
  let verdict: Verdict =
    call && config
      ? await decideCall(call, agent, { ...deps, config: () => config })
      : { outcome: "pass", findings: [] };
  const latencyMs = Math.round((performance.now() - started) * 100) / 100;
  if (!agent.canAsk(parsed.event)) verdict = withoutAsk(verdict, agent.label);
  if (call) record(env, name, payload, verdict);
  // Allowed locally: tell the timeline in the background. Risky calls are recorded by /v1/decide.
  if (call && config && verdict.outcome === "pass") {
    const item: ActivityItem = {
      kind: "action",
      at: new Date().toISOString(),
      action: forTimeline(call.action),
      latencyMs,
    };
    report(
      { hook: name, cwd: call.cwd, ...(call.sessionId && { sessionId: call.sessionId }), item },
      config,
      deps,
      env,
    );
  }
  return agent.output(verdict, parsed.event);
}

function configFor(cwd: string, deps: HookDeps, env: Record<string, string | undefined>) {
  return deps.config ? deps.config(cwd) : loadConfig({ cwd, env });
}

/** Never throws and never slows the call: spooling is one append; the flusher is detached. */
function report(
  entry: SpoolEntry,
  config: LeashConfig,
  deps: HookDeps,
  env: Record<string, string | undefined>,
) {
  if (deps.activity === false || activityOff(env) || !config.token) return;
  try {
    (deps.activity ?? spoolActivity)(entry, env);
  } catch {
    // The timeline is best effort; the agent's call is not.
  }
}

const eventField = (payload: unknown): string | undefined => {
  const value = (payload as { hook_event_name?: unknown } | null)?.hook_event_name;
  return typeof value === "string" ? value : undefined;
};

function lifecycleKind(agent: AgentAdapter, event: string | undefined): LifecycleKind | undefined {
  if (!event || !agent.lifecycle || !agent.quiet) return undefined;
  const found = Object.entries(agent.lifecycle).find(([, name]) => name === event);
  return found?.[0] as LifecycleKind | undefined;
}

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

/**
 * Session start/end and prompt-submit events: report them and answer with the agent's do-nothing
 * output. These never block, even on a payload Leash can't read, so a prompt is never lost to Leash.
 */
function lifecycle(
  name: HookName,
  kind: LifecycleKind,
  payload: unknown,
  deps: HookDeps,
  env: Record<string, string | undefined>,
): HookResult {
  const agent = agents[name];
  try {
    const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
    // Cursor's tool calls are keyed by conversation_id; everyone else's by their session id.
    const keys =
      name === "cursor" ? ["conversation_id", "session_id"] : ["session_id", "sessionId"];
    const sessionId = keys.map((k) => text(p[k])).find(Boolean);
    const roots = Array.isArray(p.workspace_roots) ? text(p.workspace_roots[0]) : undefined;
    const cwd = text(p.cwd) ?? roots ?? process.cwd();
    const prompt = text(p.prompt);
    if (kind !== "prompt" || prompt) {
      const item: ActivityItem = {
        kind,
        at: new Date().toISOString(),
        ...(kind === "prompt" && prompt ? { prompt: clipPrompt(prompt) } : {}),
      };
      report(
        { hook: name, cwd, ...(sessionId && { sessionId }), item },
        configFor(cwd, deps, env),
        deps,
        env,
      );
    }
  } catch {
    // Reporting is best effort.
  }
  return agent.quiet?.(kind) ?? { stdout: "", stderr: "", exitCode: 0 };
}
