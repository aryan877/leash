import {
  type AgentDetail,
  AgentDetailSchema,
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
  type SessionSummary,
  SessionSummarySchema,
  type TimelineItem,
  TimelineItemSchema,
} from "@leash/core";

export type CapabilityRow = CapabilityInfo & {
  enabledByDefault: boolean;
  mode: "ask" | "deny";
  /** Deep link to this feature in Flagsmith. */
  flagsmithUrl?: string;
};
export interface CapabilitiesResponse {
  capabilities: CapabilityRow[];
  flagsmithUrl: string;
  /** False when Flagsmith couldn't be read and the values are Leash's defaults. */
  live?: boolean;
}
export interface Health {
  ok: boolean;
  flagsmith: boolean;
  multiTenant?: boolean;
}

/** One step of Flagsmith provisioning, as the gateway streams it. */
export interface ProvisionStep {
  id: string;
  label: string;
  status: "done" | "missing" | "error";
  detail?: string;
}

/** GET /v1/org/flagsmith, and the `done` event of a connect. */
export interface FlagsmithStatus {
  connected: boolean;
  status: "not_connected" | "pending" | "connected" | "error";
  apiUrl?: string;
  projectId?: number;
  environmentKey?: string;
  dashboardUrl?: string;
  webhookUrl?: string;
  checklist: ProvisionStep[];
  error?: string;
  connectedAt?: string;
  connectedBy?: string;
}

export type ConnectRequest = { bundled: true } | { apiUrl: string; adminKey: string };

export type PolicyChange = {
  mode?: "ask" | "deny";
  maxGrantMinutes?: number;
  enabledByDefault?: boolean;
};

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

/** Contract events carry `actorUserId` when a person caused them. */
export type ConsoleEvent = LeashEvent;

export const parseEvent = (data: unknown): ConsoleEvent | null => {
  const parsed = LeashEventSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
};

/** Reads a POSTed SSE response (EventSource can't POST): yields `{ event, data }` per message. */
async function* readSse(res: Response) {
  if (!res.body) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value.replace(/\r\n/g, "\n");
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (data.length) yield { event, data: data.join("\n") };
    }
  }
}

/**
 * Gateway client for one organisation, through the console's BFF (`/api/leash/<org>`), which
 * checks the session and role and calls the gateway with the internal token.
 */
export function createApi(org: string) {
  const base = `/api/leash/${encodeURIComponent(org)}`;

  async function request(path: string, init?: RequestInit): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, { cache: "no-store", ...init });
    } catch {
      throw new GatewayError("Can't reach Leash.", 0);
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
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  return {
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
    /** A person turns a capability on for one agent, for a while. */
    grant: async (agentId: string, capability: string, minutes: number) =>
      GrantSchema.parse(await post("/v1/grants", { agentId, capability, minutes })),
    revoke: async (id: string) =>
      GrantSchema.parse(await post(`/v1/grants/${encodeURIComponent(id)}/revoke`)),
    agents: async () =>
      list<AgentSummary>(AgentSummarySchema, await request("/v1/agents"), "agent"),
    capabilities: async () => (await request("/v1/capabilities")) as CapabilitiesResponse,
    /** Change how a capability behaves while off; the gateway writes it to Flagsmith. */
    setPolicy: async (capability: string, change: PolicyChange) =>
      (await post(`/v1/policies/${encodeURIComponent(capability)}`, change)) as CapabilityRow,
    kill: async () => KillSwitchSchema.parse(await request("/v1/kill")),
    setKill: async (on: boolean, reason?: string) =>
      KillSwitchSchema.parse(
        await post("/v1/kill", reason ? { on, reason } : { on }),
      ) as KillSwitch,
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
    /** Live sessions for the sidebar, newest activity first. */
    sessions: async () =>
      list<SessionSummary>(SessionSummarySchema, await request("/v1/sessions"), "session"),
    /** The whole timeline, or only what happened after `after` (an ISO time). */
    timeline: async (key: string, after?: string) =>
      list<TimelineItem>(
        TimelineItemSchema,
        await request(
          `/v1/sessions/${encodeURIComponent(key)}/timeline${after ? `?after=${encodeURIComponent(after)}` : ""}`,
        ),
        "timeline item",
      ),
    agent: async (agentId: string): Promise<AgentDetail> =>
      AgentDetailSchema.parse(await request(`/v1/agents/${encodeURIComponent(agentId)}`)),
    /** Per-agent kill: an identity override of leash_kill_switch for this one agent. */
    stopAgent: async (agentId: string, on: boolean, reason?: string) =>
      post(`/v1/agents/${encodeURIComponent(agentId)}/stop`, reason ? { on, reason } : { on }),
    flagsmith: async () => (await request("/v1/org/flagsmith")) as FlagsmithStatus,
    /** Connects (or re-provisions) Flagsmith, reporting each checklist step as it lands. */
    connectFlagsmith: async (
      body: ConnectRequest,
      onStep: (step: ProvisionStep) => void,
    ): Promise<FlagsmithStatus> => {
      const res = await fetch(`${base}/v1/org/flagsmith/connect`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new GatewayError(err?.error ?? `${res.status} ${res.statusText}`, res.status);
      }
      for await (const message of readSse(res)) {
        const data = JSON.parse(message.data) as unknown;
        if (message.event === "step") onStep(data as ProvisionStep);
        else if (message.event === "done") return data as FlagsmithStatus;
        else if (message.event === "error") {
          throw new GatewayError((data as { error?: string }).error ?? "Provisioning failed.", 502);
        }
      }
      throw new GatewayError("The gateway closed the connection before finishing.", 502);
    },
  };
}

export type LeashApi = ReturnType<typeof createApi>;
