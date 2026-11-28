/**
 * Runs a command with one Leash organisation's Flagsmith CLI context, read from Leash's database.
 * The admin key is decrypted in memory and handed to the child only as an environment variable;
 * nothing secret is printed.
 *
 *   bun skills/leash-incident/scripts/leash-env.ts <org-slug> -- <command> [args...]
 *   bun skills/leash-incident/scripts/leash-env.ts aryan-s-team -- sh -c 'flagsmith config'
 *
 * Run from the Leash repo root (Bun loads LEASH_DATABASE_URL and LEASH_SECRET from .env.local).
 */
import { join } from "node:path";
import { closeDatabase, db, decryptSecret, schema } from "@leash/database";
import { eq } from "drizzle-orm";

const [slug, dashes, ...cmd] = process.argv.slice(2);
if (!slug || dashes !== "--" || cmd.length === 0) {
  console.error("usage: leash-env.ts <org-slug> -- <command> [args...]");
  process.exit(2);
}

const [row] = await db
  .select({ c: schema.flagsmithConnection })
  .from(schema.organization)
  .innerJoin(
    schema.flagsmithConnection,
    eq(schema.flagsmithConnection.organizationId, schema.organization.id),
  )
  .where(eq(schema.organization.slug, slug));
await closeDatabase();
if (!row?.c.projectId || !row.c.environmentKey) {
  console.error(`${slug} has no Flagsmith connection.`);
  process.exit(1);
}

// Same host-scoped name the CLI expects: http://localhost:8030 -> FLAGSMITH_API_KEY_localhost_8030.
const url = new URL(row.c.apiUrl);
const keyVar =
  url.hostname === "api.flagsmith.com"
    ? "FLAGSMITH_API_KEY"
    : `FLAGSMITH_API_KEY_${`${url.hostname}${url.port ? `:${url.port}` : ""}`.replace(/-/g, "__").replace(/[.:]/g, "_")}`;
const adminKey = row.c.adminKey.startsWith("v1.") ? decryptSecret(row.c.adminKey) : row.c.adminKey;

// Drop everything Bun loaded from .env.local (other Flagsmith hosts, Leash secrets).
const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) {
  if (v !== undefined && !/^(FLAGSMITH_|LEASH_|BETTER_AUTH_|GITHUB_CLIENT_|GOOGLE_CLIENT_)/.test(k))
    env[k] = v;
}
const repoBin = join(import.meta.dir, "..", "..", "..", ".tools", "bin");
Object.assign(env, {
  PATH: `${repoBin}:${env.PATH ?? ""}`,
  FLAGSMITH_API_URL: row.c.apiUrl,
  FLAGSMITH_SDK_API_URL: row.c.apiUrl,
  FLAGSMITH_PROJECT: String(row.c.projectId),
  FLAGSMITH_ENVIRONMENT: row.c.environmentKey,
  FLAGSMITH_NO_INPUT: "1",
  [keyVar]: adminKey,
});

const child = Bun.spawn(cmd, { env, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
process.exit(await child.exited);
