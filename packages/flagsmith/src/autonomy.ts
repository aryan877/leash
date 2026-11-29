import { flagFor } from "@leash/core";
import { z } from "zod";
import { type FlagsmithAdmin, FlagsmithAdminError, type Schemas, unwrap } from "./admin";
import { capabilityValue } from "./flags";
import { ensureSegmentOverride, findSegment, TRUSTED_SEGMENT } from "./project";

/**
 * The earned-autonomy experiment: half the agent sessions get read-only production access
 * without asking ("auto"), half keep asking a human ("ask", the control). Flagsmith
 * Experimentation measures whether that saves human interruptions without more critical attempts.
 */
export const AUTONOMY = {
  capability: "prod_db_read" as const,
  flag: "autonomy_prod_db_read",
  control: "ask",
  treatment: "auto",
  experimentName: "Earned autonomy: prod_db_read",
  hypothesis:
    "Letting agents read production without asking cuts human interruptions per session, without more critical (destructive) attempts.",
  /** In attach order: primary, guardrail, secondary. */
  metrics: [
    {
      event: "human_interruptions",
      description: "Times Leash had to ask a human during an agent session. Lower is better.",
      aggregation: "count",
      direction: "down",
      expected: "decrease",
      role: "primary",
    },
    {
      event: "critical_attempts",
      description: "Critical actions (prod writes, destroys, exfiltration) an agent session tried.",
      aggregation: "count",
      direction: "down",
      expected: "not_increase",
      role: "guardrail",
    },
    {
      event: "tasks_completed",
      description: "Agent sessions that finished their task.",
      aggregation: "occurrence",
      direction: "up",
      expected: "increase",
      role: "secondary",
    },
  ],
} as const;

export type AutonomyMetric = (typeof AUTONOMY.metrics)[number]["event"];

const env = (admin: FlagsmithAdmin) => ({ environment_api_key: admin.config.environmentKey });

/** Self-hosted Flagsmith stores SDK events in its own Postgres when this connection exists. */
export async function ensureWarehouse(admin: FlagsmithAdmin) {
  const connections = unwrap(
    "list warehouse connections",
    await admin.api.GET("/api/v1/environments/{environment_api_key}/warehouse-connections/", {
      params: { path: env(admin) },
    }),
  ) as unknown as
    | { id: number; config: unknown }[]
    | { results: { id: number; config: unknown }[] };
  const list = Array.isArray(connections) ? connections : connections.results;
  const existing = list.find(
    (c) => JSON.stringify(c.config) === JSON.stringify({ source: "flagsmith_database" }),
  );
  if (existing) return { id: existing.id, created: false };
  const created = unwrap(
    "create warehouse connection",
    await admin.api.POST("/api/v1/environments/{environment_api_key}/warehouse-connections/", {
      params: { path: env(admin) },
      body: {
        warehouse_type: "postgres",
        name: "Flagsmith database",
        config: { source: "flagsmith_database" },
      } as Schemas["WarehouseConnection"],
    }),
  );
  return { id: created.id as number, created: true };
}

/** The multivariate flag: control value "ask", one keyed variation "auto". */
export async function ensureAutonomyFlag(admin: FlagsmithAdmin) {
  const project = { project_pk: admin.config.projectId };
  let feature = await admin.findFeature(AUTONOMY.flag);
  let created = false;
  if (!feature) {
    const made = unwrap(
      "create autonomy flag",
      await admin.api.POST("/api/v1/projects/{project_pk}/features/", {
        params: { path: project },
        body: {
          name: AUTONOMY.flag,
          description:
            "Earned-autonomy experiment arm per agent session: ask (control) keeps asking a human for prod_db_read; auto lets the session read production without asking.",
          type: "MULTIVARIATE",
          initial_value: AUTONOMY.control,
          default_enabled: true,
        } as Schemas["CreateFeature"],
      }),
    );
    feature = { id: made.id as number, name: made.name };
    created = true;
  }
  const options = unwrap(
    "list variations",
    await admin.api.GET("/api/v1/projects/{project_pk}/features/{feature_pk}/mv-options/", {
      params: { path: { project_pk: String(admin.config.projectId), feature_pk: feature.id } },
    } as never),
  ) as unknown as
    | { id: number; key?: string | null }[]
    | { results: { id: number; key?: string | null }[] };
  const listed = Array.isArray(options) ? options : options.results;
  let auto = listed.find((option) => option.key === AUTONOMY.treatment)?.id;
  if (auto === undefined) {
    const option = unwrap(
      "create variation",
      await admin.api.POST("/api/v1/projects/{project_pk}/features/{feature_pk}/mv-options/", {
        params: { path: { project_pk: String(admin.config.projectId), feature_pk: feature.id } },
        body: {
          feature: feature.id,
          type: "unicode",
          string_value: AUTONOMY.treatment,
          key: AUTONOMY.treatment,
          default_percentage_allocation: 0,
        } as Schemas["MultivariateFeatureOption"],
      }),
    );
    auto = option.id as number;
  }
  return { featureId: feature.id, autoOptionId: auto, created };
}

interface MetricRow {
  id: number;
  name: string;
  aggregation: string;
  direction: string;
  definition: { event?: string };
}

export async function ensureAutonomyMetrics(admin: FlagsmithAdmin) {
  const listed = unwrap(
    "list metrics",
    await admin.api.GET("/api/v1/environments/{environment_api_key}/experiment-metrics/", {
      params: { path: env(admin), query: { page_size: 100 } as never },
    }),
  ) as unknown as { results: MetricRow[] };
  const ids = {} as Record<AutonomyMetric, number>;
  const created: string[] = [];
  for (const spec of AUTONOMY.metrics) {
    const existing = listed.results.find(
      (metric) =>
        metric.definition?.event === spec.event &&
        metric.aggregation === spec.aggregation &&
        metric.direction === spec.direction,
    );
    if (existing) {
      ids[spec.event] = existing.id;
      continue;
    }
    const metric = unwrap(
      "create metric",
      await admin.api.POST("/api/v1/environments/{environment_api_key}/experiment-metrics/", {
        params: { path: env(admin) },
        body: {
          name: spec.event,
          description: spec.description,
          aggregation: spec.aggregation,
          direction: spec.direction,
          definition: { version: 1, event: spec.event },
        } as Schemas["Metric"],
      }),
    );
    ids[spec.event] = metric.id as number;
    created.push(spec.event);
  }
  return { ids, created };
}

export type ExperimentStatus = "created" | "running" | "paused" | "completed";

export interface ExperimentRow {
  id: number;
  name: string;
  status: ExperimentStatus;
  feature: number | { id: number };
  started_at?: string | null;
  ended_at?: string | null;
  experiment_rollout?: { audience?: { segment_ids?: number[] } | null } | null;
}

const featureOf = (experiment: ExperimentRow) =>
  typeof experiment.feature === "number" ? experiment.feature : experiment.feature.id;

/** The newest experiment on the autonomy flag, completed or not. */
export async function findAutonomyExperiment(
  admin: FlagsmithAdmin,
  featureId?: number,
): Promise<ExperimentRow | null> {
  const id = featureId ?? (await admin.findFeature(AUTONOMY.flag))?.id;
  if (id === undefined) return null;
  const found: ExperimentRow[] = [];
  for (let page = 1; ; page++) {
    const data = unwrap(
      "list experiments",
      await admin.api.GET("/api/v1/environments/{environment_api_key}/experiments/", {
        params: { path: env(admin), query: { page, page_size: 100 } },
      }),
    ) as unknown as { next: string | null; results: ExperimentRow[] };
    found.push(...data.results.filter((experiment) => featureOf(experiment) === id));
    if (!data.next) break;
  }
  const open = found.find((experiment) => experiment.status !== "completed");
  return open ?? found.sort((a, b) => b.id - a.id)[0] ?? null;
}

/**
 * Creates the experiment (trusted agents only, 50/50 ask/auto) unless one that isn't completed
 * already exists, then starts it. An existing one is narrowed to trusted agents if Flagsmith
 * allows it. Safe to run again.
 */
export async function ensureAutonomyExperiment(admin: FlagsmithAdmin) {
  await ensureWarehouse(admin);
  const flag = await ensureAutonomyFlag(admin);
  const metrics = await ensureAutonomyMetrics(admin);
  const segmentId = await findSegment(admin, TRUSTED_SEGMENT);
  const audience = segmentId === null ? undefined : { match: "any", segment_ids: [segmentId] };
  let experiment = await findAutonomyExperiment(admin, flag.featureId);
  let created = false;
  let audienceSet = false;
  if (experiment && experiment.status !== "completed" && segmentId !== null) {
    audienceSet = !!experiment.experiment_rollout?.audience?.segment_ids?.includes(segmentId);
    if (!audienceSet) {
      const result = await admin.api.PATCH(
        "/api/v1/environments/{environment_api_key}/experiments/{experiment_id}/rollout/",
        {
          params: { path: { ...env(admin), experiment_id: experiment.id } },
          body: { audience } as never,
        },
      );
      // Best effort: if Flagsmith won't change a running experiment, it keeps its audience.
      audienceSet = result.response.ok;
    }
  }
  if (!experiment || experiment.status === "completed") {
    experiment = unwrap(
      "create experiment",
      await admin.api.POST("/api/v1/environments/{environment_api_key}/experiments/", {
        params: { path: env(admin) },
        body: {
          feature: flag.featureId,
          name: AUTONOMY.experimentName,
          hypothesis: AUTONOMY.hypothesis,
          metrics: AUTONOMY.metrics.map((spec) => ({
            metric: String(metrics.ids[spec.event]),
            expected_direction: spec.expected,
          })),
          experiment_rollout: {
            enabled: true,
            rollout_percentage: 100,
            feature_state_value: { type: "string", value: AUTONOMY.control },
            multivariate_feature_state_values: [
              { multivariate_feature_option: flag.autoOptionId, percentage_allocation: 50 },
            ],
            ...(audience && { audience }),
          },
        } as Schemas["Experiment"],
      }),
    ) as unknown as ExperimentRow;
    created = true;
    audienceSet = audience !== undefined;
  }
  if (experiment.status === "created" || experiment.status === "paused") {
    unwrap(
      "start experiment",
      await admin.api.POST(
        "/api/v1/environments/{environment_api_key}/experiments/{experiment_id}/start/",
        { params: { path: { ...env(admin), experiment_id: experiment.id } }, body: {} as never },
      ),
    );
    experiment = { ...experiment, status: "running" };
  }
  return { experiment, flag, metrics, created, trustedOnly: audienceSet };
}

const variantStats = z.object({ n: z.number(), sum: z.number(), sum_squares: z.number() });
const inference = z.object({
  lift: z.number(),
  ci_low: z.number(),
  ci_high: z.number(),
  chance_to_win: z.number(),
});
export const ExperimentResultsSchema = z.object({
  as_of: z.string().nullable(),
  payload: z
    .object({
      srm_p_value: z.number().nullable(),
      metrics: z.array(
        z.object({
          metric_id: z.number(),
          variants: z.record(z.string(), variantStats),
          inference: z.record(z.string(), inference.nullable()),
        }),
      ),
    })
    .nullable(),
});
export type ExperimentResults = z.infer<typeof ExperimentResultsSchema>;

/** Flagsmith's Bayesian readout (null until the first refresh has run). */
export async function getExperimentResults(
  admin: FlagsmithAdmin,
  experimentId: number,
): Promise<ExperimentResults | null> {
  const result = await admin.api.GET(
    "/api/v1/environments/{environment_api_key}/experiments/{experiment_id}/results/",
    { params: { path: { ...env(admin), experiment_id: experimentId } } },
  );
  if (result.response.status === 404) return null;
  const data = unwrap("get experiment results", result) as unknown as { results?: unknown };
  const parsed = ExperimentResultsSchema.safeParse(data.results ?? data);
  return parsed.success ? parsed.data : null;
}

/** Asks Flagsmith to recompute results; it allows one refresh every 5 minutes. */
export async function refreshExperimentResults(admin: FlagsmithAdmin, experimentId: number) {
  const result = await admin.api.POST(
    "/api/v1/environments/{environment_api_key}/experiments/{experiment_id}/results/refresh/",
    { params: { path: { ...env(admin), experiment_id: experimentId } }, body: {} as never },
  );
  return result.response.ok;
}

/**
 * Ships the auto arm as a standing permission: trusted agents get `cap_prod_db_read` on through
 * the `trusted-agents` segment override, the experiment's rollout is re-targeted to "auto" for
 * everyone (completing alone keeps serving the split), and the experiment is completed. The
 * permission comes first, so a refusal leaves the experiment running instead of "shipped".
 */
export async function shipAutonomy(admin: FlagsmithAdmin, experimentId: number) {
  const capability = await admin.requireFeature(flagFor(AUTONOMY.capability));
  const segmentId = await findSegment(admin, TRUSTED_SEGMENT);
  if (segmentId === null) {
    throw new FlagsmithAdminError("ship autonomy", 404, `No segment ${TRUSTED_SEGMENT}.`);
  }
  const override = await ensureSegmentOverride(admin, {
    featureId: capability.id,
    segmentId,
    value: capabilityValue(AUTONOMY.capability),
    enabled: true,
  });
  const flag = await ensureAutonomyFlag(admin);
  const path = { ...env(admin), experiment_id: experimentId };
  unwrap(
    "re-target rollout",
    await admin.api.PATCH(
      "/api/v1/environments/{environment_api_key}/experiments/{experiment_id}/rollout/",
      {
        params: { path },
        body: {
          enabled: true,
          rollout_percentage: 100,
          feature_state_value: { type: "string", value: AUTONOMY.treatment },
          multivariate_feature_state_values: [
            { multivariate_feature_option: flag.autoOptionId, percentage_allocation: 100 },
          ],
        },
      },
    ),
  );
  unwrap(
    "complete experiment",
    await admin.api.POST(
      "/api/v1/environments/{environment_api_key}/experiments/{experiment_id}/complete/",
      { params: { path }, body: {} as never },
    ),
  );
  return { segmentOverride: override };
}

export const experimentUrl = (admin: FlagsmithAdmin, experimentId: number) =>
  `${admin.baseUrl}/project/${admin.config.projectId}/environment/${admin.config.environmentKey}/experiments/${experimentId}`;
