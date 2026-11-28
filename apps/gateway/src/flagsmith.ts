import { KILL_SWITCH_FLAG, type KillSwitch } from "@leash/core";
import {
  AUTONOMY,
  type AutonomyMetric,
  type ExperimentResults,
  type ExperimentStatus,
  ensureAutonomyMetrics,
  experimentUrl,
  type FlagsmithAdmin,
  findAutonomyExperiment,
  getExperimentResults,
  listHealthEvents,
  refreshExperimentResults,
  reportFeatureHealth,
  shipAutonomy,
} from "@leash/flagsmith";

export interface AutonomyState {
  experimentId: number;
  status: ExperimentStatus;
  url: string;
  results: ExperimentResults | null;
  metricIds: Record<AutonomyMetric, number>;
}

/** The Flagsmith writes and admin reads the gateway needs. Evaluation goes through `FlagsProvider`. */
export interface FlagsmithControl {
  /** Turns `flag` on for one agent with an identity override. */
  grant(agentId: string, flag: string): Promise<void>;
  /** Removes that override. Resolves false if there was none. */
  ungrant(agentId: string, flag: string): Promise<boolean>;
  getKill(): Promise<KillSwitch>;
  setKill(on: boolean, reason?: string): Promise<KillSwitch>;
  /** Environment defaults by flag name. */
  defaults(): Promise<Map<string, { featureId: number; enabled: boolean; value: string | null }>>;
  urls: { features(): string; feature(featureId: number): string };
  /** The earned-autonomy experiment, or null if bootstrap hasn't created it. */
  autonomy?(): Promise<AutonomyState | null>;
  refreshAutonomy?(experimentId: number): Promise<boolean>;
  shipAutonomy?(experimentId: number): Promise<void>;
  /** Posts to Flagsmith Feature Health. */
  reportHealth?(input: {
    feature: string;
    status: "healthy" | "unhealthy";
    reason: string;
  }): Promise<void>;
  /** Features whose latest Flagsmith health event is UNHEALTHY. */
  unhealthyFeatures?(): Promise<{ feature: string; since: string }[]>;
  /** Sets a flag's environment default: enabled and remote value. */
  setCapability?(flag: string, change: { enabled: boolean; value: string }): Promise<void>;
  /** The agent's Flagsmith identity: traits and a dashboard deep link; null if never seen. */
  identity?(
    agentId: string,
  ): Promise<{ traits: Record<string, string | number | boolean>; url: string } | null>;
  /** Per-agent stop: an identity override turning the kill switch on for one agent (or removing it). */
  stopAgent?(agentId: string, on: boolean, reason?: string): Promise<void>;
}

const toKill = (state: { enabled: boolean; value: string | null; updatedAt: string | null }) => ({
  on: state.enabled,
  ...(state.updatedAt && { changedAt: state.updatedAt }),
  ...(state.value?.trim() && { reason: state.value }),
});

/** The kill switch's remote value carries the reason, so Flagsmith's own record shows why. */
export function adminControl(
  admin: FlagsmithAdmin,
  options: { healthWebhookUrl?: string; environmentName?: string } = {},
): FlagsmithControl {
  return {
    async grant(agentId, flag) {
      await admin.setIdentityOverride(agentId, flag, { enabled: true });
    },
    ungrant: (agentId, flag) => admin.deleteIdentityOverride(agentId, flag),
    getKill: async () => toKill(await admin.getFeatureState(KILL_SWITCH_FLAG)),
    setKill: async (on, reason) =>
      toKill(await admin.setFeatureState(KILL_SWITCH_FLAG, { enabled: on, value: reason ?? "" })),
    async defaults() {
      const features = await admin.listFeatures();
      return new Map(
        features.map((feature) => [
          feature.name,
          {
            featureId: feature.id,
            enabled: feature.environmentState?.enabled ?? false,
            value: feature.environmentState?.value ?? null,
          },
        ]),
      );
    },
    urls: admin.urls,
    async setCapability(flag, change) {
      await admin.setFeatureState(flag, change);
    },
    async identity(agentId) {
      const traits = await admin.listTraits(agentId);
      const identityId = await admin.findIdentity(agentId);
      if (traits === null || identityId === null) return null;
      return { traits, url: admin.urls.identity(agentId, identityId) };
    },
    async stopAgent(agentId, on, reason) {
      if (on) {
        await admin.setIdentityOverride(agentId, KILL_SWITCH_FLAG, {
          enabled: true,
          value: reason?.trim() || "Stopped in Leash",
        });
      } else {
        await admin.deleteIdentityOverride(agentId, KILL_SWITCH_FLAG);
      }
    },

    async autonomy() {
      const experiment = await findAutonomyExperiment(admin);
      if (!experiment) return null;
      const [results, metrics] = await Promise.all([
        getExperimentResults(admin, experiment.id).catch(() => null),
        ensureAutonomyMetrics(admin),
      ]);
      return {
        experimentId: experiment.id,
        status: experiment.status,
        url: experimentUrl(admin, experiment.id),
        results,
        metricIds: metrics.ids,
      };
    },
    refreshAutonomy: (experimentId) => refreshExperimentResults(admin, experimentId),
    async shipAutonomy(experimentId) {
      await shipAutonomy(admin, experimentId);
    },

    async reportHealth(input) {
      if (!options.healthWebhookUrl) return;
      await reportFeatureHealth(options.healthWebhookUrl, {
        feature: input.feature,
        environment: options.environmentName ?? "Agents",
        status: input.status,
        title: input.status === "unhealthy" ? "Leash guardrail tripped" : "Leash guardrail clear",
        text: input.reason,
        url: { title: "Flags in Flagsmith", url: admin.urls.features() },
      });
    },
    async unhealthyFeatures() {
      const [events, features] = await Promise.all([listHealthEvents(admin), admin.listFeatures()]);
      const names = new Map(features.map((f) => [f.id, f.name]));
      const latest = new Map<number, (typeof events)[number]>();
      for (const event of events) {
        const seen = latest.get(event.featureId);
        if (!seen || event.createdAt > seen.createdAt) latest.set(event.featureId, event);
      }
      return [...latest.values()]
        .filter((event) => event.type === "UNHEALTHY" && names.has(event.featureId))
        .map((event) => ({
          feature: names.get(event.featureId) as string,
          since: event.createdAt,
        }));
    },
  };
}

export { AUTONOMY };
