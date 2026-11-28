import { timingSafeEqual } from "node:crypto";
import { type Action, can } from "@leash/auth/permissions";
import type { ProvisionStep } from "@leash/flagsmith";
import type { Actor, LeashService } from "./service";

/**
 * How a request authenticated:
 * - agent: a hook with an org-scoped `lsh_` agent token;
 * - user: a console user, vouched for by the console BFF (LEASH_INTERNAL_TOKEN + x-leash-* headers);
 * - legacy (dev): the v1 shared LEASH_TOKEN, acting for the default organisation;
 * - anonymous (dev): no credentials, read-only, default organisation.
 */
type CallerKind =
  | { kind: "agent"; tokenId: string }
  | { kind: "user"; userId: string; role: string }
  | { kind: "legacy" }
  | { kind: "anonymous" };

/** Who is calling, and for which organisation. */
export type Caller = { orgId: string } & CallerKind;

/** The role matrix (docs/PLATFORM.md) plus what agents may do. */
export type Permission = Action | "decide" | "complete" | "killOn";

export function permits(caller: Caller, need: Permission): boolean {
  switch (caller.kind) {
    case "legacy":
      return true;
    case "anonymous":
      return need === "view";
    case "agent":
      // An agent may stop everything, but never approve, grant, or switch the stop off: the AI on
      // that machine can read its own token.
      return need === "view" || need === "decide" || need === "complete" || need === "killOn";
    case "user":
      if (need === "decide" || need === "complete") return true;
      return can(caller.role, need === "killOn" ? "kill" : need);
  }
}

export const actorOf = (caller: Caller): Actor =>
  caller.kind === "user"
    ? { userId: caller.userId }
    : caller.kind === "agent"
      ? { tokenId: caller.tokenId }
      : {};

export type AuthResult = Caller | null | { status: 401 | 403; error: string };

export interface RequestCredentials {
  header(name: string): string | undefined;
  query(name: string): string | undefined;
}

export interface ConnectRequest {
  /** Flagsmith base URL; ignored with `bundled`. */
  apiUrl?: string;
  /** Flagsmith organisation API key; ignored with `bundled`. */
  adminKey?: string;
  /** Dev: use the Flagsmith bundled with Leash (infra/flagsmith.compose.yml). */
  bundled?: boolean;
  /** When the key sees several Flagsmith organisations. */
  organisationId?: number;
}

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

/** GET /v1/whoami: the organisation and agent token behind an `lsh_` bearer. */
export interface WhoAmI {
  organization: { id: string; name: string; slug: string };
  token: { name: string; prefix: string };
}

/** What the HTTP layer needs: one org's service per caller, plus org-level operations. */
export interface Tenancy {
  readonly multiTenant: boolean;
  authenticate(request: RequestCredentials): Promise<AuthResult>;
  service(orgId: string): Promise<LeashService>;
  /** The org a webhook is for and the secret its signature must match; undefined if unknown. */
  webhook(orgId: string | undefined): Promise<{ orgId: string; secret: string } | undefined>;
  health(orgId: string | undefined): Promise<{ ok: boolean; flagsmith: boolean }>;
  /** The token's organisation and name; undefined once it's revoked. Multi-tenant only. */
  whoami?(orgId: string, tokenId: string): Promise<WhoAmI | undefined>;
  flagsmithStatus?(orgId: string): Promise<FlagsmithStatus>;
  connect?(
    orgId: string,
    request: ConnectRequest,
    actor: Actor,
    onStep?: (step: ProvisionStep) => void,
  ): Promise<FlagsmithStatus>;
}

export function sameSecret(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const bearerOf = (request: RequestCredentials) => {
  const header = request.header("authorization");
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() ?? request.query("token") ?? undefined;
};

/**
 * One organisation, no database: the v1 shape. Used by tests and by a gateway started without
 * LEASH_DATABASE_URL. The shared token acts for the organisation; reads are open unless locked.
 */
export function singleTenant(
  service: LeashService,
  options: { token: string; webhookSecret?: string; lockReads?: boolean; orgId?: string },
): Tenancy {
  const orgId = options.orgId ?? "local";
  return {
    multiTenant: false,
    async authenticate(request) {
      const bearer = bearerOf(request);
      if (bearer === undefined) return options.lockReads ? null : { kind: "anonymous", orgId };
      if (sameSecret(bearer, options.token)) return { kind: "legacy", orgId };
      return { status: 401, error: "That LEASH_TOKEN is wrong." };
    },
    service: async () => service,
    webhook: async () =>
      options.webhookSecret ? { orgId, secret: options.webhookSecret } : undefined,
    health: () => service.health(),
  };
}
