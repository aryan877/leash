import type { ActionInput, AgentRef, CapabilityId, Finding } from "@leash/core";

/** Reasons are read by the agent and by a human, so they are plain sentences. */

const subject: Record<ActionInput["kind"], string> = {
  shell: "This command",
  http: "This request",
  mcp: "This tool call",
  file_read: "Reading this file",
  file_write: "This edit",
};

export const listOf = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const isAre = (items: unknown[]) => (items.length === 1 ? "is" : "are");

const sentence = (text: string) => {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

/**
 * "This command drops and rebuilds the production schema." Finding summaries are written as a
 * consequence starting with a verb ("Drops …"); anything else is quoted as its own sentence.
 */
export function consequence(action: ActionInput, findings: Finding[]): string {
  const summaries = [...new Set(findings.map((f) => f.summary.trim()).filter(Boolean))];
  return summaries
    .map((summary, index) => {
      const verbFirst = /^[A-Z][a-z]+s\b/.test(summary);
      if (!verbFirst) return sentence(summary);
      const lowered = summary.charAt(0).toLowerCase() + summary.slice(1);
      return sentence(index === 0 ? `${subject[action.kind]} ${lowered}` : `It also ${lowered}`);
    })
    .join(" ");
}

const capsOf = (findings: Finding[]) => [...new Set(findings.map((f) => f.capability))];
const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ");

/**
 * Flagsmith's evaluation reason in words: "TARGETING_MATCH; segment=trusted-agents" →
 * "segment trusted-agents matched". Identity overrides are how Leash grants show up.
 */
export function explainEvaluation(raw: string, grant: boolean): string {
  if (/^IDENTITY_OVERRIDE/i.test(raw) || /segment=identity_overrides?$/i.test(raw)) {
    return grant ? "identity override (Leash grant)" : "identity override";
  }
  const segment = raw.match(/^TARGETING_MATCH; segment=(.+)$/);
  if (segment) return `segment ${segment[1]} matched`;
  const split = raw.match(/^SPLIT; weight=(.+)$/);
  if (split) return `percentage split (${split[1]}%)`;
  if (raw === "STATIC" || raw === "DEFAULT") return "environment default";
  return raw.toLowerCase();
}

export const reasons = {
  ordinary: () => "Allowed: nothing risky here.",

  autonomyAuto: (agent: AgentRef, action: ActionInput, findings: Finding[]) =>
    join(
      `Allowed: earned-autonomy experiment, auto arm. ${listOf(capsOf(findings))} is off for ${agent.id}, but this session may read production without asking.`,
      consequence(action, findings),
    ),

  enabled: (agent: AgentRef, caps: CapabilityId[], grantExpiresAt?: string) =>
    grantExpiresAt
      ? `Allowed: ${listOf(caps)} ${isAre(caps)} on for ${agent.id} under a grant until ${clock(grantExpiresAt)}.`
      : `Allowed: ${listOf(caps)} ${isAre(caps)} on for ${agent.id} in Flagsmith.`,

  killSwitch: (action: ActionInput, findings: Finding[], why?: string) =>
    join(
      `Blocked: the Leash kill switch is on${why ? ` (${why})` : ""}, so every agent's risky actions are refused.`,
      consequence(action, findings),
      "A human can turn leash_kill_switch off in Flagsmith or the Leash console once it's safe.",
    ),

  agentStopped: (agent: AgentRef, action: ActionInput, findings: Finding[], why?: string) =>
    join(
      `Blocked: ${agent.id} has been stopped in Leash${why ? ` (${why})` : ""}, so its risky actions are refused.`,
      consequence(action, findings),
      "A human can release it in the Leash console.",
    ),

  denyMode: (agent: AgentRef, action: ActionInput, findings: Finding[], caps: CapabilityId[]) =>
    join(
      `Blocked: ${listOf(caps)} ${isAre(caps)} set to Block for ${agent.id}, so Leash refuses without asking.`,
      consequence(action, findings),
      `Only a human turning ${listOf(caps.map((c) => `cap_${c}`))} on in Flagsmith can allow it.`,
    ),

  waiting: (agent: AgentRef, action: ActionInput, findings: Finding[], approvalId: string) =>
    join(
      `Waiting: ${listOf(capsOf(findings))} ${isAre(capsOf(findings))} off for ${agent.id}.`,
      consequence(action, findings),
      `A human has been asked in the Leash console (approval ${approvalId}); retry once it's approved.`,
    ),

  approved: (agent: AgentRef, findings: Finding[], by: string, minutes: number) =>
    `Allowed: ${by} approved ${listOf(capsOf(findings))} for ${agent.id} for ${minutes} min.`,

  deniedByHuman: (agent: AgentRef, action: ActionInput, findings: Finding[], by: string) =>
    join(
      `Blocked: ${by} denied ${listOf(capsOf(findings))} for ${agent.id}.`,
      consequence(action, findings),
      "Find another way, or ask them directly.",
    ),

  timedOut: (agent: AgentRef, action: ActionInput, findings: Finding[], seconds: number) =>
    join(
      `Blocked: ${listOf(capsOf(findings))} ${isAre(capsOf(findings))} off for ${agent.id} and nobody answered within ${seconds} s.`,
      consequence(action, findings),
      "Ask in the Leash console, then retry.",
    ),

  stillOff: (agent: AgentRef, action: ActionInput, findings: Finding[]) =>
    join(
      `Blocked: ${listOf(capsOf(findings))} ${isAre(capsOf(findings))} still off in Flagsmith for ${agent.id} after the approval.`,
      consequence(action, findings),
      "Check the identity override in Flagsmith, then retry.",
    ),

  failClosedCritical: (action: ActionInput, findings: Finding[]) => {
    const critical = capsOf(findings.filter((f) => f.severity === "critical"));
    return join(
      `Blocked: Leash can't reach Flagsmith, so it fails closed on critical actions (${listOf(critical)}).`,
      consequence(action, findings),
      "Retry once Flagsmith is back.",
    );
  },

  failClosedHigh: (agent: AgentRef, action: ActionInput, findings: Finding[]) =>
    join(
      `Leash can't reach Flagsmith to check ${listOf(capsOf(findings))} for ${agent.id}, so your tool's own permission prompt decides.`,
      consequence(action, findings),
    ),
};

/** "14:05 UTC" */
function clock(iso: string) {
  return `${new Date(iso).toISOString().slice(11, 16)} UTC`;
}
