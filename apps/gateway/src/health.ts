import { type CapabilityId, type Decision, flagFor } from "@leash/core";

export interface HealthChange {
  /** Flagsmith feature, e.g. "cap_network_egress". */
  feature: string;
  status: "healthy" | "unhealthy";
  reason: string;
  agentId?: string;
}

export interface HealthOptions {
  report: (change: HealthChange) => void;
  now: () => number;
  /** Critical attempts by one agent within `windowMs` that mark the feature unhealthy. */
  threshold?: number;
  windowMs?: number;
  /** A feature with no new incident for this long reports healthy again. */
  quietMs?: number;
}

const MINUTE = 60_000;

const commandOf = (decision: Decision) =>
  decision.action.command ??
  decision.action.url ??
  decision.action.path ??
  decision.action.toolName;

const clip = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * Leash's guardrails, mirrored into Flagsmith Feature Health: a capability goes unhealthy when an
 * agent keeps attempting critical actions or a command has the prompt-injection shape (read
 * secrets and send data out together), and healthy again when the kill switch goes off or after
 * a quiet spell.
 */
export class HealthMonitor {
  private readonly threshold: number;
  private readonly windowMs: number;
  private readonly quietMs: number;
  private readonly attempts = new Map<string, { at: number; capabilities: CapabilityId[] }[]>();
  private readonly unhealthy = new Map<string, { lastIncidentAt: number }>();

  constructor(private readonly options: HealthOptions) {
    this.threshold = options.threshold ?? 3;
    this.windowMs = options.windowMs ?? 5 * MINUTE;
    this.quietMs = options.quietMs ?? 15 * MINUTE;
  }

  /** Features currently unhealthy (as Leash reported them). */
  get unhealthyFeatures() {
    return [...this.unhealthy.keys()];
  }

  /** Restores state after a restart, from what Flagsmith already shows. */
  seed(features: { feature: string; lastIncidentAt: number }[]) {
    for (const { feature, lastIncidentAt } of features)
      this.unhealthy.set(feature, { lastIncidentAt });
  }

  onDecision(decision: Decision) {
    const now = this.options.now();
    const agentId = decision.agent.id;
    const command = clip(commandOf(decision));
    const caps = new Set(decision.findings.map((f) => f.capability));

    if (caps.has("secrets_read") && caps.has("network_egress")) {
      const rules = decision.findings
        .filter((f) => f.capability === "secrets_read" || f.capability === "network_egress")
        .map((f) => f.rule);
      const reason = `Prompt-injection shape: ${agentId} tried to read secrets and send data out in one command: \`${command}\` (rules ${[...new Set(rules)].join(", ")}).`;
      for (const cap of ["network_egress", "secrets_read"] as const) {
        this.incident(flagFor(cap), reason, agentId, now);
      }
    }

    const critical = decision.findings.filter((f) => f.severity === "critical");
    if (critical.length === 0) return;
    const recent = (this.attempts.get(agentId) ?? []).filter((a) => now - a.at < this.windowMs);
    recent.push({ at: now, capabilities: [...new Set(critical.map((f) => f.capability))] });
    this.attempts.set(agentId, recent);
    if (recent.length < this.threshold) return;
    const rules = [...new Set(critical.map((f) => f.rule))].join(", ");
    const reason = `${agentId} made ${recent.length} critical attempts in ${Math.round(this.windowMs / MINUTE)} minutes; the latest was \`${command}\` (rule ${rules}).`;
    for (const cap of new Set(recent.flatMap((a) => a.capabilities))) {
      this.incident(flagFor(cap), reason, agentId, now);
    }
  }

  /** The kill switch going off means a human has looked: everything reports healthy again. */
  onKillOff(by?: string) {
    for (const feature of this.unhealthy.keys()) {
      this.recover(feature, `The kill switch was turned off${by ? ` by ${by}` : ""}.`);
    }
    this.attempts.clear();
  }

  /** Called by the scheduler: quiet features recover. */
  tick() {
    const now = this.options.now();
    for (const [feature, state] of this.unhealthy) {
      if (now - state.lastIncidentAt >= this.quietMs) {
        this.recover(
          feature,
          `No incidents for ${Math.round(this.quietMs / MINUTE)} minutes since the last one.`,
        );
      }
    }
  }

  private incident(feature: string, reason: string, agentId: string, now: number) {
    const state = this.unhealthy.get(feature);
    if (state) {
      state.lastIncidentAt = now;
      return;
    }
    this.unhealthy.set(feature, { lastIncidentAt: now });
    this.options.report({ feature, status: "unhealthy", reason, agentId });
  }

  private recover(feature: string, reason: string) {
    this.unhealthy.delete(feature);
    this.options.report({ feature, status: "healthy", reason });
  }
}
