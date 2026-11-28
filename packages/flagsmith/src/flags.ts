import { Flagsmith } from "@flagsmith/nodejs";
import {
  type CapabilityId,
  capabilities,
  capabilityIds,
  flagFor,
  KILL_SWITCH_FLAG,
} from "@leash/core";
import { z } from "zod";

/** One capability as Flagsmith currently serves it to one agent. */
export interface CapabilityFlag {
  /** On by default, through a segment, or through an identity override (a grant). */
  enabled: boolean;
  /** What happens while it's off. */
  mode: "ask" | "deny";
  maxGrantMinutes: number;
  /** Flagsmith's evaluation reason, e.g. "TARGETING_MATCH; segment=trusted-agents" or "STATIC". */
  evaluation?: string;
}

export interface AgentFlags {
  killSwitch: boolean;
  /** The kill switch's remote value: why it was flipped, if anyone said. */
  killReason?: string;
  /** Flagsmith's evaluation reason for the kill switch. */
  killEvaluation?: string;
  caps: Record<CapabilityId, CapabilityFlag>;
}

/** The Flagsmith identity and traits for one agent. */
export interface AgentIdentity {
  id: string;
  tool: string;
  owner?: string;
  repo?: string;
  /**
   * Only sent when the gateway knows it. Traits persist on core identities, so leaving it out
   * keeps whatever a human set on the identity in the Flagsmith dashboard.
   */
  trust?: number;
}

export interface FlagsProvider {
  /** Throws `FlagsUnavailableError` when Flagsmith can't answer, so callers can fail closed. */
  getAgentFlags(agent: AgentIdentity): Promise<AgentFlags>;
  /** True if Flagsmith answered an evaluation just now. */
  ping(): Promise<boolean>;
}

export class FlagsUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "FlagsUnavailableError";
  }
}

/** The JSON remote value every `cap_<id>` flag carries, e.g. `{"mode":"ask","maxGrantMinutes":15}`. */
export const CapabilityValueSchema = z.object({
  mode: z.enum(["ask", "deny"]).optional(),
  maxGrantMinutes: z.number().int().positive().max(240).optional(),
});

export const capabilityValue = (id: CapabilityId) =>
  JSON.stringify({
    mode: capabilities[id].defaultMode,
    maxGrantMinutes: capabilities[id].maxGrantMinutes,
  });

/** Reads a remote value, falling back to the catalogue for anything missing or malformed. */
export function parseCapabilityValue(
  id: CapabilityId,
  raw: unknown,
): Omit<CapabilityFlag, "enabled"> {
  const fallback = {
    mode: capabilities[id].defaultMode,
    maxGrantMinutes: capabilities[id].maxGrantMinutes,
  };
  if (typeof raw !== "string" || raw.trim() === "") return fallback;
  try {
    const parsed = CapabilityValueSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return fallback;
    return {
      mode: parsed.data.mode ?? fallback.mode,
      maxGrantMinutes: parsed.data.maxGrantMinutes ?? fallback.maxGrantMinutes,
    };
  } catch {
    return fallback;
  }
}

/**
 * Builds `AgentFlags` from any flag reader. A missing `cap_` flag counts as off (the safe side);
 * a missing kill switch counts as off.
 */
export function toAgentFlags(
  read: (flag: string) => { enabled: boolean; value: unknown; reason?: string } | undefined,
): AgentFlags {
  const caps = {} as Record<CapabilityId, CapabilityFlag>;
  for (const id of capabilityIds) {
    const flag = read(flagFor(id));
    caps[id] = {
      enabled: flag?.enabled ?? false,
      ...parseCapabilityValue(id, flag?.value),
      ...(flag?.reason && { evaluation: flag.reason }),
    };
  }
  const kill = read(KILL_SWITCH_FLAG);
  const killReason = typeof kill?.value === "string" && kill.value.trim() ? kill.value : undefined;
  return {
    killSwitch: kill?.enabled ?? false,
    ...(killReason && { killReason }),
    ...(kill?.reason && { killEvaluation: kill.reason }),
    caps,
  };
}

/** The arm one identity is in for a running Flagsmith experiment. */
export interface ExperimentArm {
  /** The flag value served, e.g. "ask" (control) or "auto". */
  value: string;
  /** Flagsmith's variant key; the control arm is always "control". */
  variantKey: string;
  experimentId: number;
  experimentName: string;
  /** Flagsmith's evaluation reason, e.g. "SPLIT; weight=50". */
  reason?: string;
}

/** Flagsmith Experimentation through the SDK: exposures and conversion events. */
export interface ExperimentProvider {
  /**
   * Evaluates `flag` for `identity` and records an exposure. Resolves null when the identity is not
   * enrolled in a running experiment on that flag. Throws `FlagsUnavailableError`.
   */
  getExperimentArm(
    flag: string,
    identity: string,
    traits?: Record<string, string | number>,
  ): Promise<ExperimentArm | null>;
  /** Buffers a conversion event for `identity`; sent on the next flush. */
  trackEvent(event: string, identity: string): void;
  flushEvents(): Promise<void>;
}

export interface LeashFlagsConfig {
  /** Flagsmith base URL, e.g. http://localhost:8010. */
  apiUrl: string;
  /** Server-side (`ser.`) or client-side environment key. */
  environmentKey: string;
  /** Per request. Kept short so the gateway can fail closed quickly. */
  requestTimeoutSeconds?: number;
  /** Batches SDK events (exposures, conversions) to Flagsmith's own events API. Default 2 s. */
  eventsFlushIntervalMs?: number;
}

/**
 * Remote evaluation through the Flagsmith server SDK: every call asks Flagsmith, so a new
 * identity override or a flipped kill switch applies on the very next decision.
 */
const unavailable = (identity: string, error: unknown) => {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return new FlagsUnavailableError(
    `Flagsmith did not answer for ${identity}: ${cause instanceof Error ? cause.message : String(cause)}`,
    { cause: error },
  );
};

export class LeashFlags implements FlagsProvider, ExperimentProvider {
  private readonly client: Flagsmith;

  constructor(config: LeashFlagsConfig) {
    const base = config.apiUrl.replace(/\/+$/, "");
    this.client = new Flagsmith({
      environmentKey: config.environmentKey,
      apiUrl: `${base}/api/v1/`,
      requestTimeoutSeconds: config.requestTimeoutSeconds ?? 1.5,
      // One immediate retry covers a cold Flagsmith worker; a real outage still fails closed fast.
      retries: 1,
      requestRetryDelayMilliseconds: 0,
      enableLocalEvaluation: false,
      // Self-hosted Flagsmith ingests SDK events itself (stored by its Postgres warehouse).
      enableEvents: true,
      eventProcessorConfig: {
        eventsApiUrl: `${base}/api/`,
        flushInterval: config.eventsFlushIntervalMs ?? 2000,
      },
    });
  }

  async getAgentFlags(agent: AgentIdentity): Promise<AgentFlags> {
    const traits: Record<string, string | number> = { tool: agent.tool };
    if (agent.owner) traits.owner = agent.owner;
    if (agent.repo) traits.repo = agent.repo;
    if (agent.trust !== undefined) traits.trust = agent.trust;
    let flags: Awaited<ReturnType<Flagsmith["getIdentityFlags"]>>;
    try {
      flags = await this.client.getIdentityFlags(agent.id, traits);
    } catch (error) {
      throw unavailable(agent.id, error);
    }
    return toAgentFlags((name) => {
      const flag = flags.flags[name];
      return flag ? { enabled: flag.enabled, value: flag.value, reason: flag.reason } : undefined;
    });
  }

  async getExperimentArm(
    flag: string,
    identity: string,
    traits?: Record<string, string | number>,
  ): Promise<ExperimentArm | null> {
    let result: Awaited<ReturnType<Flagsmith["getExperimentFlag"]>>;
    try {
      result = await this.client.getExperimentFlag(flag, identity, traits);
    } catch (error) {
      throw unavailable(identity, error);
    }
    if (!("experiment" in result) || !result.experiment?.inExperiment || !result.enabled) {
      return null;
    }
    return {
      value: String(result.value ?? ""),
      variantKey: result.variant ?? "control",
      experimentId: result.experiment.id,
      experimentName: result.experiment.name,
      ...(result.reason && { reason: result.reason }),
    };
  }

  trackEvent(event: string, identity: string) {
    this.client.trackEvent(event, { identifier: identity });
  }

  flushEvents() {
    return this.client.flushEvents();
  }

  async close() {
    await this.client.flushEvents().catch(() => undefined);
    await this.client.close();
  }

  async ping(): Promise<boolean> {
    try {
      await this.client.getEnvironmentFlags();
      return true;
    } catch {
      return false;
    }
  }
}
