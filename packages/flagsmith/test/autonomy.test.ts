import { afterEach, describe, expect, test } from "bun:test";
import { FlagsmithAdmin } from "../src/admin";
import { AUTONOMY, type ExperimentRow, ensureAutonomyExperiment } from "../src/autonomy";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Just enough Flagsmith for ensureAutonomyExperiment; records every write. */
function flagsmith(experiments: ExperimentRow[], rolloutStatus = 200) {
  const writes: { method: string; path: string; body: unknown }[] = [];
  const env = "/api/v1/environments/env_key";
  globalThis.fetch = (async (input: Request) => {
    const url = new URL(input.url);
    const route = `${input.method} ${url.pathname}`;
    const body = input.method === "GET" ? undefined : await input.json().catch(() => undefined);
    if (input.method !== "GET") writes.push({ method: input.method, path: url.pathname, body });
    const json = (data: unknown, status = 200) => Response.json(data, { status });
    switch (route) {
      case `GET ${env}/warehouse-connections/`:
        return json([{ id: 1, config: { source: "flagsmith_database" } }]);
      case "GET /api/v1/projects/1/features/":
        return json({ results: [{ id: 7, name: AUTONOMY.flag }] });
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
      case "GET /api/v1/projects/1/segments/":
        return json({ results: [{ id: 5, name: "trusted-agents" }] });
      case `GET ${env}/experiments/`:
        return json({ next: null, results: experiments });
      case `POST ${env}/experiments/`:
        return json({ id: 9, name: AUTONOMY.experimentName, status: "created", feature: 7 }, 201);
      case `PATCH ${env}/experiments/6/rollout/`:
        return json({}, rolloutStatus);
      case `POST ${env}/experiments/9/start/`:
        return json({});
      default:
        return json({ detail: `unexpected ${route}` }, 404);
    }
  }) as typeof fetch;
  const admin = new FlagsmithAdmin({
    apiUrl: "http://flagsmith.test",
    adminKey: "key",
    projectId: 1,
    environmentKey: "env_key",
  });
  return { admin, writes };
}

const trusted = { match: "any", segment_ids: [5] };
const running = (audience: unknown): ExperimentRow =>
  ({
    id: 6,
    name: AUTONOMY.experimentName,
    status: "running",
    feature: 7,
    experiment_rollout: { audience },
  }) as ExperimentRow;

describe("earned-autonomy experiment audience", () => {
  test("a new experiment only enrols trusted agents", async () => {
    const { admin, writes } = flagsmith([]);
    const result = await ensureAutonomyExperiment(admin);
    expect(result.trustedOnly).toBe(true);
    const create = writes.find((w) => w.path.endsWith("/experiments/"));
    expect(create?.body).toMatchObject({ experiment_rollout: { audience: trusted } });
  });

  test("a running experiment is narrowed once, and a refusal leaves it running as it was", async () => {
    const narrowed = flagsmith([running(null)]);
    expect((await ensureAutonomyExperiment(narrowed.admin)).trustedOnly).toBe(true);
    expect(narrowed.writes).toEqual([
      {
        method: "PATCH",
        path: "/api/v1/environments/env_key/experiments/6/rollout/",
        body: { audience: trusted },
      },
    ]);

    const already = flagsmith([running(trusted)]);
    expect((await ensureAutonomyExperiment(already.admin)).trustedOnly).toBe(true);
    expect(already.writes).toEqual([]);

    const refused = flagsmith([running(null)], 400);
    const result = await ensureAutonomyExperiment(refused.admin);
    expect(result).toMatchObject({ trustedOnly: false, experiment: { id: 6, status: "running" } });
  });
});
