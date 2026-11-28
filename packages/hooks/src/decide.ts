import {
  type ActionInput,
  type AgentRef,
  classify as coreClassify,
  type Decision,
  type Finding,
} from "@leash/core";
import { type GatewayClient, GatewayError } from "./gateway-client";

/**
 * What a hook should do with one tool call.
 * - `pass`: no findings. Ordinary work; the hook stays silent and the tool's own rules apply.
 * - `allow` / `deny` / `ask`: a risky call, decided by the gateway, or by the fail-closed rule.
 */
export type Verdict =
  | { outcome: "pass"; findings: [] }
  | {
      outcome: "allow" | "deny" | "ask";
      findings: Finding[];
      /** Plain text for the agent (deny) or the human (ask). */
      reason: string;
      source: "gateway" | "fail-closed";
      decision?: Decision;
      error?: string;
    };

export type Classifier = (action: ActionInput) => Finding[];

export interface EvaluateOptions {
  client: GatewayClient;
  /** Resolved lazily: git lookups only happen for risky calls. */
  agent: () => AgentRef;
  /** How long to hold the decide call open: approval timeout + 5 s. */
  timeoutMs: number;
  /** Defaults to @leash/core's classify() with its default context. */
  classify?: Classifier;
}

export const findingLine = (f: Finding): string =>
  `${f.capability} (${f.severity}): ${f.summary} [${f.rule}]`;

const capabilityList = (findings: Finding[]): string =>
  [...new Set(findings.map((f) => f.capability))].join(", ");

/** The fail-closed rule from docs/ARCHITECTURE.md: critical → deny, high only → ask. */
export function failClosed(findings: Finding[], error: unknown, gatewayUrl: string): Verdict {
  const cause = (error as Error)?.message ?? String(error);
  // A revoked or unknown token isn't an outage; say which, so the user fixes the right thing.
  const refused = error instanceof GatewayError && (error.status === 401 || error.status === 403);
  const what = refused
    ? `had its agent token refused by its gateway at ${gatewayUrl} (${cause})`
    : `could not reach its gateway at ${gatewayUrl} (${cause})`;
  const critical = findings.filter((f) => f.severity === "critical");
  const why = findings.map((f) => `- ${findingLine(f)}`).join("\n");
  if (critical.length > 0) {
    return {
      outcome: "deny",
      findings,
      source: "fail-closed",
      error: cause,
      reason: [
        `Leash blocked this: it ${what}, and the action needs ${capabilityList(critical)}, which is critical. Leash fails closed.`,
        why,
        `Do not retry it another way. Tell the user ${refused ? "Leash's agent token was refused (leash doctor shows why)" : "the Leash gateway is down"} and what you were trying to do.`,
      ].join("\n"),
    };
  }
  return {
    outcome: "ask",
    findings,
    source: "fail-closed",
    error: cause,
    reason: [
      `Leash ${what}. This needs ${capabilityList(findings)}:`,
      why,
      "Approve only if you expected it.",
    ].join("\n"),
  };
}

/** Turns the gateway's Decision into a Verdict, wording the reason for whoever reads it. */
export function fromDecision(decision: Decision, localFindings: Finding[]): Verdict {
  const findings = decision.findings.length > 0 ? decision.findings : localFindings;
  const why = findings.map((f) => `- ${findingLine(f)}`).join("\n");
  const base = { findings, source: "gateway" as const, decision };
  switch (decision.outcome) {
    case "allow":
      return {
        ...base,
        outcome: "allow",
        reason: `Leash allowed this: ${decision.reason}${decision.grantId ? ` (grant ${decision.grantId})` : ""}`,
      };
    case "deny":
      return {
        ...base,
        outcome: "deny",
        reason: [
          `Leash blocked this: ${decision.reason}`,
          why,
          decision.killSwitch
            ? "The Leash kill switch is on: every risky action by every agent is refused. Stop and tell the user."
            : "Do not try to work around it. Tell the user what you need; a human can grant it for a limited time in the Leash console.",
        ].join("\n"),
      };
    case "ask": {
      // `wait` was set, so an `ask` means no human answered. Critical findings stay blocked.
      const critical = findings.some((f) => f.severity === "critical");
      const pending = decision.approvalId
        ? ` Approval ${decision.approvalId} is still pending in the Leash console.`
        : "";
      return {
        ...base,
        outcome: critical ? "deny" : "ask",
        reason: [`Leash: ${decision.reason}.${pending}`, why].join("\n"),
      };
    }
  }
}

/**
 * The one decision path every hook uses: classify locally, return `pass` with no network call for
 * ordinary work, otherwise ask the gateway (holding until a human answers) and fail closed if it
 * can't be reached.
 */
export async function evaluate(action: ActionInput, options: EvaluateOptions): Promise<Verdict> {
  const classify: Classifier = options.classify ?? ((a) => coreClassify(a));
  let findings: Finding[];
  try {
    findings = classify(action);
  } catch (error) {
    // We can't tell how risky this is. Let the tool's own prompt (a human) decide.
    return {
      outcome: "ask",
      findings: [],
      source: "fail-closed",
      error: String(error),
      reason: `Leash could not classify this ${action.toolName} call (${(error as Error)?.message ?? error}). Approve only if you expected it.`,
    };
  }
  if (findings.length === 0) return { outcome: "pass", findings: [] };

  let agent: AgentRef;
  try {
    agent = options.agent();
  } catch {
    agent = { id: "unknown-agent", tool: "other" };
  }
  try {
    const decision = await options.client.decide(
      { agent, action, findings, wait: true },
      options.timeoutMs,
    );
    return fromDecision(decision, findings);
  } catch (error) {
    return failClosed(findings, error, options.client.url);
  }
}
