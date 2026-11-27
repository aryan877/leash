import { LeashDb } from "@leash/db";
import { FlagsmithAdmin, LeashFlags } from "@leash/flagsmith";
import { createApp } from "./app";
import { loadConfig, loadRootEnv } from "./config";
import { adminControl } from "./flagsmith";
import { LeashService } from "./service";

loadRootEnv();
const config = loadConfig();

const db = new LeashDb(config.dbPath);
const flags = new LeashFlags({
  apiUrl: config.flagsmith.apiUrl,
  environmentKey: config.flagsmith.serverKey,
  requestTimeoutSeconds: 1.5,
});
const admin = new FlagsmithAdmin({
  apiUrl: config.flagsmith.apiUrl,
  adminKey: config.flagsmith.adminKey,
  projectId: config.flagsmith.projectId,
  environmentKey: config.flagsmith.environmentKey,
});
const service = new LeashService({
  db,
  flags,
  control: adminControl(admin),
  approvalTimeoutMs: config.approvalTimeoutSeconds * 1000,
});
const app = createApp(service, { token: config.token, consoleOrigins: config.consoleOrigins });

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  // Held decisions and SSE streams lift this per request.
  idleTimeout: 60,
  fetch: (request, server) => app.fetch(request, { server }),
});
service.start();

const flagsmithUp = await flags.ping();
console.log(
  `Leash gateway on http://${server.hostname}:${server.port} · Flagsmith ${flagsmithUp ? "reachable" : "UNREACHABLE (failing closed)"} at ${config.flagsmith.apiUrl} · db ${config.dbPath}`,
);

const shutdown = () => {
  service.stop();
  void server.stop(true);
  db.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
