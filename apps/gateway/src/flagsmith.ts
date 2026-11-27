import { KILL_SWITCH_FLAG, type KillSwitch } from "@leash/core";
import type { FlagsmithAdmin } from "@leash/flagsmith";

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
}

const toKill = (state: { enabled: boolean; value: string | null; updatedAt: string | null }) => ({
  on: state.enabled,
  ...(state.updatedAt && { changedAt: state.updatedAt }),
  ...(state.value?.trim() && { reason: state.value }),
});

/** The kill switch's remote value carries the reason, so Flagsmith's own record shows why. */
export function adminControl(admin: FlagsmithAdmin): FlagsmithControl {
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
  };
}
