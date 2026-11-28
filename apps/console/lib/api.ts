import {
  type AgentSummary,
  AgentSummarySchema,
  type Approval,
  type ApprovalAnswer,
  ApprovalSchema,
  type AutonomyExperiment,
  AutonomyExperimentSchema,
  type CapabilityInfo,
  type Grant,
  GrantSchema,
  type KillSwitch,
  KillSwitchSchema,
  type LeashEvent,
  LeashEventSchema,
} from "@leash/core";
import { DIRECT, GATEWAY_URL, TOKEN } from "./config";

export type CapabilityRow = CapabilityInfo & {
  enabledByDefault: boolean;
  mode: "ask" | "deny";
  /** Deep link to this feature in Flagsmith (the real gateway sends it). */
  flagsmithUrl?: string;
};
export interface CapabilitiesResponse {
  capabilities: CapabilityRow[];
  flagsmithUrl: string;
}
export interface Health {
  ok: boolean;
  flagsmith: boolean;
}

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface Schema<T> {
  safeParse(data: unknown): { success: true; data: T } | { success: false; error: unknown };
}

/** Keeps the items that match the contract and reports the rest, so one bad row can't blank a page. */
function list<T>(schema: Schema<T>, data: unknown, what: string): T[] {
  if (!Array.isArray(data)) throw new GatewayError(`Expected a list of ${what}`, 500);
  const out: T[] = [];
  for (const item of data) {
    const parsed = schema.safeParse(item);
    if (parsed.success) out.push(parsed.data);
    else console.warn(`[leash] dropped a ${what} that doesn't match the contract`, parsed.error);
  }
  return out;
}

/** A contract event, plus the person behind it when the gateway (or console) says so. */
export type ConsoleEvent = LeashEvent & { actorUserId?: string };

export const parseEvent = (data: unknown): ConsoleEvent | null => {
  const parsed = LeashEventSchema.safeParse(data);
  if (!parsed.success) return null;
  const actor = (data as { actorUserId?: unknown }).actorUserId;
  return typeof actor === "string" ? { ...parsed.data, actorUserId: actor } : parsed.data;
};

/**
 * Gateway client for one organisation. By default it goes through the console's BFF
 * (`/api/leash/<org>`), which checks the session and role; NEXT_PUBLIC_LEASH_DIRECT=1 keeps the
 * v1 behaviour of calling a single-tenant gateway straight from the browser.
 */
export function createApi(org: string) {
  const base = DIRECT ? GATEWAY_URL : `/api/leash/${encodeURIComponent(org)}`;
  const token = DIRECT ? TOKEN : undefined;

  async function request(path: string, init?: RequestInit): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, { cache: "no-store", ...init });
    } catch {
      throw new GatewayError(
        DIRECT ? `Can't reach the gateway at ${GATEWAY_URL}` : "Can't reach Leash.",
        0,
      );
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new GatewayError(body?.error ?? `${res.status} ${res.statusText}`, res.status);
    }
    return res.json();
  }

  const post = (path: string, body?: unknown) =>
    request(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  return {
    direct: DIRECT,
    eventsUrl: `${base}/v1/events`,
    health: async () => (await request("/health")) as Health,
    events: async (limit = 500) => {
      const data = await request(`/v1/events?limit=${limit}`);
      if (!Array.isArray(data)) throw new GatewayError("Expected a list of events", 500);
      return data.map(parseEvent).filter((e): e is ConsoleEvent => e !== null);
    },
    approvals: async () =>
      list<Approval>(ApprovalSchema, await request("/v1/approvals"), "approval"),
    answer: async (id: string, answer: ApprovalAnswer) =>
      ApprovalSchema.parse(await post(`/v1/approvals/${encodeURIComponent(id)}`, answer)),
    grants: async () => list<Grant>(GrantSchema, await request("/v1/grants"), "grant"),
    revoke: async (id: string) =>
      GrantSchema.parse(await post(`/v1/grants/${encodeURIComponent(id)}/revoke`)),
    agents: async () =>
      list<AgentSummary>(AgentSummarySchema, await request("/v1/agents"), "agent"),
    capabilities: async () => (await request("/v1/capabilities")) as CapabilitiesResponse,
    kill: async () => KillSwitchSchema.parse(await request("/v1/kill")),
    /** The earned-autonomy experiment, or null while the gateway hasn't created it (404). */
    autonomy: async (): Promise<AutonomyExperiment | null> => {
      try {
        const data = await request("/v1/autonomy");
        const one = Array.isArray(data) ? data[0] : data;
        return one ? AutonomyExperimentSchema.parse(one) : null;
      } catch (err) {
        if (err instanceof GatewayError && err.status === 404) return null;
        throw err;
      }
    },
    shipAutonomy: async () => {
      const data = await post("/v1/autonomy/ship");
      const parsed = AutonomyExperimentSchema.safeParse(data);
      return parsed.success ? parsed.data : null;
    },
    setKill: async (on: boolean, reason?: string) =>
      KillSwitchSchema.parse(
        await post("/v1/kill", reason ? { on, reason } : { on }),
      ) as KillSwitch,
    /** Human actions the console recorded (legacy gateway): who answered, revoked, killed. */
    actions: async () => {
      if (DIRECT) return [] as ConsoleAction[];
      const res = await fetch(`/api/orgs/${encodeURIComponent(org)}/actions`, {
        cache: "no-store",
      });
      if (!res.ok) return [] as ConsoleAction[];
      return ((await res.json()) as { actions: ConsoleAction[] }).actions;
    },
  };
}

export interface ConsoleAction {
  at: string;
  type: "approval" | "grant" | "kill" | "flagsmith";
  userId: string | null;
  targetId: string | null;
  on: boolean | null;
}

export type LeashApi = ReturnType<typeof createApi>;
