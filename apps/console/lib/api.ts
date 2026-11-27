import {
  type AgentSummary,
  AgentSummarySchema,
  type Approval,
  type ApprovalAnswer,
  ApprovalSchema,
  type CapabilityInfo,
  type Grant,
  GrantSchema,
  type KillSwitch,
  KillSwitchSchema,
  type LeashEvent,
  LeashEventSchema,
} from "@leash/core";
import { GATEWAY_URL, TOKEN } from "./config";

export type CapabilityRow = CapabilityInfo & { enabledByDefault: boolean; mode: "ask" | "deny" };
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

async function request(path: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${GATEWAY_URL}${path}`, { cache: "no-store", ...init });
  } catch {
    throw new GatewayError(`Can't reach the gateway at ${GATEWAY_URL}`, 0);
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
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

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

export const parseEvent = (data: unknown) => {
  const parsed = LeashEventSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
};

export const api = {
  eventsUrl: `${GATEWAY_URL}/v1/events`,
  health: async () => (await request("/health")) as Health,
  events: async (limit = 500) =>
    list<LeashEvent>(LeashEventSchema, await request(`/v1/events?limit=${limit}`), "event"),
  approvals: async () => list<Approval>(ApprovalSchema, await request("/v1/approvals"), "approval"),
  answer: async (id: string, answer: ApprovalAnswer) =>
    ApprovalSchema.parse(await post(`/v1/approvals/${encodeURIComponent(id)}`, answer)),
  grants: async () => list<Grant>(GrantSchema, await request("/v1/grants"), "grant"),
  revoke: async (id: string) =>
    GrantSchema.parse(await post(`/v1/grants/${encodeURIComponent(id)}/revoke`)),
  agents: async () => list<AgentSummary>(AgentSummarySchema, await request("/v1/agents"), "agent"),
  capabilities: async () => (await request("/v1/capabilities")) as CapabilitiesResponse,
  kill: async () => KillSwitchSchema.parse(await request("/v1/kill")),
  setKill: async (on: boolean, reason?: string) =>
    KillSwitchSchema.parse(await post("/v1/kill", reason ? { on, reason } : { on })) as KillSwitch,
};
