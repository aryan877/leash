import { type Action, whyNot } from "@leash/auth";
import { loadRootEnv } from "@leash/database";

loadRootEnv();

export const gatewayUrl = () =>
  (process.env.LEASH_GATEWAY_URL ?? "http://127.0.0.1:8788").replace(/\/+$/, "");

/** Which role-matrix action a console call needs. Unknown writes need "policy". */
export function actionFor(method: string, path: string): Action {
  if (method === "GET" || method === "HEAD") return "view";
  if (/^\/v1\/approvals\/[^/]+$/.test(path)) return "approve";
  if (/^\/v1\/grants(\/[^/]+\/revoke)?$/.test(path)) return "grant";
  if (path === "/v1/kill" || /^\/v1\/agents\/[^/]+\/stop$/.test(path)) return "kill";
  if (path.startsWith("/v1/org/flagsmith")) return "flagsmith";
  if (path.startsWith("/v1/policies/") || path.startsWith("/v1/autonomy")) return "policy";
  return "policy";
}

export interface Caller {
  organizationId: string;
  userId: string;
  role: string;
}

export function forbidden(role: string, action: Action) {
  return Response.json({ error: whyNot(role, action) ?? "Not allowed." }, { status: 403 });
}

/**
 * Console → gateway (docs/PLATFORM.md): the internal token, plus who is asking. The gateway trusts
 * these headers only with LEASH_INTERNAL_TOKEN and re-reads the role from `member` itself.
 */
export function upstreamHeaders(req: Request, caller: Caller) {
  const headers = new Headers();
  for (const name of ["accept", "content-type", "last-event-id"]) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  const token = process.env.LEASH_INTERNAL_TOKEN;
  // Without it the gateway would see an anonymous caller; refuse instead of downgrading.
  if (!token)
    throw new Error("LEASH_INTERNAL_TOKEN is not set; the console can't talk to the gateway.");
  headers.set("authorization", `Bearer ${token}`);
  headers.set("x-leash-org-id", caller.organizationId);
  headers.set("x-leash-user-id", caller.userId);
  headers.set("x-leash-role", caller.role);
  return headers;
}
