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

const EnvSchema = z.object({
  FLAGSMITH_API_URL: z.url().default("http://localhost:8010"),
  FLAGSMITH_ADMIN_KEY: z.string().min(1),
  FLAGSMITH_PROJECT_ID: z.coerce.number().int().positive(),
  FLAGSMITH_ENVIRONMENT_KEY: z.string().min(1),
  FLAGSMITH_SERVER_KEY: z.string().min(1),
  FLAGSMITH_ENVIRONMENT_NAME: z.string().default("Agents"),
  /** Feature Health webhook (bootstrap creates the provider). Health reports are off without it. */
  FLAGSMITH_HEALTH_WEBHOOK_URL: z.url().optional(),
  /** Secret Flagsmith signs its environment webhook with. */
  LEASH_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** "1" requires the token on reads as well, for a gateway reachable beyond loopback. */
  LEASH_LOCK_READS: z.enum(["0", "1", "true", "false"]).optional(),
  LEASH_TOKEN: z.string().min(16),
  LEASH_GATEWAY_HOST: z.string().default("127.0.0.1"),
  LEASH_GATEWAY_PORT: z.coerce.number().int().positive().default(8788),
  LEASH_APPROVAL_TIMEOUT_SECONDS: z.coerce.number().int().positive().max(3600).default(120),
  LEASH_DB: z.string().default(".leash/leash.sqlite"),
  /** Comma-separated browser origins allowed by CORS. */
  LEASH_CONSOLE_ORIGIN: z.string().default("http://localhost:5190,http://127.0.0.1:5190"),
});

export type GatewayConfig = ReturnType<typeof loadConfig>;

export function loadConfig(env: Record<string, string | undefined> = process.env) {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(
      `Leash gateway config is incomplete (${missing}). Run \`bun scripts/bootstrap.ts\`.`,
    );
  }
  const e = parsed.data;
  return {
    flagsmith: {
      apiUrl: e.FLAGSMITH_API_URL,
      adminKey: e.FLAGSMITH_ADMIN_KEY,
      projectId: e.FLAGSMITH_PROJECT_ID,
      environmentKey: e.FLAGSMITH_ENVIRONMENT_KEY,
      serverKey: e.FLAGSMITH_SERVER_KEY,
      environmentName: e.FLAGSMITH_ENVIRONMENT_NAME,
      healthWebhookUrl: e.FLAGSMITH_HEALTH_WEBHOOK_URL,
    },
    webhookSecret: e.LEASH_WEBHOOK_SECRET,
    lockReads: e.LEASH_LOCK_READS === "1" || e.LEASH_LOCK_READS === "true",
    token: e.LEASH_TOKEN,
    host: e.LEASH_GATEWAY_HOST,
    port: e.LEASH_GATEWAY_PORT,
    approvalTimeoutSeconds: e.LEASH_APPROVAL_TIMEOUT_SECONDS,
    dbPath: isAbsolute(e.LEASH_DB) ? e.LEASH_DB : resolve(repoRoot, e.LEASH_DB),
    consoleOrigins: e.LEASH_CONSOLE_ORIGIN.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  };
}
