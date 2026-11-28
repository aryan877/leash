/**
 * Reads one flag straight from an organisation's Flagsmith (Admin API), to check what Leash wrote:
 *   bun apps/console/scripts/flag-state.ts <org-slug> <flag>
 */
import { closeDatabase, db, decryptSecret, loadRootEnv, schema } from "@leash/database";
import { eq } from "drizzle-orm";

loadRootEnv();
const [slug, flag] = process.argv.slice(2);
if (!slug || !flag) throw new Error("usage: flag-state.ts <org-slug> <flag>");

const [row] = await db
  .select({ connection: schema.flagsmithConnection })
  .from(schema.organization)
  .innerJoin(
    schema.flagsmithConnection,
    eq(schema.flagsmithConnection.organizationId, schema.organization.id),
  )
  .where(eq(schema.organization.slug, slug));
await closeDatabase();
if (!row?.connection.projectId || !row.connection.environmentKey) {
  throw new Error(`${slug} isn't connected to Flagsmith.`);
}
const { apiUrl, projectId, environmentKey } = row.connection;
const key = row.connection.adminKey.startsWith("v1.")
  ? decryptSecret(row.connection.adminKey)
  : row.connection.adminKey;
const get = async (path: string) => {
  const res = await fetch(`${apiUrl.replace(/\/+$/, "")}/api/v1${path}`, {
    headers: { Authorization: `Api-Key ${key}` },
  });
  if (!res.ok) throw new Error(`Flagsmith ${res.status} for ${path}`);
  return (await res.json()) as { results: Record<string, unknown>[] };
};
const feature = (await get(`/projects/${projectId}/features/?search=${flag}`)).results.find(
  (f) => f.name === flag,
);
if (!feature) throw new Error(`${flag} isn't in project ${projectId}.`);
const state = (
  await get(`/environments/${environmentKey}/featurestates/?feature=${feature.id}`)
).results.find((s) => !s.identity && !s.feature_segment);
console.log(
  JSON.stringify({
    flagsmith: apiUrl,
    project: projectId,
    environment: environmentKey,
    flag,
    enabled: state?.enabled,
    value: state?.feature_state_value,
  }),
);
