import { createDatabase } from "@leash/database";
import { createApp } from "./app";
import { loadConfig, loadRootEnv } from "./config";
import { Tenants } from "./tenants";

loadRootEnv();
const config = loadConfig();
if (!config.databaseUrl) {
  throw new Error(
    "LEASH_DATABASE_URL is not set. Start Postgres (`docker compose -f infra/compose.yml up -d`) and add it to .env.local.",
  );
}

const { db, sql } = createDatabase(config.databaseUrl);
const tenants = new Tenants(db, {
  internalToken: config.internalToken,
  legacyToken: config.token,
  defaultOrgSlug: config.defaultOrgSlug,
  lockReads: config.lockReads,
  publicGatewayUrl: config.publicGatewayUrl,
  appUrl: config.appUrl,
  bundled: config.bundled,
  envFlagsmith: config.flagsmith,
  approvalTimeoutMs: config.approvalTimeoutSeconds * 1000,
});
const app = createApp(tenants, { consoleOrigins: config.consoleOrigins });

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  // Held decisions and SSE streams lift this per request.
  idleTimeout: 60,
  fetch: (request, server) => app.fetch(request, { server }),
});
tenants.start();

const defaultOrg = await tenants.defaultOrgId().catch(() => undefined);
const health = await tenants.health(defaultOrg);
console.log(
  `Leash gateway (multi-tenant) on http://${server.hostname}:${server.port} · Postgres ok · default org ${
    config.defaultOrgSlug ? `${config.defaultOrgSlug} (${defaultOrg ?? "not found"})` : "none"
  } · its Flagsmith ${health.flagsmith ? "reachable" : "unreachable or not connected"} · webhooks to ${config.publicGatewayUrl}/v1/flagsmith/webhook/:orgId`,
);

const shutdown = async () => {
  void server.stop(true);
  await Promise.race([tenants.stop(), Bun.sleep(2000)]).catch(() => undefined);
  await sql.end({ timeout: 2 }).catch(() => undefined);
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
