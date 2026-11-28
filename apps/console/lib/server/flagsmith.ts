import { capabilityIds, KILL_SWITCH_FLAG } from "@leash/core";
import type { ChecklistItem } from "@leash/database";

export interface FlagsmithProbe {
  checklist: ChecklistItem[];
  projectId: number | null;
  environmentKey: string | null;
  serverKey: string | null;
  healthWebhookUrl: string | null;
  ok: boolean;
  error: string | null;
}

type Page<T> = { results?: T[] } | T[];
const rows = <T>(body: Page<T>): T[] => (Array.isArray(body) ? body : (body.results ?? []));

/**
 * Checks a Flagsmith instance for everything Leash needs, one real API call per step, yielding
 * each result as it lands so the onboarding checklist fills in live. Creating what's missing is
 * the gateway's per-org provisioning (packages/flagsmith); this only reads.
 */
export async function* probeFlagsmith(
  apiUrl: string,
  adminKey: string,
): AsyncGenerator<ChecklistItem, FlagsmithProbe> {
  const base = apiUrl.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
  const get = async <T>(path: string): Promise<T> => {
    const res = await fetch(`${base}/api/v1${path}`, {
      headers: { Authorization: `Api-Key ${adminKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403)
      throw new Error("Flagsmith rejected this API key.");
    if (!res.ok) throw new Error(`Flagsmith answered ${res.status} for ${path}.`);
    return (await res.json()) as T;
  };
  const result: FlagsmithProbe = {
    checklist: [],
    projectId: null,
    environmentKey: null,
    serverKey: null,
    healthWebhookUrl: null,
    ok: false,
    error: null,
  };
  const push = (item: ChecklistItem) => {
    result.checklist.push(item);
    return item;
  };

  try {
    const orgs = rows(await get<Page<{ id: number; name: string }>>("/organisations/"));
    yield push({
      id: "api",
      label: "Reach Flagsmith with this organisation key",
      status: orgs.length ? "done" : "error",
      detail: orgs.length
        ? orgs.map((o) => o.name).join(", ")
        : "The key can't see any organisation.",
    });
    if (!orgs.length) throw new Error("The key can't see any Flagsmith organisation.");

    const projects = rows(await get<Page<{ id: number; name: string }>>("/projects/"));
    const project = projects.find((p) => p.name === "Leash");
    yield push({
      id: "project",
      label: "Project “Leash”",
      status: project ? "done" : "missing",
      detail: project ? `id ${project.id}` : "Created by provisioning",
    });
    if (!project) return result;
    result.projectId = project.id;

    const envs = rows(
      await get<Page<{ api_key: string; name: string }>>(`/environments/?project=${project.id}`),
    );
    const env = envs.find((e) => e.name === "Agents");
    yield push({
      id: "environment",
      label: "Environment “Agents”",
      status: env ? "done" : "missing",
      detail: env ? env.api_key : "Created by provisioning",
    });
    result.environmentKey = env?.api_key ?? null;

    const features = rows(
      await get<Page<{ name: string }>>(`/projects/${project.id}/features/?page_size=200`),
    ).map((f) => f.name);
    const caps = capabilityIds.filter((id) => features.includes(`cap_${id}`));
    yield push({
      id: "flags",
      label: "Capability flags cap_*",
      status: caps.length === capabilityIds.length ? "done" : "missing",
      detail: `${caps.length} of ${capabilityIds.length}`,
    });
    yield push({
      id: "kill",
      label: `Kill switch ${KILL_SWITCH_FLAG}`,
      status: features.includes(KILL_SWITCH_FLAG) ? "done" : "missing",
    });
    const autonomy = features.find((f) => f.startsWith("autonomy_"));
    yield push({
      id: "autonomy",
      label: "Earned-autonomy flag",
      status: autonomy ? "done" : "missing",
      detail: autonomy,
    });

    const segments = rows(
      await get<Page<{ name: string }>>(`/projects/${project.id}/segments/?q=trusted-agents`),
    );
    yield push({
      id: "segment",
      label: "Segment trusted-agents",
      status: segments.some((s) => s.name === "trusted-agents") ? "done" : "missing",
    });

    if (env) {
      const keys = rows(
        await get<Page<{ key: string; active: boolean }>>(`/environments/${env.api_key}/api-keys/`),
      ).filter((k) => k.active !== false);
      result.serverKey = keys[0]?.key ?? null;
      yield push({
        id: "server-key",
        label: "Server-side environment key",
        status: keys.length ? "done" : "missing",
        detail: keys[0] ? `${keys[0].key.slice(0, 8)}…` : undefined,
      });
    }

    const providers = rows(
      await get<Page<{ name: string; webhook_url?: string }>>(
        `/projects/${project.id}/feature-health/providers/`,
      ),
    );
    result.healthWebhookUrl = providers[0]?.webhook_url ?? null;
    yield push({
      id: "health",
      label: "Feature Health provider",
      status: providers.length ? "done" : "missing",
      detail: providers[0]?.name,
    });

    if (env) {
      const hooks = rows(
        await get<Page<{ url: string; enabled: boolean }>>(
          `/environments/${env.api_key}/webhooks/`,
        ),
      );
      yield push({
        id: "webhook",
        label: "Webhook to the Leash gateway",
        status: hooks.some((h) => h.enabled) ? "done" : "missing",
        detail: hooks[0]?.url ?? "Created by provisioning",
      });
    }
    result.ok = Boolean(project && env);
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
    yield push({
      id: "error",
      label: "Couldn't finish the check",
      status: "error",
      detail: result.error,
    });
  }
  return result;
}

/** The bundled local Flagsmith from scripts/bootstrap.ts, offered only outside production. */
export function bundledFlagsmith() {
  const { FLAGSMITH_API_URL: apiUrl, FLAGSMITH_ADMIN_KEY: adminKey } = process.env;
  if (process.env.NODE_ENV === "production" && !process.env.LEASH_ALLOW_BUNDLED_FLAGSMITH)
    return null;
  return apiUrl && adminKey ? { apiUrl, adminKey } : null;
}
