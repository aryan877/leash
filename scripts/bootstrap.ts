/**
 * Sets up Leash in the self-hosted Flagsmith and writes `.env.local` at the repo root.
 * Safe to re-run: everything is looked up before it is created, keys that still work are reused,
 * and flags a human has tuned are left alone.
 *
 *   bun scripts/bootstrap.ts
 */
import { resolve } from "node:path";
import { capabilityIds, KILL_SWITCH_FLAG } from "@leash/core";
import {
  AUTONOMY,
  ensureAutonomyExperiment,
  ensureEnvironmentWebhook,
  ensureHealthProvider,
  ensureLeashProject,
  experimentUrl,
  FlagsmithAdmin,
  FlagsmithAdminError,
  TRUSTED_SEGMENT,
} from "@leash/flagsmith";

const root = resolve(import.meta.dir, "..");
const envFile = resolve(root, ".env.local");
const flagsmithUrl = (process.env.FLAGSMITH_API_URL ?? "http://localhost:8010").replace(/\/+$/, "");
const admin = {
  email: process.env.FLAGSMITH_ADMIN_EMAIL ?? "admin@flagbearer.local",
  password: process.env.FLAGSMITH_ADMIN_PASSWORD ?? "Flagbearer-local-2026!",
};
const names = { organisation: "Leash Demo", project: "Leash", environment: "Agents" };
const serverKeyName = "leash-gateway";
const api = `${flagsmithUrl}/api/v1`;
let authorization = "";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(authorization && { authorization }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`${method} ${path} → ${response.status} ${await response.text()}`);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

const list = async <T>(path: string) => {
  const data = await call<T[] | { results: T[] }>("GET", path);
  return Array.isArray(data) ? data : data.results;
};

async function waitForFlagsmith() {
  for (let attempt = 0; attempt < 30; attempt++) {
    const ok = await fetch(`${flagsmithUrl}/health/liveness/`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return;
    await Bun.sleep(2000);
  }
  throw new Error(`Flagsmith is not answering at ${flagsmithUrl}.`);
}

async function signIn() {
  // Creates the admin on a brand-new instance; fails harmlessly when it already exists.
  await call("POST", "/auth/users/", {
    ...admin,
    re_password: admin.password,
    first_name: "Leash",
    last_name: "Admin",
    sign_up_type: "NO_INVITE",
  }).catch(() => undefined);
  const { key } = await call<{ key: string }>("POST", "/auth/login/", admin);
  authorization = `Token ${key}`;
}

function readEnvFile(text: string) {
  const values = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values.set(match[1] as string, match[2] as string);
  }
  return values;
}

await waitForFlagsmith();
await signIn();
const previous = readEnvFile(
  await Bun.file(envFile)
    .text()
    .catch(() => ""),
);

const organisation =
  (await list<{ id: number; name: string }>("/organisations/")).find(
    (org) => org.name === names.organisation,
  ) ??
  (await call<{ id: number; name: string }>("POST", "/organisations/", {
    name: names.organisation,
  }));

const project =
  (
    await list<{ id: number; name: string; organisation: number }>(
      `/projects/?organisation=${organisation.id}`,
    )
  ).find((p) => p.name === names.project && p.organisation === organisation.id) ??
  (await call<{ id: number; name: string }>("POST", "/projects/", {
    name: names.project,
    organisation: organisation.id,
  }));

const environment =
  (
    await list<{ id: number; name: string; api_key: string }>(
      `/environments/?project=${project.id}`,
    )
  ).find((e) => e.name === names.environment) ??
  (await call<{ id: number; name: string; api_key: string }>("POST", "/environments/", {
    name: names.environment,
    project: project.id,
  }));

// Flagsmith only shows an organisation API key once, so reuse the previous run's key while it
// still reaches this project; otherwise mint a new one.
const previousAdminKey = previous.get("FLAGSMITH_ADMIN_KEY");
const previousAdminKeyWorks =
  previousAdminKey !== undefined &&
  (await fetch(`${api}/projects/${project.id}/`, {
    headers: { authorization: `Api-Key ${previousAdminKey}` },
  }).then(
    (r) => r.ok,
    () => false,
  ));
const adminKey = previousAdminKeyWorks
  ? (previousAdminKey as string)
  : (
      await call<{ key: string }>("POST", `/organisations/${organisation.id}/master-api-keys/`, {
        name: "leash",
        is_admin: true,
      })
    ).key;

// The gateway evaluates with a server-side key.
const serverKeys = await list<{ key: string; name: string; active: boolean }>(
  `/environments/${environment.api_key}/api-keys/`,
);
const serverKey =
  serverKeys.find((k) => k.active && k.key === previous.get("FLAGSMITH_SERVER_KEY"))?.key ??
  serverKeys.find((k) => k.active && k.name === serverKeyName)?.key ??
  (
    await call<{ key: string }>("POST", `/environments/${environment.api_key}/api-keys/`, {
      name: serverKeyName,
    })
  ).key;

const flagsmith = new FlagsmithAdmin({
  apiUrl: flagsmithUrl,
  adminKey,
  projectId: project.id,
  environmentKey: environment.api_key,
});
const report = await ensureLeashProject(flagsmith);

// Earned autonomy: warehouse, multivariate flag, metrics, and a running 50/50 experiment.
const autonomy = await ensureAutonomyExperiment(flagsmith);
if (autonomy.flag.created) report.created.push(AUTONOMY.flag);
if (autonomy.created) report.created.push(`experiment "${AUTONOMY.experimentName}"`);
report.created.push(...autonomy.metrics.created.map((name) => `metric ${name}`));

// Feature Health: the gateway posts guardrail trips to this provider's webhook.
const health = await ensureHealthProvider(flagsmith);
if (health.created) report.created.push("feature health provider");

const random = (prefix: string) =>
  `${prefix}${Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url")}`;
const randomToken = () => random("leash_");

// Flagsmith calls the gateway on every flag change. Its containers reach the Mac's loopback
// through host.docker.internal, so the gateway can stay bound to 127.0.0.1.
const gatewayUrl = previous.get("LEASH_GATEWAY_URL") || "http://127.0.0.1:8788";
const webhookUrl =
  process.env.LEASH_WEBHOOK_URL ||
  previous.get("LEASH_WEBHOOK_URL") ||
  `http://host.docker.internal:${new URL(gatewayUrl).port || "8788"}/v1/flagsmith/webhook`;
const webhookSecret = previous.get("LEASH_WEBHOOK_SECRET") || random("whsec_");
let webhookNote = `${webhookUrl} (signed)`;
try {
  const webhook = await ensureEnvironmentWebhook(flagsmith, {
    url: webhookUrl,
    secret: webhookSecret,
  });
  if (webhook.created) report.created.push(`webhook ${webhookUrl}`);
} catch (error) {
  // Flagsmith refuses webhook URLs that resolve to private addresses (SSRF protection) unless the
  // host is listed in its SSRF_ALLOWED_HOSTS setting. The gateway still polls the kill switch.
  if (!(error instanceof FlagsmithAdminError) || error.status !== 400) throw error;
  const host = new URL(webhookUrl).hostname;
  webhookNote = `NOT REGISTERED: Flagsmith refused ${webhookUrl} (${JSON.stringify(error.detail)}).
                Add SSRF_ALLOWED_HOSTS=${host} to the Flagsmith api and task-processor containers,
                or set LEASH_WEBHOOK_URL to a public tunnel, then re-run bootstrap.`;
}
// Flagsmith-derived values are always refreshed; Leash settings keep any value already chosen.
const owned: Record<string, string> = {
  FLAGSMITH_API_URL: flagsmithUrl,
  FLAGSMITH_ADMIN_KEY: adminKey,
  FLAGSMITH_PROJECT_ID: String(project.id),
  FLAGSMITH_ENVIRONMENT_KEY: environment.api_key,
  FLAGSMITH_SERVER_KEY: serverKey,
  FLAGSMITH_HEALTH_WEBHOOK_URL: health.webhookUrl,
  LEASH_TOKEN: previous.get("LEASH_TOKEN") || randomToken(),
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

const created = report.created.length ? report.created.join(", ") : "nothing new";
console.log(`Leash is set up in Flagsmith.
  Dashboard     ${flagsmith.urls.features()}
  Login         ${admin.email} / ${admin.password}
  Organisation  ${organisation.name} (#${organisation.id})
  Project       ${project.name} (#${project.id})
  Environment   ${environment.name} (client key ${environment.api_key})
  Flags         ${capabilityIds.length} cap_* flags, ${KILL_SWITCH_FLAG}, segment ${TRUSTED_SEGMENT}
  Experiment    ${experimentUrl(flagsmith, autonomy.experiment.id)} (${autonomy.experiment.status})
  Webhook       ${webhookNote}
  Created       ${created}
  Wrote         ${envFile}`);
