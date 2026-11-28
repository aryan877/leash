import { type Action, can, whyNot } from "@leash/auth";
import { db, loadRootEnv, newId, schema } from "@leash/database";

loadRootEnv();

export const gatewayUrl = () =>
  (process.env.LEASH_GATEWAY_URL ?? "http://127.0.0.1:8788").replace(/\/+$/, "");

export type GatewayMode = "multi" | "legacy";

let cached: { mode: GatewayMode; at: number } | undefined;

/**
 * "multi": the gateway trusts LEASH_INTERNAL_TOKEN + x-leash-* headers (GET /health says
 * `multiTenant: true`). "legacy": the v1 single-tenant gateway with one shared LEASH_TOKEN; the
 * console still checks the session and role here before proxying. LEASH_GATEWAY_MODE overrides.
 */
export async function gatewayMode(): Promise<GatewayMode> {
  const forced = process.env.LEASH_GATEWAY_MODE;
  if (forced === "multi" || forced === "legacy") return forced;
  if (cached && Date.now() - cached.at < 15_000) return cached.mode;
  let mode: GatewayMode = "legacy";
  try {
    const res = await fetch(`${gatewayUrl()}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    const body = (await res.json()) as { multiTenant?: boolean };
    if (body.multiTenant === true) mode = "multi";
  } catch {
    // Unreachable gateway: keep legacy; the proxied call will surface the error.
  }
  cached = { mode, at: Date.now() };
  return mode;
}

/** Which role-matrix action a console call needs. Unknown writes need "policy". */
export function actionFor(method: string, path: string): Action {
  if (method === "GET" || method === "HEAD") return "view";
  if (/^\/v1\/approvals\/[^/]+$/.test(path)) return "approve";
  if (/^\/v1\/grants(\/[^/]+\/revoke)?$/.test(path)) return "grant";
  if (path === "/v1/kill") return "kill";
  if (path.startsWith("/v1/autonomy") || path.startsWith("/v1/policies")) return "policy";
  if (path.startsWith("/v1/flagsmith")) return "flagsmith";
  return "policy";
}

export interface Caller {
  organizationId: string;
  userId: string;
  userName: string;
  role: string;
}

export function forbidden(role: string, action: Action) {
  return Response.json({ error: whyNot(role, action) ?? "Not allowed." }, { status: 403 });
}

/** Builds the upstream request for one console call, per gateway mode. */
export async function upstreamHeaders(req: Request, caller: Caller, mode: GatewayMode) {
  const headers = new Headers();
  for (const name of ["accept", "content-type", "last-event-id"]) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (mode === "multi") {
    headers.set("authorization", `Bearer ${process.env.LEASH_INTERNAL_TOKEN ?? ""}`);
    headers.set("x-leash-org-id", caller.organizationId);
    headers.set("x-leash-user-id", caller.userId);
    headers.set("x-leash-role", caller.role);
  } else if (process.env.LEASH_TOKEN) {
    headers.set("authorization", `Bearer ${process.env.LEASH_TOKEN}`);
  }
  return headers;
}

/**
 * The v1 gateway doesn't know who is behind a console call, so in legacy mode the console keeps
 * its own record of human actions (event.actor_user_id). A multi-tenant gateway records these itself.
 */
export async function recordAction(
  caller: Caller,
  type: "approval" | "grant" | "kill" | "flagsmith",
  json: Record<string, unknown>,
) {
  const id = newId("con");
  const at = new Date();
  await db.insert(schema.event).values({
    id,
    organizationId: caller.organizationId,
    at,
    type,
    actorUserId: caller.userId,
    json: { ...json, type, id, at: at.toISOString() } as never,
  });
}

export { can };
