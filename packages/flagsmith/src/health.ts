import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { type FlagsmithAdmin, FlagsmithAdminError, unwrap } from "./admin";

// Feature Health

/** The project's generic webhook health provider; its URL is where health reports go. */
export async function ensureHealthProvider(admin: FlagsmithAdmin) {
  const project = { project_pk: admin.config.projectId };
  const listed = unwrap(
    "list health providers",
    await admin.api.GET("/api/v1/projects/{project_pk}/feature-health/providers/", {
      params: { path: project },
    }),
  ) as unknown as { name: string; webhook_url: string }[];
  const existing = listed.find((provider) => provider.name === "Webhook");
  if (existing) return { webhookUrl: existing.webhook_url, created: false };
  const created = unwrap(
    "create health provider",
    await admin.api.POST("/api/v1/projects/{project_pk}/feature-health/providers/", {
      params: { path: project },
      body: { name: "Webhook" },
    }),
  ) as unknown as { webhook_url: string };
  return { webhookUrl: created.webhook_url, created: true };
}

export interface HealthReport {
  feature: string;
  /** Environment name, e.g. "Agents". */
  environment: string;
  status: "healthy" | "unhealthy";
  title: string;
  text: string;
  url?: { title: string; url: string };
}

/** Posts one health event to Flagsmith's Feature Health webhook. */
export async function reportFeatureHealth(webhookUrl: string, report: HealthReport) {
  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(4000),
    body: JSON.stringify({
      feature: report.feature,
      environment: report.environment,
      status: report.status,
      reason: {
        text_blocks: [{ title: report.title, text: report.text }],
        url_blocks: report.url ? [report.url] : [],
      },
    }),
  });
  if (!response.ok) {
    throw new FlagsmithAdminError("report feature health", response.status, await response.text());
  }
}

export interface HealthEvent {
  id: number;
  featureId: number;
  environmentId: number | null;
  type: "HEALTHY" | "UNHEALTHY";
  providerName: string | null;
  createdAt: string;
  reason: unknown;
}

/** Latest health events Flagsmith holds for the project. */
export async function listHealthEvents(admin: FlagsmithAdmin): Promise<HealthEvent[]> {
  const data = unwrap(
    "list health events",
    await admin.api.GET("/api/v1/projects/{project_pk}/feature-health/events/", {
      params: { path: { project_pk: String(admin.config.projectId) } },
    } as never),
  ) as unknown as
    | {
        id: number;
        feature: number;
        environment: number | null;
        type: "HEALTHY" | "UNHEALTHY";
        provider_name: string | null;
        created_at: string;
        reason: unknown;
      }[]
    | { results: never[] };
  const rows = Array.isArray(data) ? data : data.results;
  return rows.map((row) => ({
    id: row.id,
    featureId: row.feature,
    environmentId: row.environment,
    type: row.type,
    providerName: row.provider_name,
    createdAt: row.created_at,
    reason: row.reason,
  }));
}

// Environment webhooks

/** Registers (or re-arms) an environment webhook to `url`, signed with `secret`. */
export async function ensureEnvironmentWebhook(
  admin: FlagsmithAdmin,
  input: { url: string; secret: string },
) {
  const path = { environment_api_key: admin.config.environmentKey };
  const listed = unwrap(
    "list webhooks",
    await admin.api.GET("/api/v1/environments/{environment_api_key}/webhooks/", {
      params: { path },
    }),
  ) as unknown as { id: number; url: string }[] | { results: { id: number; url: string }[] };
  const existing = (Array.isArray(listed) ? listed : listed.results).find(
    (hook) => hook.url === input.url,
  );
  if (existing) {
    // The secret isn't readable back, so set it again to match .env.local.
    unwrap(
      "update webhook",
      await admin.api.PATCH("/api/v1/environments/{environment_api_key}/webhooks/{id}/", {
        params: { path: { ...path, id: existing.id } },
        body: { url: input.url, enabled: true, secret: input.secret },
      } as never),
    );
    return { id: existing.id, created: false };
  }
  const created = unwrap(
    "create webhook",
    await admin.api.POST("/api/v1/environments/{environment_api_key}/webhooks/", {
      params: { path },
      body: { url: input.url, enabled: true, secret: input.secret },
    }),
  );
  return { id: created.id as number, created: true };
}

/** Flagsmith signs the exact body with HMAC-SHA256 (hex) in `X-Flagsmith-Signature`. */
export function verifyFlagsmithSignature(
  body: string,
  signature: string | undefined,
  secret: string,
) {
  if (!signature) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(body).digest("hex"));
  const given = Buffer.from(signature.trim().toLowerCase());
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const featureState = z
  .object({
    feature: z.object({ id: z.number(), name: z.string() }).loose(),
    environment: z.object({ id: z.number(), name: z.string() }).loose().nullish(),
    identity: z.union([z.number(), z.string()]).nullish(),
    identity_identifier: z.string().nullish(),
    feature_segment: z
      .object({ segment: z.object({ id: z.number(), name: z.string() }).loose() })
      .loose()
      .nullish(),
    enabled: z.boolean(),
    feature_state_value: z.unknown().optional(),
  })
  .loose();

export const FlagsmithWebhookSchema = z
  .object({
    event_type: z.string(),
    data: z
      .object({
        new_state: featureState.nullish(),
        previous_state: featureState.nullish(),
        changed_by: z.string().nullish(),
        timestamp: z.string().nullish(),
      })
      .loose(),
  })
  .loose();

export interface FlagChange {
  event: string;
  feature: string;
  environmentId?: number;
  enabled?: boolean;
  previousEnabled?: boolean;
  value?: string;
  /** Set for identity overrides. */
  identity?: string;
  /** Set for segment overrides. */
  segment?: string;
  changedBy?: string;
  at?: string;
}

/** Reads a FLAG_UPDATED / FLAG_DELETED webhook. Returns null for anything else. */
export function parseFlagsmithWebhook(payload: unknown): FlagChange | null {
  const parsed = FlagsmithWebhookSchema.safeParse(payload);
  if (!parsed.success) return null;
  const { event_type, data } = parsed.data;
  const state = data.new_state ?? data.previous_state;
  if (!state) return null;
  const value = data.new_state?.feature_state_value;
  return {
    event: event_type,
    feature: state.feature.name,
    ...(state.environment && { environmentId: state.environment.id }),
    ...(data.new_state && { enabled: data.new_state.enabled }),
    ...(data.previous_state && { previousEnabled: data.previous_state.enabled }),
    ...(value !== undefined && value !== null && { value: String(value) }),
    ...(state.identity_identifier && { identity: state.identity_identifier }),
    ...(state.feature_segment && { segment: state.feature_segment.segment.name }),
    ...(data.changed_by && { changedBy: data.changed_by }),
    ...(data.timestamp && { at: data.timestamp }),
  };
}
