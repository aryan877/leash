import { afterEach, describe, expect, test } from "bun:test";
import { capabilityIds, flagFor, KILL_SWITCH_FLAG } from "@leash/core";
import { AUTONOMY } from "../src/autonomy";
import { provisionOrg } from "../src/provision";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/**
 * A Flagsmith organisation Leash provisioned before `leash_tamper` existed: every other cap_*
 * flag, the kill switch, the segment and a running experiment, with client traits still on.
 */
function olderOrg() {
  const writes: { method: string; path: string; body: unknown }[] = [];
  const features = [
    ...capabilityIds.filter((id) => id !== "leash_tamper").map((id) => flagFor(id) as string),
    KILL_SWITCH_FLAG,
  ].map((name, i) => ({ id: 100 + i, name }));
  features.push({ id: 7, name: AUTONOMY.flag });
  const agents = { id: 3, name: "Agents", api_key: "env_key", allow_client_traits: true };
  const env = "/api/v1/environments/env_key";
  globalThis.fetch = (async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname}`;
    const body = request.method === "GET" ? undefined : await request.json().catch(() => undefined);
    if (request.method !== "GET") writes.push({ method: request.method, path: url.pathname, body });
    const json = (data: unknown, status = 200) => Response.json(data, { status });
    switch (route) {
      case "GET /api/v1/organisations/":
        return json([{ id: 1, name: "Acme" }]);
      case "GET /api/v1/projects/":
        return json([{ id: 1, name: "Leash", organisation: 1 }]);
      case "GET /api/v1/environments/":
        return json([agents]);
      case `PATCH ${env}/`:
        Object.assign(agents, body);
        return json(agents);
      case `GET ${env}/api-keys/`:
        return json([{ key: "ser.server", name: "leash-gateway", active: true }]);
      case "GET /api/v1/projects/1/features/": {
        const search = url.searchParams.get("search") ?? "";
        return json({ results: features.filter((f) => f.name.includes(search)) });
      }
      case "POST /api/v1/projects/1/features/": {
        const created = { id: 200 + features.length, name: (body as { name: string }).name };
        features.push(created);
        return json(created, 201);
      }
      case "GET /api/v1/projects/1/segments/":
        return json({ results: [{ id: 5, name: "trusted-agents" }] });
      case `GET ${env}/warehouse-connections/`:
        return json([{ id: 1, config: { source: "flagsmith_database" } }]);
      case "GET /api/v1/projects/1/features/7/mv-options/":
        return json([{ id: 70, key: AUTONOMY.treatment }]);
      case `GET ${env}/experiment-metrics/`:
        return json({
          results: AUTONOMY.metrics.map((m, i) => ({
            id: i + 1,
            name: m.event,
            aggregation: m.aggregation,
            direction: m.direction,
            definition: { event: m.event },
          })),
        });
      case `GET ${env}/experiments/`:
        return json({
          next: null,
          results: [
            {
              id: 6,
              name: AUTONOMY.experimentName,
              status: "running",
              feature: 7,
              experiment_rollout: { audience: { match: "any", segment_ids: [5] } },
            },
          ],
        });
      case "GET /api/v1/projects/1/feature-health/providers/":
        return json([{ name: "Webhook", webhook_url: "http://flagsmith.test/health/x" }]);
      default:
        return json({ detail: `unexpected ${route}` }, 404);
    }
  }) as typeof fetch;
  return { writes };
}

const connect = () => provisionOrg({ apiUrl: "http://flagsmith.test", adminKey: "key" });

describe("re-running Connect on an existing organisation", () => {
  test("adds cap_leash_tamper (off, Block, 10 min) and turns client traits off, once", async () => {
    const { writes } = olderOrg();
    const first = await connect();
    expect(writes).toEqual([
      {
        method: "PATCH",
        path: "/api/v1/environments/env_key/",
        body: { allow_client_traits: false },
      },
      {
        method: "POST",
        path: "/api/v1/projects/1/features/",
        body: expect.objectContaining({
          name: "cap_leash_tamper",
          type: "STANDARD",
          default_enabled: false,
          initial_value: '{"mode":"deny","maxGrantMinutes":10}',
        }),
      },
    ]);
    expect(first.checklist.find((s) => s.id === "client_traits")).toEqual({
      id: "client_traits",
      label: "Agents can't set their own traits",
      status: "done",
      detail: "client traits turned off",
    });
    expect(first.checklist.find((s) => s.id === "flags")).toEqual({
      id: "flags",
      label: `${capabilityIds.length} capability flags (off by default)`,
      status: "done",
      detail: "1 created",
    });

    writes.length = 0;
    const again = await connect();
    expect(writes).toEqual([]);
    expect(again.checklist.find((s) => s.id === "client_traits")?.detail).toBe(
      "client traits already off",
    );
    expect(again.checklist.find((s) => s.id === "flags")?.detail).toBe("already there");
  });
});
