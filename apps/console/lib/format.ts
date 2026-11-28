import {
  type ActionInput,
  type CapabilityId,
  capabilities,
  type Decision,
  type Finding,
  type Grant,
  KILL_SWITCH_FLAG,
} from "@leash/core";

/** "claude-code@aryans-mac" → { name: "claude-code", host: "@aryans-mac" } */
export function agentName(id: string) {
  const at = id.indexOf("@");
  return at > 0 ? { name: id.slice(0, at), host: id.slice(at) } : { name: id, host: "" };
}

export const uniqueCapabilities = (findings: readonly Finding[]): CapabilityId[] => [
  ...new Set(findings.map((f) => f.capability)),
];

const joinWords = (words: string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** "Read secrets and send data out" */
export function capabilityLabels(findings: readonly Finding[]) {
  const labels = uniqueCapabilities(findings).map((c, i) => {
    const label = capabilities[c]?.label ?? c;
    return i === 0 ? label : label.charAt(0).toLowerCase() + label.slice(1);
  });
  return joinWords(labels);
}

/** The same, mid-sentence: "wants to read secrets and send data out" (names keep their capitals). */
export const capabilityPhrase = (findings: readonly Finding[]) => {
  const text = capabilityLabels(findings);
  return text.charAt(0).toLowerCase() + text.slice(1);
};

/** Longest grant a human may give for this set of findings. */
export function maxGrantMinutes(findings: readonly Finding[]) {
  const caps = uniqueCapabilities(findings).map((c) => capabilities[c]?.maxGrantMinutes ?? 15);
  return caps.length ? Math.min(...caps) : 15;
}

/** 5 / 15 / 60 minutes, capped by maxGrantMinutes (the cap itself is offered when it falls between). */
export function grantOptions(findings: readonly Finding[]) {
  const cap = maxGrantMinutes(findings);
  const options = [5, 15, 60].filter((m) => m <= cap);
  if (!options.includes(cap) && cap < 60) options.push(cap);
  return options.sort((a, b) => a - b);
}

export interface ActionView {
  /** Short verb tag for non-shell actions ("Read", "Write", "MCP", "POST"). */
  verb?: string;
  text: string;
}

export function describeAction(action: ActionInput): ActionView {
  switch (action.kind) {
    case "shell":
      return { text: action.command ?? action.toolName };
    case "file_read":
      return { verb: "Read", text: action.path ?? action.toolName };
    case "file_write":
      return {
        verb: action.toolName === "Edit" ? "Edit" : "Write",
        text: action.path ?? action.toolName,
      };
    case "http":
      return { verb: action.method?.toUpperCase() ?? "HTTP", text: action.url ?? action.toolName };
    case "mcp":
      return {
        verb: "MCP",
        text: `${action.toolName}${action.input ? ` ${JSON.stringify(action.input)}` : ""}`,
      };
  }
}

export const evidenceOf = (findings: readonly Finding[]) => findings.map((f) => f.evidence);

export function grantState(grant: Grant, now = Date.now()): "active" | "revoked" | "expired" {
  if (grant.revokedAt) return "revoked";
  return Date.parse(grant.expiresAt) > now ? "active" : "expired";
}

/** "42s left", "8m left", "1h 5m left" for a positive duration in ms. */
export function timeLeft(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s}s left`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m}m left`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m / 60}h left`;
}

/** Links into the self-hosted Flagsmith dashboard, derived from the gateway's `flagsmithUrl`. */
export function flagsmithLinks(base: string | null) {
  if (!base) return null;
  const project = base.match(/^(.*\/project\/[^/?#]+)/)?.[1];
  const sep = base.includes("?") ? "&" : "?";
  return {
    features: base,
    feature: (flag: string) => `${base}${sep}search=${encodeURIComponent(flag)}`,
    audit: project ? `${project}/audit-log` : base,
  };
}

/**
 * Flagsmith's evaluation reason in plain words, e.g. "TARGETING_MATCH; segment=trusted-agents"
 * becomes "segment trusted-agents matched". Unknown reasons are shown as they come.
 */
export function flagsmithReasonText(
  d: Pick<Decision, "flagsmithReason" | "grantId" | "killSwitch" | "outcome" | "experiment">,
): string | null {
  const raw = d.flagsmithReason?.trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper.includes("IDENTITY_OVERRIDE") || upper.includes("IDENTITY OVERRIDE")) {
    return d.grantId ? "identity override (grant)" : "identity override";
  }
  const segment = raw.match(/segment\s*[=:]\s*([^;,]+)/i)?.[1]?.trim();
  if (segment || upper.includes("TARGETING_MATCH")) {
    return segment ? `segment ${segment} matched` : "segment matched";
  }
  if (upper.includes("SPLIT") || d.experiment) {
    return d.experiment ? "experiment split" : "percentage split";
  }
  if (upper.includes("DEFAULT")) {
    if (d.killSwitch) return "kill switch on";
    return d.outcome === "allow" ? "on by default" : "default off";
  }
  return raw;
}

const flagWord = (enabled: boolean | undefined) =>
  enabled === undefined ? "changed" : enabled ? "turned on" : "turned off";

/** "Kill switch turned ON in Flagsmith by aryan@acme.dev" */
export function flagsmithChangeText(change: {
  feature: string;
  enabled?: boolean;
  identity?: string;
  changedBy?: string;
}) {
  const by = change.changedBy ? ` by ${change.changedBy}` : "";
  if (change.feature === KILL_SWITCH_FLAG) {
    const state = change.enabled === undefined ? "changed" : change.enabled ? "ON" : "off";
    return `Kill switch turned ${state} in Flagsmith${by}`;
  }
  const scope = change.identity
    ? ` for ${change.identity}`
    : change.enabled === undefined
      ? ""
      : " for every agent";
  return `${change.feature} ${flagWord(change.enabled)}${scope} in Flagsmith${by}`;
}

/** "Leash marked cap_prod_db_write unhealthy in Flagsmith: 3 critical attempts by codex@ci in 5 min" */
export function healthText(health: {
  feature: string;
  status: "healthy" | "unhealthy";
  reason: string;
}) {
  const reason = health.reason.trim().replace(/\.$/, "");
  return `Leash marked ${health.feature} ${health.status} in Flagsmith${reason ? `: ${reason}` : ""}`;
}

/** Two-word names for tight places (sidebar rows, inspector). */
export const shortCapability: Record<CapabilityId, string> = {
  prod_db_read: "prod read",
  prod_db_write: "prod write",
  infra_destroy: "infra destroy",
  prod_deploy: "prod deploy",
  git_push_protected: "protected push",
  git_rewrite: "history rewrite",
  bulk_delete: "bulk delete",
  secrets_read: "secrets",
  network_egress: "send data out",
  package_publish: "publish",
  leash_tamper: "own controls",
};

/** "claude-code@aryans-mac#ses_1" → the agent id. */
export const agentOfSession = (key: string) => key.split("#")[0] ?? key;

/** A power's Flagsmith reason (AgentDetail.powers[].reason) in plain words. */
export function powerReasonText(raw: string | undefined, state: string): string | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper.includes("LEASH_KILL_SWITCH") || state === "stopped") return "agent stopped";
  if (upper.includes("IDENTITY_OVERRIDE"))
    return state === "granted" ? "identity override (grant)" : "identity override";
  const segment = raw.match(/segment\s*[=:]\s*([^;,]+)/i)?.[1]?.trim();
  if (segment || upper.includes("TARGETING_MATCH"))
    return segment ? `segment ${segment} matched` : "segment matched";
  if (upper.includes("SPLIT")) return "experiment split";
  if (upper.includes("DEFAULT")) return state === "allowed" ? "on by default" : "default off";
  return raw.toLowerCase();
}
