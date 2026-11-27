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
}

export interface AgentFlags {
  killSwitch: boolean;
  /** The kill switch's remote value: why it was flipped, if anyone said. */
  killReason?: string;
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
  read: (flag: string) => { enabled: boolean; value: unknown } | undefined,
): AgentFlags {
  const caps = {} as Record<CapabilityId, CapabilityFlag>;
  for (const id of capabilityIds) {
    const flag = read(flagFor(id));
    caps[id] = { enabled: flag?.enabled ?? false, ...parseCapabilityValue(id, flag?.value) };
  }
  const kill = read(KILL_SWITCH_FLAG);
  const killReason = typeof kill?.value === "string" && kill.value.trim() ? kill.value : undefined;
  return { killSwitch: kill?.enabled ?? false, ...(killReason && { killReason }), caps };
}

export interface LeashFlagsConfig {
  /** Flagsmith base URL, e.g. http://localhost:8010. */
  apiUrl: string;
  /** Server-side (`ser.`) or client-side environment key. */
  environmentKey: string;
  /** Per request. Kept short so the gateway can fail closed quickly. */
  requestTimeoutSeconds?: number;
}

/**
 * Remote evaluation through the Flagsmith server SDK: every call asks Flagsmith, so a new
 * identity override or a flipped kill switch applies on the very next decision.
 */
export class LeashFlags implements FlagsProvider {
  private readonly client: Flagsmith;

  constructor(config: LeashFlagsConfig) {
    this.client = new Flagsmith({
      environmentKey: config.environmentKey,
      apiUrl: `${config.apiUrl.replace(/\/+$/, "")}/api/v1/`,
      requestTimeoutSeconds: config.requestTimeoutSeconds ?? 1.5,
      // One immediate retry covers a cold Flagsmith worker; a real outage still fails closed fast.
      retries: 1,
      requestRetryDelayMilliseconds: 0,
      enableLocalEvaluation: false,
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
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      throw new FlagsUnavailableError(
        `Flagsmith did not answer for ${agent.id}: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause: error },
      );
    }
    return toAgentFlags((name) => {
      const flag = flags.flags[name];
      return flag ? { enabled: flag.enabled, value: flag.value } : undefined;
    });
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
