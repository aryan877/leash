/**
 * Mints an agent token (`lsh_…`) for an organisation, like the console's Tokens page does, and
 * prints it once. Only its SHA-256 is stored.
 *
 *   bun scripts/agent-token.ts acme "Demo laptop"
 */
import { createDatabase, loadRootEnv, newAgentToken, newId, schema } from "@leash/database";
import { eq } from "drizzle-orm";

loadRootEnv();
const [slug, name = "CLI token"] = process.argv.slice(2);
if (!slug) throw new Error('Usage: bun scripts/agent-token.ts <org-slug> ["token name"]');

const { db, sql } = createDatabase(undefined, 1);
const [org] = await db
  .select({ id: schema.organization.id, name: schema.organization.name })
  .from(schema.organization)
  .where(eq(schema.organization.slug, slug));
if (!org) throw new Error(`No organisation with slug ${slug}.`);
const { token, prefix, hash } = newAgentToken();
await db.insert(schema.agentToken).values({
  id: newId("tok"),
  organizationId: org.id,
  name,
  prefix,
  tokenHash: hash,
});
await sql.end();
console.log(token);
console.error(`Agent token "${name}" for ${org.name} (${org.id}). Shown once; store it now.`);
