import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";

export const repoRoot = resolve(import.meta.dir, "../../..");

/**
 * Loads the repo-root `.env.local` and `.env` without overriding anything already set. Bun only
 * auto-loads env files from the working directory, and the gateway usually runs from its own.
 */
export function loadRootEnv(env: Record<string, string | undefined> = process.env) {
  for (const name of [".env.local", ".env"]) {
    const file = resolve(repoRoot, name);
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!match) continue;
      const [, key, raw] = match as unknown as [string, string, string];
      if (env[key] !== undefined) continue;
      env[key] = raw.replace(/^(['"])(.*)\1$/, "$2");
    }
  }
}

const optional = z
  .string()
  .optional()
  .transform((value) => (value?.trim() ? value.trim() : undefined));

const EnvSchema = z.object({
  /** Postgres (packages/database). Without it the gateway runs single-tenant on FLAGSMITH_*. */
  LEASH_DATABASE_URL: optional,
  /** Console BFF → gateway: with this bearer, x-leash-org-id / -user-id / -role are trusted. */
  LEASH_INTERNAL_TOKEN: optional,
  /** Console origin, for approval emails (POST /api/internal/approval-request). */
  LEASH_APP_URL: optional,
  /** Dev: the organisation the legacy LEASH_TOKEN, unauthenticated reads and /v1/flagsmith/webhook use. */
  LEASH_DEFAULT_ORG_SLUG: optional,
  /** How Flagsmith reaches this gateway for webhooks (from inside Docker on a Mac by default). */
  LEASH_PUBLIC_GATEWAY_URL: optional,
  LEASH_BUNDLED_FLAGSMITH_URL: z.url().default("http://localhost:8030"),
  LEASH_BUNDLED_FLAGSMITH_EMAIL: z.string().default("admin@leash.local"),
  LEASH_BUNDLED_FLAGSMITH_PASSWORD: z.string().default("Leash-local-2026!"),

  // v1 single-tenant Flagsmith (the default organisation's fallback until it connects).
  FLAGSMITH_API_URL: optional,
  FLAGSMITH_ADMIN_KEY: optional,
  FLAGSMITH_PROJECT_ID: optional,
  FLAGSMITH_ENVIRONMENT_KEY: optional,
  FLAGSMITH_SERVER_KEY: optional,
  FLAGSMITH_ENVIRONMENT_NAME: z.string().default("Agents"),
  FLAGSMITH_HEALTH_WEBHOOK_URL: optional,
  LEASH_WEBHOOK_SECRET: optional,
  /** v1 shared token. Multi-tenant: dev only, acts for LEASH_DEFAULT_ORG_SLUG. */
  LEASH_TOKEN: optional,

  LEASH_GATEWAY_HOST: z.string().default("127.0.0.1"),
  LEASH_GATEWAY_PORT: z.coerce.number().int().positive().default(8788),
  LEASH_APPROVAL_TIMEOUT_SECONDS: z.coerce.number().int().positive().max(3600).default(120),
  /** v1 SQLite file, only for the single-tenant mode. */
  LEASH_DB: z.string().default(".leash/leash.sqlite"),
  /** Comma-separated browser origins allowed by CORS. */
  LEASH_CONSOLE_ORIGIN: z.string().default("http://localhost:5190,http://127.0.0.1:5190"),
  /** "1" requires credentials on reads as well. */
  LEASH_LOCK_READS: z.enum(["0", "1", "true", "false"]).optional(),
});

export type GatewayConfig = ReturnType<typeof loadConfig>;

export function loadConfig(env: Record<string, string | undefined> = process.env) {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const bad = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Leash gateway config is invalid (${bad}).`);
  }
  const e = parsed.data;
  const projectId = Number(e.FLAGSMITH_PROJECT_ID);
  const flagsmith =
    e.FLAGSMITH_API_URL &&
    e.FLAGSMITH_ADMIN_KEY &&
    e.FLAGSMITH_ENVIRONMENT_KEY &&
    e.FLAGSMITH_SERVER_KEY &&
    Number.isInteger(projectId) &&
    projectId > 0
      ? {
          apiUrl: e.FLAGSMITH_API_URL,
          adminKey: e.FLAGSMITH_ADMIN_KEY,
          projectId,
          environmentKey: e.FLAGSMITH_ENVIRONMENT_KEY,
          serverKey: e.FLAGSMITH_SERVER_KEY,
          environmentName: e.FLAGSMITH_ENVIRONMENT_NAME,
          healthWebhookUrl: e.FLAGSMITH_HEALTH_WEBHOOK_URL,
          webhookSecret: e.LEASH_WEBHOOK_SECRET,
        }
      : undefined;
  return {
    databaseUrl: e.LEASH_DATABASE_URL,
    internalToken: e.LEASH_INTERNAL_TOKEN,
    appUrl: e.LEASH_APP_URL,
    defaultOrgSlug: e.LEASH_DEFAULT_ORG_SLUG,
    publicGatewayUrl:
      e.LEASH_PUBLIC_GATEWAY_URL ?? `http://host.docker.internal:${e.LEASH_GATEWAY_PORT}`,
    bundled: {
      url: e.LEASH_BUNDLED_FLAGSMITH_URL.replace(/\/+$/, ""),
      email: e.LEASH_BUNDLED_FLAGSMITH_EMAIL,
      password: e.LEASH_BUNDLED_FLAGSMITH_PASSWORD,
    },
    flagsmith,
    token: e.LEASH_TOKEN,
    webhookSecret: e.LEASH_WEBHOOK_SECRET,
    host: e.LEASH_GATEWAY_HOST,
    port: e.LEASH_GATEWAY_PORT,
    approvalTimeoutSeconds: e.LEASH_APPROVAL_TIMEOUT_SECONDS,
    dbPath: isAbsolute(e.LEASH_DB) ? e.LEASH_DB : resolve(repoRoot, e.LEASH_DB),
    consoleOrigins: e.LEASH_CONSOLE_ORIGIN.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    lockReads: e.LEASH_LOCK_READS === "1" || e.LEASH_LOCK_READS === "true",
  };
}
