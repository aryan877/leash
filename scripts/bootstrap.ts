/**
 * Sets up a local self-hosted Flagsmith for Leash and writes the env file the gateway reads.
 * A thin CLI over `provisionOrg()` from @leash/flagsmith (the gateway's connect endpoint runs the
 * same code per organisation). Safe to re-run: keys that still work are reused and nothing a human
 * tuned in Flagsmith is reset.
 *
 *   bun scripts/bootstrap.ts
 *   FLAGSMITH_API_URL=http://localhost:8030 LEASH_ENV_FILE=/tmp/leash.env bun scripts/bootstrap.ts
 */
import { resolve } from "node:path";
import { capabilityIds, KILL_SWITCH_FLAG } from "@leash/core";
import { experimentUrl, FlagsmithAdmin, mintLocalOrgKey, provisionOrg } from "@leash/flagsmith";

const root = resolve(import.meta.dir, "..");
const envFile = resolve(root, process.env.LEASH_ENV_FILE ?? ".env.local");

function readEnvFile(text: string) {
  const values = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values.set(match[1] as string, match[2] as string);
  }
  return values;
}
const previous = readEnvFile(
  await Bun.file(envFile)
    .text()
    .catch(() => ""),
);

const flagsmithUrl = (
  process.env.FLAGSMITH_API_URL ??
  previous.get("FLAGSMITH_API_URL") ??
  "http://localhost:8010"
).replace(/\/+$/, "");
const login = {
  email: process.env.FLAGSMITH_ADMIN_EMAIL ?? "admin@flagbearer.local",
  password: process.env.FLAGSMITH_ADMIN_PASSWORD ?? "Flagbearer-local-2026!",
};
const organisationName = process.env.FLAGSMITH_ORGANISATION ?? "Leash Demo";

for (let attempt = 0; ; attempt++) {
  const up = await fetch(`${flagsmithUrl}/health/liveness/`).then(
    (r) => r.ok,
    () => false,
  );
  if (up) break;
  if (attempt >= 45) throw new Error(`Flagsmith is not answering at ${flagsmithUrl}.`);
  await Bun.sleep(2000);
}

// Flagsmith shows an organisation API key only once: reuse the previous run's while it works.
const previousKey = previous.get("FLAGSMITH_ADMIN_KEY");
const previousKeyWorks =
  previousKey !== undefined &&
  previous.get("FLAGSMITH_API_URL")?.replace(/\/+$/, "") === flagsmithUrl &&
  (await fetch(`${flagsmithUrl}/api/v1/organisations/`, {
    headers: { authorization: `Api-Key ${previousKey}` },
  }).then(
    (r) => r.ok,
    () => false,
  ));
const adminKey = previousKeyWorks
  ? (previousKey as string)
  : (await mintLocalOrgKey({ apiUrl: flagsmithUrl, ...login, organisationName })).adminKey;

const random = (prefix: string) =>
  `${prefix}${Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url")}`;
const gatewayUrl = previous.get("LEASH_GATEWAY_URL") || "http://127.0.0.1:8788";
// Flagsmith's containers reach the Mac's loopback through host.docker.internal.
const webhookUrl =
  process.env.LEASH_WEBHOOK_URL ||
  previous.get("LEASH_WEBHOOK_URL") ||
  `http://host.docker.internal:${new URL(gatewayUrl).port || "8788"}/v1/flagsmith/webhook`;
const webhookSecret = previous.get("LEASH_WEBHOOK_SECRET") || random("whsec_");

console.log(`Provisioning Leash in Flagsmith at ${flagsmithUrl}`);
const result = await provisionOrg({
  apiUrl: flagsmithUrl,
  adminKey,
  webhook: { url: webhookUrl, secret: webhookSecret },
  onStep: (step) =>
    console.log(
      `  ${step.status === "done" ? "✓" : "✗"} ${step.label}${step.detail ? ` · ${step.detail}` : ""}`,
    ),
});

// Flagsmith-derived values are always refreshed; Leash settings keep any value already chosen.
const owned: Record<string, string> = {
  FLAGSMITH_API_URL: flagsmithUrl,
  FLAGSMITH_ADMIN_KEY: adminKey,
  FLAGSMITH_PROJECT_ID: String(result.projectId),
  FLAGSMITH_ENVIRONMENT_KEY: result.environmentKey,
  FLAGSMITH_SERVER_KEY: result.serverKey,
  FLAGSMITH_HEALTH_WEBHOOK_URL: result.healthWebhookUrl,
  LEASH_TOKEN: previous.get("LEASH_TOKEN") || random("leash_"),
  LEASH_GATEWAY_URL: gatewayUrl,
  LEASH_WEBHOOK_URL: webhookUrl,
  LEASH_WEBHOOK_SECRET: webhookSecret,
  LEASH_APPROVAL_TIMEOUT_SECONDS: previous.get("LEASH_APPROVAL_TIMEOUT_SECONDS") || "120",
  LEASH_DB: previous.get("LEASH_DB") || ".leash/leash.sqlite",
};
const others = [...previous].filter(([key]) => !(key in owned));
await Bun.write(
  envFile,
  `${[...Object.entries(owned), ...others].map(([key, value]) => `${key}=${value}`).join("\n")}\n`,
);

const admin = new FlagsmithAdmin({
  apiUrl: flagsmithUrl,
  adminKey,
  projectId: result.projectId,
  environmentKey: result.environmentKey,
});
console.log(`
Leash is set up in Flagsmith.
  Dashboard     ${result.dashboardUrl}
  Login         ${login.email} / ${login.password}
  Flags         ${capabilityIds.length} cap_* flags, ${KILL_SWITCH_FLAG}, segment trusted-agents
  Experiment    ${experimentUrl(admin, result.experimentId)}
  Webhook       ${result.webhook?.registered ? `${webhookUrl} (signed)` : `NOT REGISTERED: ${result.webhook?.error}`}
  Wrote         ${envFile}`);
