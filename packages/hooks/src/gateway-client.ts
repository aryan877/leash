import {
  type ActivityRequest,
  type Approval,
  type ApprovalAnswer,
  ApprovalSchema,
  type CapabilityId,
  type DecideRequest,
  type Decision,
  DecisionSchema,
  type Grant,
  GrantSchema,
  type KillSwitch,
  KillSwitchSchema,
} from "@leash/core";
import { z } from "zod";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type GatewayErrorKind = "unreachable" | "timeout" | "http" | "invalid";

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly kind: GatewayErrorKind,
    readonly status?: number,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

export interface GatewayClientOptions {
  url: string;
  token?: string;
  fetch?: FetchLike;
  /** Default timeout for everything except a waiting decide call. */
  timeoutMs?: number;
}

const HealthSchema = z.object({ ok: z.boolean(), flagsmith: z.boolean() }).loose();
export type Health = z.infer<typeof HealthSchema>;

const WhoAmISchema = z
  .object({
    organization: z.object({ id: z.string(), name: z.string(), slug: z.string() }).loose(),
    token: z.object({ name: z.string(), prefix: z.string() }).loose(),
  })
  .loose();
export type WhoAmI = z.infer<typeof WhoAmISchema>;

export interface GatewayClient {
  readonly url: string;
  decide(request: DecideRequest, timeoutMs: number): Promise<Decision>;
  health(): Promise<Health>;
  /** The organisation and token behind this agent token (GET /v1/whoami). */
  whoami(): Promise<WhoAmI>;
  /** Background timeline activity (POST /v1/activity). Any 2xx is success; the body is ignored. */
  activity(request: ActivityRequest, timeoutMs?: number): Promise<void>;
  kill(): Promise<KillSwitch>;
  setKill(on: boolean, reason?: string): Promise<KillSwitch>;
  approvals(status?: Approval["status"]): Promise<Approval[]>;
  answerApproval(id: string, answer: ApprovalAnswer): Promise<Approval>;
  grants(active?: boolean): Promise<Grant[]>;
  revokeGrant(id: string): Promise<Grant>;
  /** Not in the v1 API table; works only if the gateway adds `POST /v1/grants`. */
  createGrant(body: {
    agentId: string;
    capability: CapabilityId;
    minutes: number;
    by?: string;
  }): Promise<Grant>;
}

export function createGatewayClient(options: GatewayClientOptions): GatewayClient {
  const base = options.url.replace(/\/+$/, "");
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const defaultTimeout = options.timeoutMs ?? 5000;

  async function call<T>(
    method: "GET" | "POST",
    path: string,
    schema: z.ZodType<T> | null,
    body?: unknown,
    timeoutMs = defaultTimeout,
  ): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const name = (error as { name?: string })?.name;
      if (name === "TimeoutError" || name === "AbortError") {
        throw new GatewayError(`no answer within ${Math.round(timeoutMs / 1000)}s`, "timeout");
      }
      throw new GatewayError(
        `connection failed: ${(error as Error)?.message ?? error}`,
        "unreachable",
      );
    }
    const text = await response.text().catch(() => "");
    if (response.ok && schema === null) return undefined as T;
    if (!response.ok) {
      const detail = text.slice(0, 200).trim();
      throw new GatewayError(
        `${method} ${path} returned ${response.status}${detail ? `: ${detail}` : ""}`,
        "http",
        response.status,
      );
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new GatewayError(
        `${method} ${path} returned something that isn't JSON`,
        "invalid",
        response.status,
      );
    }
    const parsed = (schema as z.ZodType<T>).safeParse(json);
    if (!parsed.success) {
      throw new GatewayError(
        `${method} ${path} returned an unexpected shape: ${parsed.error.issues[0]?.message ?? "invalid"}`,
        "invalid",
        response.status,
      );
    }
    return parsed.data;
  }

  return {
    url: base,
    decide: (request, timeoutMs) => call("POST", "/v1/decide", DecisionSchema, request, timeoutMs),
    health: () => call("GET", "/health", HealthSchema),
    whoami: () => call("GET", "/v1/whoami", WhoAmISchema),
    activity: (request, timeoutMs = 3000) =>
      call<void>("POST", "/v1/activity", null, request, timeoutMs),
    kill: () => call("GET", "/v1/kill", KillSwitchSchema),
    setKill: (on, reason) =>
      call("POST", "/v1/kill", KillSwitchSchema, reason ? { on, reason } : { on }),
    approvals: (status) =>
      call("GET", `/v1/approvals${status ? `?status=${status}` : ""}`, z.array(ApprovalSchema)),
    answerApproval: (id, answer) =>
      call("POST", `/v1/approvals/${encodeURIComponent(id)}`, ApprovalSchema, answer),
    grants: (active) => call("GET", `/v1/grants${active ? "?active=1" : ""}`, z.array(GrantSchema)),
    revokeGrant: (id) =>
      call("POST", `/v1/grants/${encodeURIComponent(id)}/revoke`, GrantSchema, {}),
    createGrant: (body) => call("POST", "/v1/grants", GrantSchema, body),
  };
}
