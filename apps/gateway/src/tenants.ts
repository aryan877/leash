import type { Approval } from "@leash/core";
import { type Database, decryptSecret, encryptSecret, hashToken, schema } from "@leash/database";
import {
  FlagsmithAdmin,
  FlagsmithAdminError,
  FlagsUnavailableError,
  LeashFlags,
  mintLocalOrgKey,
  type ProvisionStep,
  provisionOrg,
} from "@leash/flagsmith";
import { and, eq, isNull } from "drizzle-orm";
import { adminControl, type FlagsmithControl } from "./flagsmith";
import { type Actor, type FlagsmithClients, LeashError, LeashService } from "./service";
import { PgStore } from "./store-pg";
import {
  type AuthResult,
  bearerOf,
  type ConnectRequest,
  type FlagsmithStatus,
  type RequestCredentials,
  sameSecret,
  type Tenancy,
  type WhoAmI,
} from "./tenancy";

const { agentToken, flagsmithConnection, member, organization } = schema;

export interface TenantsConfig {
  internalToken?: string;
  /** Dev: the v1 shared token, acting for the default organisation. */
  legacyToken?: string;
  /** Dev: organisation for the legacy token, unauthenticated reads and the old webhook route. */
  defaultOrgSlug?: string;
  lockReads: boolean;
  /** Base URL Flagsmith's containers use to reach this gateway, e.g. http://host.docker.internal:8788. */
  publicGatewayUrl: string;
  /** Console origin for approval emails (POST /api/internal/approval-request). */
  appUrl?: string;
  bundled: { url: string; email: string; password: string };
  /** v1 env Flagsmith config, used for the default organisation until it has a connection row. */
  envFlagsmith?: {
    apiUrl: string;
    adminKey: string;
    projectId: number;
    environmentKey: string;
    serverKey: string;
    healthWebhookUrl?: string;
    webhookSecret?: string;
  };
  approvalTimeoutMs: number;
}

type ConnectionRow = typeof flagsmithConnection.$inferSelect;

/** Secrets the console wrote in plaintext (e.g. seeded webhook secrets) still work. */
const reveal = (value: string) => (value.startsWith("v1.") ? decryptSecret(value) : value);

const randomSecret = () =>
  `whsec_${Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url")}`;

function notConnected(): FlagsmithClients {
  const missing = () =>
    new LeashError(409, "This organisation hasn't connected Flagsmith yet (Settings → Flagsmith).");
  const control: FlagsmithControl = {
    grant: async () => {
      throw missing();
    },
    ungrant: async () => {
      throw missing();
    },
    getKill: async () => {
      throw missing();
    },
    setKill: async () => {
      throw missing();
    },
    defaults: async () => {
      throw missing();
    },
    urls: { features: () => "", feature: () => "" },
  };
  return {
    flags: {
      getAgentFlags: async () => {
        throw new FlagsUnavailableError("This organisation hasn't connected Flagsmith yet.");
      },
      ping: async () => false,
    },
    control,
  };
}

function clientsFor(input: {
  apiUrl: string;
  adminKey: string;
  projectId: number;
  environmentKey: string;
  serverKey: string;
  healthWebhookUrl?: string | null;
}): FlagsmithClients & { close(): Promise<void> } {
  const admin = new FlagsmithAdmin({
    apiUrl: input.apiUrl,
    adminKey: input.adminKey,
    projectId: input.projectId,
    environmentKey: input.environmentKey,
  });
  const flags = new LeashFlags({ apiUrl: input.apiUrl, environmentKey: input.serverKey });
  return {
    flags,
    experiments: flags,
    control: adminControl(admin, {
      healthWebhookUrl: input.healthWebhookUrl ?? undefined,
      environmentName: "Agents",
    }),
    close: () => flags.close(),
  };
}

interface Entry {
  service: LeashService;
  close?: () => Promise<void>;
}

/**
 * Every organisation gets its own LeashService (waiters, SSE listeners, guardrails, kill-switch
 * watch) over a Postgres store scoped to it, and its own Flagsmith clients built from its
 * `flagsmith_connection`. Services are created on first use and kept.
 */
export class Tenants implements Tenancy {
  readonly multiTenant = true;
  private readonly entries = new Map<string, Promise<Entry>>();
  private readonly members = new Map<string, { role: string | null; at: number }>();
  private readonly tokens = new Map<string, { orgId: string; tokenId: string; at: number }>();
  private readonly touched = new Map<string, number>();
  private defaultOrg: { id: string; at: number } | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private beat = 0;

  constructor(
    private readonly db: Database,
    private readonly config: TenantsConfig,
    private readonly log: (message: string) => void = (m) => console.warn(`[leash] ${m}`),
  ) {}

  async defaultOrgId(): Promise<string | undefined> {
    if (!this.config.defaultOrgSlug) return undefined;
    if (this.defaultOrg && Date.now() - this.defaultOrg.at < 60_000) return this.defaultOrg.id;
    const [row] = await this.db
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.slug, this.config.defaultOrgSlug));
    this.defaultOrg = row ? { id: row.id, at: Date.now() } : undefined;
    return row?.id;
  }

  // Authentication

  async authenticate(request: RequestCredentials): Promise<AuthResult> {
    const bearer = bearerOf(request);
    if (bearer === undefined) {
      if (this.config.lockReads) return null;
      const orgId = await this.defaultOrgId();
      return orgId ? { kind: "anonymous", orgId } : null;
    }
    if (this.config.internalToken && sameSecret(bearer, this.config.internalToken)) {
      const orgId = request.header("x-leash-org-id");
      const userId = request.header("x-leash-user-id");
      if (!orgId || !userId) {
        return {
          status: 401,
          error: "The internal token needs x-leash-org-id and x-leash-user-id.",
        };
      }
      // The console already checked the session; the role is re-read from the membership.
      const role = await this.memberRole(orgId, userId);
      if (!role) return { status: 403, error: "That user isn't a member of this organisation." };
      return { kind: "user", orgId, userId, role };
    }
    if (bearer.startsWith("lsh_")) {
      const token = await this.agentToken(bearer);
      if (!token) return { status: 401, error: "That agent token is unknown or revoked." };
      return { kind: "agent", orgId: token.orgId, tokenId: token.tokenId };
    }
    if (this.config.legacyToken && sameSecret(bearer, this.config.legacyToken)) {
      const orgId = await this.defaultOrgId();
      if (orgId) return { kind: "legacy", orgId };
      return {
        status: 401,
        error: "LEASH_TOKEN needs LEASH_DEFAULT_ORG_SLUG to pick an organisation.",
      };
    }
    return { status: 401, error: "Unknown credentials." };
  }

  /** Read fresh, not from the token cache, so a revoked token is refused at once. */
  async whoami(orgId: string, tokenId: string): Promise<WhoAmI | undefined> {
    const [row] = await this.db
      .select({
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        tokenName: agentToken.name,
        prefix: agentToken.prefix,
      })
      .from(agentToken)
      .innerJoin(organization, eq(organization.id, agentToken.organizationId))
      .where(
        and(
          eq(agentToken.id, tokenId),
          eq(agentToken.organizationId, orgId),
          isNull(agentToken.revokedAt),
        ),
      );
    if (!row) return undefined;
    return {
      organization: { id: row.id, name: row.name, slug: row.slug },
      token: { name: row.tokenName, prefix: row.prefix },
    };
  }

  private async memberRole(orgId: string, userId: string) {
    const key = `${orgId}:${userId}`;
    const cached = this.members.get(key);
    if (cached && Date.now() - cached.at < 30_000) return cached.role;
    const [row] = await this.db
      .select({ role: member.role })
      .from(member)
      .where(and(eq(member.organizationId, orgId), eq(member.userId, userId)));
    const role = row?.role ?? null;
    this.members.set(key, { role, at: Date.now() });
    return role;
  }

  private async agentToken(token: string) {
    const hash = hashToken(token);
    const cached = this.tokens.get(hash);
    // Short cache: a revoked token stops working within 10 s.
    const found =
      cached && Date.now() - cached.at < 10_000
        ? cached
        : await this.db
            .select({ orgId: agentToken.organizationId, tokenId: agentToken.id })
            .from(agentToken)
            .where(and(eq(agentToken.tokenHash, hash), isNull(agentToken.revokedAt)))
            .then(([row]) => (row ? { ...row, at: Date.now() } : undefined));
    if (!found) {
      this.tokens.delete(hash);
      return undefined;
    }
    this.tokens.set(hash, found);
    const last = this.touched.get(found.tokenId) ?? 0;
    if (Date.now() - last > 60_000) {
      this.touched.set(found.tokenId, Date.now());
      void this.db
        .update(agentToken)
        .set({ lastUsedAt: new Date() })
        .where(eq(agentToken.id, found.tokenId))
        .catch((error) => this.log(`could not update last_used_at: ${String(error)}`));
    }
    return found;
  }

  // Services

  service(orgId: string): Promise<LeashService> {
    let entry = this.entries.get(orgId);
    if (!entry) {
      entry = this.build(orgId);
      this.entries.set(orgId, entry);
      entry.catch(() => this.entries.delete(orgId));
    }
    return entry.then((e) => e.service);
  }

  private async connection(orgId: string): Promise<ConnectionRow | undefined> {
    const [row] = await this.db
      .select()
      .from(flagsmithConnection)
      .where(eq(flagsmithConnection.organizationId, orgId));
    return row;
  }

  private async clients(orgId: string): Promise<FlagsmithClients & { close?(): Promise<void> }> {
    const row = await this.connection(orgId);
    if (row?.status === "connected" && row.projectId && row.environmentKey && row.serverKey) {
      try {
        return clientsFor({
          apiUrl: row.apiUrl,
          adminKey: reveal(row.adminKey),
          projectId: row.projectId,
          environmentKey: row.environmentKey,
          serverKey: row.serverKey,
          healthWebhookUrl: row.healthWebhookUrl,
        });
      } catch (error) {
        this.log(`can't use the Flagsmith connection of ${orgId}: ${String(error)}`);
        return notConnected();
      }
    }
    const env = this.config.envFlagsmith;
    if (!row && env && orgId === (await this.defaultOrgId())) return clientsFor(env);
    return notConnected();
  }

  private async build(orgId: string): Promise<Entry> {
    const [org] = await this.db
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, orgId));
    if (!org) throw new LeashError(404, `There is no organisation ${orgId}.`);
    const clients = await this.clients(orgId);
    const service = new LeashService({
      store: new PgStore(this.db, orgId),
      ...clients,
      approvalTimeoutMs: this.config.approvalTimeoutMs,
      onApprovalCreated: (approval) => this.notifyApprovers(orgId, approval),
      log: (message) => this.log(`${orgId}: ${message}`),
    });
    void service.restoreHealth();
    return { service, close: clients.close };
  }

  /** Re-reads an organisation's connection and swaps its Flagsmith clients in place. */
  async refresh(orgId: string) {
    const entry = await this.entries.get(orgId);
    if (!entry) return;
    const clients = await this.clients(orgId);
    const previous = entry.close;
    entry.service.reconfigure(clients);
    entry.close = clients.close;
    await previous?.().catch(() => undefined);
  }

  /** The console emails everyone who may answer (owners, admins, approvers). */
  private notifyApprovers(orgId: string, approval: Approval) {
    if (!this.config.appUrl || !this.config.internalToken) return;
    void fetch(`${this.config.appUrl.replace(/\/+$/, "")}/api/internal/approval-request`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.config.internalToken}`,
      },
      body: JSON.stringify({ organizationId: orgId, approval }),
      signal: AbortSignal.timeout(5000),
    })
      .then((response) => {
        if (!response.ok) this.log(`approval email request answered ${response.status}`);
      })
      .catch((error) => this.log(`could not ask the console to email approvers: ${String(error)}`));
  }

  // Webhooks and health

  async webhook(orgId: string | undefined) {
    const id = orgId ?? (await this.defaultOrgId());
    if (!id) return undefined;
    const row = await this.connection(id);
    if (row?.webhookSecret) return { orgId: id, secret: reveal(row.webhookSecret) };
    const env = this.config.envFlagsmith;
    if (!row && env?.webhookSecret && id === (await this.defaultOrgId())) {
      return { orgId: id, secret: env.webhookSecret };
    }
    return undefined;
  }

  async health(orgId: string | undefined) {
    const id = orgId ?? (await this.defaultOrgId());
    if (!id) return { ok: true, flagsmith: false };
    try {
      return await (await this.service(id)).health();
    } catch {
      return { ok: true, flagsmith: false };
    }
  }

  // Flagsmith connection

  private toStatus(row: ConnectionRow | undefined, dashboardUrl?: string): FlagsmithStatus {
    if (!row) return { connected: false, status: "not_connected", checklist: [] };
    return {
      connected: row.status === "connected",
      status: row.status,
      apiUrl: row.apiUrl,
      ...(row.projectId && { projectId: row.projectId }),
      ...(row.environmentKey && { environmentKey: row.environmentKey }),
      ...((dashboardUrl ?? (row.projectId && row.environmentKey)) && {
        dashboardUrl:
          dashboardUrl ??
          `${row.apiUrl.replace(/\/+$/, "")}/project/${row.projectId}/environment/${row.environmentKey}/features`,
      }),
      webhookUrl: this.webhookUrl(row.organizationId),
      checklist: row.checklist ?? [],
      ...(row.error && { error: row.error }),
      ...(row.connectedAt && { connectedAt: row.connectedAt.toISOString() }),
      ...(row.connectedBy && { connectedBy: row.connectedBy }),
    };
  }

  private webhookUrl(orgId: string) {
    return `${this.config.publicGatewayUrl.replace(/\/+$/, "")}/v1/flagsmith/webhook/${orgId}`;
  }

  async flagsmithStatus(orgId: string) {
    return this.toStatus(await this.connection(orgId));
  }

  /**
   * Connects (or re-provisions) an organisation's Flagsmith: validates the key, runs
   * provisionOrg (project, environment, flags, segment, experiment, health, webhook), stores the
   * connection with the admin key encrypted, and switches the org's live clients over.
   */
  async connect(
    orgId: string,
    request: ConnectRequest,
    actor: Actor,
    onStep?: (step: ProvisionStep) => void,
  ): Promise<FlagsmithStatus> {
    const [org] = await this.db
      .select({ id: organization.id, slug: organization.slug, name: organization.name })
      .from(organization)
      .where(eq(organization.id, orgId));
    if (!org) throw new LeashError(404, `There is no organisation ${orgId}.`);
    const existing = await this.connection(orgId);

    let apiUrl: string;
    let adminKey: string;
    let organisationId = request.organisationId;
    if (request.bundled) {
      apiUrl = this.config.bundled.url;
      const previousKey =
        existing && existing.apiUrl === apiUrl ? reveal(existing.adminKey) : undefined;
      const works =
        previousKey &&
        (await fetch(`${apiUrl}/api/v1/organisations/`, {
          headers: { authorization: `Api-Key ${previousKey}` },
          signal: AbortSignal.timeout(5000),
        }).then(
          (r) => r.ok,
          () => false,
        ));
      if (works) {
        adminKey = previousKey;
      } else {
        // One Flagsmith organisation per Leash organisation, so orgs never share flags.
        const minted = await mintLocalOrgKey({
          apiUrl,
          email: this.config.bundled.email,
          password: this.config.bundled.password,
          organisationName: `Leash · ${org.slug ?? org.id}`,
        }).catch((error) => {
          throw new LeashError(
            502,
            `The bundled Flagsmith at ${apiUrl} isn't reachable or refused the login: ${String(error)}. Start it with \`docker compose -f infra/flagsmith.compose.yml up -d\`.`,
          );
        });
        adminKey = minted.adminKey;
        organisationId = minted.organisationId;
      }
    } else {
      if (!request.apiUrl || !request.adminKey) {
        throw new LeashError(
          400,
          "Send {apiUrl, adminKey}, or {bundled: true} for the local Flagsmith.",
        );
      }
      apiUrl = request.apiUrl.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
      adminKey = request.adminKey.trim();
    }

    const webhookSecret = existing?.webhookSecret ? reveal(existing.webhookSecret) : randomSecret();
    const steps: ProvisionStep[] = [];
    const save = async (values: Partial<typeof flagsmithConnection.$inferInsert>) => {
      await this.db
        .insert(flagsmithConnection)
        .values({ organizationId: orgId, apiUrl, adminKey: encryptSecret(adminKey), ...values })
        .onConflictDoUpdate({ target: flagsmithConnection.organizationId, set: values });
    };

    try {
      const result = await provisionOrg({
        apiUrl,
        adminKey,
        ...(organisationId !== undefined && { organisationId }),
        webhook: { url: this.webhookUrl(orgId), secret: webhookSecret },
        onStep: (step) => {
          steps.push(step);
          onStep?.(step);
        },
      });
      await save({
        apiUrl,
        adminKey: encryptSecret(adminKey),
        projectId: result.projectId,
        environmentKey: result.environmentKey,
        serverKey: result.serverKey,
        healthWebhookUrl: result.healthWebhookUrl,
        webhookSecret,
        status: "connected",
        checklist: result.checklist,
        error: null,
        connectedBy: actor.userId ?? null,
        connectedAt: new Date(),
      });
      await this.refresh(orgId);
      return this.toStatus(await this.connection(orgId), result.dashboardUrl);
    } catch (error) {
      const message =
        error instanceof FlagsmithAdminError && (error.status === 401 || error.status === 403)
          ? "Flagsmith rejected that organisation API key."
          : error instanceof Error
            ? error.message
            : String(error);
      // A failed re-connect keeps a working connection working.
      await save({
        status: existing?.status === "connected" ? "connected" : "error",
        checklist: steps,
        error: message,
        ...(existing ? {} : { apiUrl, adminKey: encryptSecret(adminKey) }),
      });
      const status = error instanceof FlagsmithAdminError && error.status < 500 ? 400 : 502;
      throw new LeashError(status, message);
    }
  }

  // Scheduler

  /** Every 5 s: tick every organisation's service; every minute, wake connected ones. */
  start(intervalMs = 5000) {
    if (this.timer) return;
    const tick = async () => {
      if (this.beat++ % 12 === 0) await this.wakeConnected();
      for (const entry of this.entries.values()) {
        void entry.then((e) => e.service.tick()).catch(() => undefined);
      }
    };
    void tick();
    this.timer = setInterval(() => void tick(), intervalMs);
  }

  private async wakeConnected() {
    try {
      const rows = await this.db
        .select({ id: flagsmithConnection.organizationId })
        .from(flagsmithConnection)
        .where(eq(flagsmithConnection.status, "connected"));
      const ids = rows.map((r) => r.id);
      const fallback = await this.defaultOrgId();
      if (fallback) ids.push(fallback);
      for (const id of new Set(ids)) void this.service(id).catch(() => undefined);
    } catch (error) {
      this.log(`could not list connected organisations: ${String(error)}`);
    }
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    for (const entry of this.entries.values()) {
      await entry.then((e) => e.close?.()).catch(() => undefined);
    }
  }
}
