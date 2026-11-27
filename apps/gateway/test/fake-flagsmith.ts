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
  type FlagsProvider,
  FlagsUnavailableError,
  toAgentFlags,
} from "@leash/flagsmith";
import type { FlagsmithControl } from "../src/flagsmith";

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

  async getAgentFlags(agent: AgentIdentity): Promise<AgentFlags> {
    this.evaluations.push(agent);
    if (this.down) throw new FlagsUnavailableError("Flagsmith is down (fake)");
    return toAgentFlags((name) => {
      if (name === KILL_SWITCH_FLAG)
        return { enabled: this.kill.on, value: this.kill.reason ?? "" };
      const base = this.defaults_.get(name);
      if (!base) return undefined;
      const on =
        this.overrides.get(agent.id)?.has(name) ||
        this.segment.get(agent.id)?.has(name) ||
        base.enabled;
      return { enabled: Boolean(on), value: base.value };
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

  urls = {
    features: () => "http://flagsmith.test/project/1/environment/env/features",
    feature: (id: number) =>
      `http://flagsmith.test/project/1/environment/env/features?feature=${id}`,
  };
}
