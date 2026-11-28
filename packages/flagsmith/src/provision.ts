import { capabilityIds, KILL_SWITCH_FLAG } from "@leash/core";
import { FlagsmithAdmin, FlagsmithAdminError } from "./admin";
import { AUTONOMY, ensureAutonomyExperiment } from "./autonomy";
import { ensureEnvironmentWebhook, ensureHealthProvider } from "./health";
import { ensureLeashProject, TRUSTED_SEGMENT } from "./project";

/** One line of the onboarding checklist. Same shape as @leash/database's ChecklistItem. */
export interface ProvisionStep {
  id: string;
  label: string;
  status: "done" | "missing" | "error";
  detail?: string;
}

export interface ProvisionInput {
  /** Flagsmith base URL, e.g. https://api.flagsmith.com or http://localhost:8030. */
  apiUrl: string;
  /** Organisation API key (Organisation settings → API Keys), sent as `Api-Key`. */
  adminKey: string;
  /** Pick the Flagsmith organisation when the key can see several. */
  organisationId?: number;
  /** Where Flagsmith should send FLAG_UPDATED webhooks, and the HMAC secret it signs them with. */
  webhook?: { url: string; secret: string };
  /** Called as each step finishes, for a live checklist. */
  onStep?: (step: ProvisionStep) => void;
}

export interface Provisioned {
  organisationId: number;
  projectId: number;
  environmentId: number;
  environmentKey: string;
  serverKey: string;
  healthWebhookUrl: string;
  experimentId: number;
  webhook: { url: string; secret: string; registered: boolean; error?: string } | null;
  dashboardUrl: string;
  checklist: ProvisionStep[];
}

export const PROJECT_NAME = "Leash";
export const ENVIRONMENT_NAME = "Agents";
const SERVER_KEY_NAME = "leash-gateway";

/** Plain REST with the org API key, for the calls that come before a project exists. */
function rest(apiUrl: string, adminKey: string) {
  const base = `${apiUrl.replace(/\/+$/, "")}/api/v1`;
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Api-Key ${adminKey}` },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    const data = text ? (JSON.parse(text) as unknown) : undefined;
    if (!response.ok) throw new FlagsmithAdminError(`${method} ${path}`, response.status, data);
    return data as T;
  };
}

const results = <T>(data: T[] | { results: T[] }) => (Array.isArray(data) ? data : data.results);

/**
 * Makes one Flagsmith organisation ready for Leash, with nothing but its org API key: project
 * "Leash", environment "Agents" (client traits off), a server-side key, the cap_* flags, the kill
 * switch, the trusted-agents segment (no standing permissions: shipping the experiment adds them),
 * the earned-autonomy experiment (started), the Feature Health provider and the signed webhook.
 * Idempotent: everything is looked up first, and flags a human has tuned are left alone.
 */
export async function provisionOrg(input: ProvisionInput): Promise<Provisioned> {
  const checklist: ProvisionStep[] = [];
  const step = (id: string, label: string, status: ProvisionStep["status"], detail?: string) => {
    const item: ProvisionStep = { id, label, status, ...(detail && { detail }) };
    checklist.push(item);
    input.onStep?.(item);
  };
  const call = rest(input.apiUrl, input.adminKey);

  let organisations: { id: number; name: string }[];
  try {
    organisations = results(
      await call<{ id: number; name: string }[] | { results: { id: number; name: string }[] }>(
        "GET",
        "/organisations/",
      ),
    );
  } catch (error) {
    step("key", "Organisation API key works", "error", describe(error));
    throw error;
  }
  const organisation =
    organisations.find((o) => o.id === input.organisationId) ??
    (input.organisationId === undefined && organisations.length === 1
      ? organisations[0]
      : undefined);
  if (!organisation) {
    const detail = `The key sees ${organisations.length} organisations; pick one.`;
    step("key", "Organisation API key works", "error", detail);
    throw new FlagsmithAdminError("pick organisation", 400, detail);
  }
  step("key", "Organisation API key works", "done", `Organisation "${organisation.name}"`);

  const projects = results(
    await call<{ id: number; name: string; organisation: number }[]>(
      "GET",
      `/projects/?organisation=${organisation.id}`,
    ),
  );
  const existingProject = projects.find(
    (p) => p.name === PROJECT_NAME && p.organisation === organisation.id,
  );
  const projectRef =
    existingProject ??
    (await call<{ id: number; name: string }>("POST", "/projects/", {
      name: PROJECT_NAME,
      organisation: organisation.id,
    }));
  step(
    "project",
    `Project "${PROJECT_NAME}"`,
    "done",
    `#${projectRef.id}${existingProject ? "" : ", created"}`,
  );

  type Environment = { id: number; name: string; api_key: string; allow_client_traits?: boolean };
  const environments = results(
    await call<Environment[]>("GET", `/environments/?project=${projectRef.id}`),
  );
  const environment =
    environments.find((e) => e.name === ENVIRONMENT_NAME) ??
    (await call<Environment>("POST", "/environments/", {
      name: ENVIRONMENT_NAME,
      project: projectRef.id,
    }));
  step("environment", `Environment "${ENVIRONMENT_NAME}"`, "done", environment.api_key);

  // A client-side key isn't secret: with client traits on, an agent holding it could set its own
  // `trust` and join trusted-agents. Only the gateway's server-side key sets traits.
  const lockTraits = environment.allow_client_traits !== false;
  if (lockTraits) {
    await call("PATCH", `/environments/${environment.api_key}/`, { allow_client_traits: false });
  }
  step(
    "client_traits",
    "Agents can't set their own traits",
    "done",
    lockTraits ? "client traits turned off" : "client traits already off",
  );

  const keys = results(
    await call<{ key: string; name: string; active: boolean }[]>(
      "GET",
      `/environments/${environment.api_key}/api-keys/`,
    ),
  );
  const serverKey =
    keys.find((k) => k.active && k.name === SERVER_KEY_NAME)?.key ??
    (
      await call<{ key: string }>("POST", `/environments/${environment.api_key}/api-keys/`, {
        name: SERVER_KEY_NAME,
      })
    ).key;
  step("server_key", "Server-side key for the gateway", "done", `${serverKey.slice(0, 8)}…`);

  const admin = new FlagsmithAdmin({
    apiUrl: input.apiUrl,
    adminKey: input.adminKey,
    projectId: projectRef.id,
    environmentKey: environment.api_key,
  });
  const report = await ensureLeashProject(admin, { trustedCapabilities: [] });
  const made = (name: string) => (report.created.includes(name) ? "created" : "already there");
  const capsCreated = report.created.filter((name) => name.startsWith("cap_")).length;
  step(
    "flags",
    `${capabilityIds.length} capability flags (off by default)`,
    "done",
    capsCreated ? `${capsCreated} created` : "already there",
  );
  step("kill_switch", `Kill switch ${KILL_SWITCH_FLAG}`, "done", made(KILL_SWITCH_FLAG));
  step(
    "segment",
    `Segment ${TRUSTED_SEGMENT} (trust ≥ 2)`,
    "done",
    made(`segment ${TRUSTED_SEGMENT}`),
  );

  const autonomy = await ensureAutonomyExperiment(admin);
  step(
    "autonomy_flag",
    `Experiment flag ${AUTONOMY.flag}`,
    "done",
    autonomy.flag.created ? "created" : "already there",
  );
  step(
    "metrics",
    "Metrics: human_interruptions, critical_attempts, tasks_completed",
    "done",
    autonomy.metrics.created.length
      ? `${autonomy.metrics.created.length} created`
      : "already there",
  );
  step(
    "experiment",
    `Experiment "${AUTONOMY.experimentName}"`,
    "done",
    `#${autonomy.experiment.id}, ${autonomy.experiment.status}, ${
      autonomy.trustedOnly ? `${TRUSTED_SEGMENT} only` : "every agent"
    }`,
  );

  const health = await ensureHealthProvider(admin);
  step("health", "Feature Health provider", "done", health.created ? "created" : "already there");

  let webhook: Provisioned["webhook"] = null;
  if (input.webhook) {
    try {
      const hook = await ensureEnvironmentWebhook(admin, input.webhook);
      webhook = { ...input.webhook, registered: true };
      step(
        "webhook",
        "Signed webhook to the Leash gateway",
        "done",
        hook.created ? "created" : "updated",
      );
    } catch (error) {
      // Not fatal: the gateway also polls the kill switch. Self-hosted Flagsmith refuses private
      // addresses unless the host is in SSRF_ALLOWED_HOSTS.
      webhook = { ...input.webhook, registered: false, error: describe(error) };
      step("webhook", "Signed webhook to the Leash gateway", "error", describe(error));
    }
  }

  return {
    organisationId: organisation.id,
    projectId: projectRef.id,
    environmentId: environment.id,
    environmentKey: environment.api_key,
    serverKey,
    healthWebhookUrl: health.webhookUrl,
    experimentId: autonomy.experiment.id,
    webhook,
    dashboardUrl: admin.urls.features(),
    checklist,
  };
}

function describe(error: unknown): string {
  if (error instanceof FlagsmithAdminError) {
    const detail = typeof error.detail === "string" ? error.detail : JSON.stringify(error.detail);
    return `Flagsmith said ${error.status}: ${detail}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Dev only: on a local self-hosted Flagsmith, signs in as (or signs up) the admin user, makes sure
 * the named organisation exists and mints an organisation API key for it. Each Leash org gets its
 * own Flagsmith organisation, so two Leash orgs never share flags.
 */
export async function mintLocalOrgKey(input: {
  apiUrl: string;
  email: string;
  password: string;
  organisationName: string;
}): Promise<{ organisationId: number; adminKey: string }> {
  const base = `${input.apiUrl.replace(/\/+$/, "")}/api/v1`;
  let authorization = "";
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(authorization && { authorization }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new FlagsmithAdminError(`${method} ${path}`, response.status, text.slice(0, 300));
    }
    return (text ? JSON.parse(text) : undefined) as T;
  };
  await call("POST", "/auth/users/", {
    email: input.email,
    password: input.password,
    re_password: input.password,
    first_name: "Leash",
    last_name: "Admin",
    sign_up_type: "NO_INVITE",
  }).catch(() => undefined);
  const { key } = await call<{ key: string }>("POST", "/auth/login/", {
    email: input.email,
    password: input.password,
  });
  authorization = `Token ${key}`;
  const organisations = results(
    await call<{ id: number; name: string }[] | { results: { id: number; name: string }[] }>(
      "GET",
      "/organisations/",
    ),
  );
  const organisation =
    organisations.find((o) => o.name === input.organisationName) ??
    (await call<{ id: number; name: string }>("POST", "/organisations/", {
      name: input.organisationName,
    }));
  const minted = await call<{ key: string }>(
    "POST",
    `/organisations/${organisation.id}/master-api-keys/`,
    { name: "leash", is_admin: true },
  );
  return { organisationId: organisation.id, adminKey: minted.key };
}
