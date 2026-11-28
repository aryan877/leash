import {
  type CapabilityId,
  capabilityIds,
  flagFor,
  KILL_SWITCH_FLAG,
  type KillSwitch,
} from "@leash/core";
import {
  type AgentFlags,
  type AgentIdentity,
  capabilityValue,
  type ExperimentArm,
  type ExperimentProvider,
  type FlagsProvider,
  FlagsUnavailableError,
  toAgentFlags,
} from "@leash/flagsmith";
import type { AutonomyState, FlagsmithControl } from "../src/flagsmith";

/**
 * In-memory Flagsmith: environment defaults, a trust segment, identity overrides and the kill
 * switch, evaluated the way Flagsmith does (override > segment > default). No network.
 */
export class FakeFlagsmith implements FlagsProvider, FlagsmithControl {
  readonly defaults_ = new Map<string, { enabled: boolean; value: string }>();
  readonly overrides = new Map<string, Set<string>>();
  /** Flags a segment turns on, by agent id. */
  readonly segment = new Map<string, Set<string>>();
  kill: KillSwitch = { on: false };
  down = false;
  failWrites = false;
  readonly evaluations: AgentIdentity[] = [];

  constructor() {
    for (const id of capabilityIds) {
      this.defaults_.set(flagFor(id), { enabled: false, value: capabilityValue(id) });
    }
  }

  setMode(id: CapabilityId, mode: "ask" | "deny", maxGrantMinutes?: number) {
    const current = JSON.parse(this.defaults_.get(flagFor(id))?.value ?? "{}");
    this.defaults_.set(flagFor(id), {
      enabled: false,
      value: JSON.stringify({ ...current, mode, ...(maxGrantMinutes && { maxGrantMinutes }) }),
    });
  }

  enableByDefault(id: CapabilityId) {
    const current = this.defaults_.get(flagFor(id));
    this.defaults_.set(flagFor(id), { enabled: true, value: current?.value ?? "" });
  }

  hasOverride(agentId: string, id: CapabilityId) {
    return this.overrides.get(agentId)?.has(flagFor(id)) ?? false;
  }

  /** Per-agent stops: identity overrides of the kill switch, with their value (the reason). */
  readonly stopped = new Map<string, string>();
  readonly traits = new Map<string, Record<string, string | number | boolean>>();

  async getAgentFlags(agent: AgentIdentity): Promise<AgentFlags> {
    this.evaluations.push(agent);
    if (this.down) throw new FlagsUnavailableError("Flagsmith is down (fake)");
    this.traits.set(agent.id, {
      ...this.traits.get(agent.id),
      tool: agent.tool,
      ...(agent.repo && { repo: agent.repo }),
    });
    return toAgentFlags((name) => {
      if (name === KILL_SWITCH_FLAG && this.stopped.has(agent.id)) {
        return {
          enabled: true,
          value: this.stopped.get(agent.id),
          reason: "TARGETING_MATCH; segment=identity_overrides",
        };
      }
      if (name === KILL_SWITCH_FLAG)
        return { enabled: this.kill.on, value: this.kill.reason ?? "", reason: "STATIC" };
      const base = this.defaults_.get(name);
      if (!base) return undefined;
      // Same reasons real Flagsmith (v2.294) gives: override > segment > environment default.
      if (this.overrides.get(agent.id)?.has(name)) {
        return {
          enabled: true,
          value: base.value,
          reason: "TARGETING_MATCH; segment=identity_overrides",
        };
      }
      if (this.segment.get(agent.id)?.has(name)) {
        return {
          enabled: true,
          value: base.value,
          reason: "TARGETING_MATCH; segment=trusted-agents",
        };
      }
      return { enabled: base.enabled, value: base.value, reason: "STATIC" };
    });
  }

  async ping() {
    return !this.down;
  }

  async grant(agentId: string, flag: string) {
    if (this.down || this.failWrites) throw new Error("Flagsmith write failed (fake)");
    const set = this.overrides.get(agentId) ?? new Set();
    set.add(flag);
    this.overrides.set(agentId, set);
  }

  async ungrant(agentId: string, flag: string) {
    if (this.down || this.failWrites) throw new Error("Flagsmith write failed (fake)");
    return this.overrides.get(agentId)?.delete(flag) ?? false;
  }

  async getKill() {
    if (this.down) throw new Error("Flagsmith is down (fake)");
    return this.kill;
  }

  async setKill(on: boolean, reason?: string) {
    if (this.down) throw new Error("Flagsmith is down (fake)");
    this.kill = { on, changedAt: new Date().toISOString(), ...(reason && { reason }) };
    return this.kill;
  }

  async defaults() {
    if (this.down) throw new Error("Flagsmith is down (fake)");
    return new Map(
      [...this.defaults_].map(([name, state], index) => [
        name,
        { featureId: index + 1, enabled: state.enabled, value: state.value },
      ]),
    );
  }

  readonly healthReports: { feature: string; status: string; reason: string }[] = [];
  autonomyState: AutonomyState | null = null;
  readonly shipped: number[] = [];

  async setCapability(flag: string, change: { enabled: boolean; value: string }) {
    if (this.down || this.failWrites) throw new Error("Flagsmith write failed (fake)");
    this.defaults_.set(flag, { enabled: change.enabled, value: change.value });
  }

  async identity(agentId: string) {
    const traits = this.traits.get(agentId);
    return traits
      ? { traits, url: `http://flagsmith.test/project/1/environment/env/users/${agentId}/1` }
      : null;
  }

  async stopAgent(agentId: string, on: boolean, reason?: string) {
    if (this.down || this.failWrites) throw new Error("Flagsmith write failed (fake)");
    if (on) this.stopped.set(agentId, reason ?? "Stopped in Leash");
    else this.stopped.delete(agentId);
  }

  async reportHealth(input: { feature: string; status: "healthy" | "unhealthy"; reason: string }) {
    this.healthReports.push(input);
  }

  async unhealthyFeatures() {
    return [];
  }

  async autonomy() {
    return this.autonomyState;
  }

  async refreshAutonomy() {
    return true;
  }

  async shipAutonomy(experimentId: number) {
    this.shipped.push(experimentId);
    if (this.autonomyState) this.autonomyState = { ...this.autonomyState, status: "completed" };
  }

  urls = {
    features: () => "http://flagsmith.test/project/1/environment/env/features",
    feature: (id: number) =>
      `http://flagsmith.test/project/1/environment/env/features?feature=${id}`,
  };
}

/** Flagsmith Experimentation double: a fixed arm per session identity, events recorded. */
export class FakeExperiments implements ExperimentProvider {
  readonly arms = new Map<string, "ask" | "auto">();
  defaultArm: "ask" | "auto" | null = "ask";
  failing = false;
  readonly exposures: string[] = [];
  readonly events: { event: string; identity: string }[] = [];
  flushes = 0;

  /** Traits each session identity was evaluated with. */
  readonly traits = new Map<string, Record<string, string | number> | undefined>();

  async getExperimentArm(
    _flag: string,
    identity: string,
    traits?: Record<string, string | number>,
  ): Promise<ExperimentArm | null> {
    if (this.failing) throw new FlagsUnavailableError("Flagsmith is down (fake)");
    this.traits.set(identity, traits);
    const value = this.arms.get(identity) ?? this.defaultArm;
    if (!value) return null;
    this.exposures.push(identity);
    return {
      value,
      variantKey: value === "ask" ? "control" : "auto",
      experimentId: 6,
      experimentName: "Earned autonomy: prod_db_read",
      reason:
        value === "ask" ? "TARGETING_MATCH; segment=experiment-6-rollout" : "SPLIT; weight=50.0",
    };
  }

  trackEvent(event: string, identity: string) {
    this.events.push({ event, identity });
  }

  async flushEvents() {
    this.flushes++;
  }
}
