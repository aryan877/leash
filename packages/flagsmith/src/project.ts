import { type CapabilityId, capabilities, capabilityIds, KILL_SWITCH_FLAG } from "@leash/core";
import { type FlagsmithAdmin, type Schemas, unwrap } from "./admin";
import { capabilityValue } from "./flags";

export const TRUSTED_SEGMENT = "trusted-agents";
/** Capabilities the trusted segment turns on without asking. */
export const trustedCapabilities: CapabilityId[] = ["prod_db_read"];

export interface ProvisionReport {
  created: string[];
  existing: string[];
}

async function ensureFeature(
  admin: FlagsmithAdmin,
  input: { name: string; description: string; initialValue: string },
  report: ProvisionReport,
) {
  const existing = await admin.findFeature(input.name);
  if (existing) {
    // Never reset a feature a human may have tuned in the dashboard.
    report.existing.push(input.name);
    return existing;
  }
  const created = unwrap(
    "create feature",
    await admin.api.POST("/api/v1/projects/{project_pk}/features/", {
      params: { path: { project_pk: admin.config.projectId } },
      body: {
        name: input.name,
        description: input.description,
        type: "STANDARD",
        default_enabled: false,
        initial_value: input.initialValue,
      } as Schemas["CreateFeature"],
    }),
  );
  report.created.push(input.name);
  return { id: created.id as number, name: created.name };
}

async function ensureSegment(admin: FlagsmithAdmin, report: ProvisionReport) {
  const project = { project_pk: admin.config.projectId };
  const listed = unwrap(
    "list segments",
    await admin.api.GET("/api/v1/projects/{project_pk}/segments/", {
      params: { path: project, query: { q: TRUSTED_SEGMENT, page_size: 100 } },
    }),
  );
  const existing = listed.results.find((segment) => segment.name === TRUSTED_SEGMENT);
  if (existing) {
    report.existing.push(`segment ${TRUSTED_SEGMENT}`);
    return existing.id as number;
  }
  const created = unwrap(
    "create segment",
    await admin.api.POST("/api/v1/projects/{project_pk}/segments/", {
      params: { path: project },
      body: {
        name: TRUSTED_SEGMENT,
        description: "Agents with a `trust` trait of 2 or more get standing read access.",
        rules: [
          {
            type: "ALL",
            rules: [
              {
                type: "ANY",
                conditions: [{ operator: "GREATER_THAN_INCLUSIVE", property: "trust", value: "2" }],
              },
            ],
          },
        ],
      } as Schemas["Segment"],
    }),
  );
  report.created.push(`segment ${TRUSTED_SEGMENT}`);
  return created.id as number;
}

async function ensureSegmentOverride(
  admin: FlagsmithAdmin,
  input: { featureId: number; segmentId: number; value: string; label: string },
  report: ProvisionReport,
) {
  const environment = await admin.getEnvironmentId();
  const bindings = unwrap(
    "list segment overrides",
    await admin.api.GET("/api/v1/features/feature-segments/", {
      params: { query: { environment, feature: input.featureId } as never },
    }),
  ) as unknown as { results: { segment: number }[] };
  if (bindings.results.some((binding) => binding.segment === input.segmentId)) {
    report.existing.push(input.label);
    return;
  }
  unwrap(
    "create segment override",
    await admin.api.POST(
      "/api/v1/environments/{environment_api_key}/features/{feature_pk}/create-segment-override/",
      {
        params: {
          path: {
            environment_api_key: admin.config.environmentKey,
            feature_pk: input.featureId,
          },
        },
        body: {
          enabled: true,
          feature_segment: { segment: input.segmentId },
          feature_state_value: { type: "unicode", string_value: input.value },
        },
      },
    ),
  );
  report.created.push(input.label);
}

/**
 * Makes the Leash project match the capability catalogue: one off-by-default `cap_<id>` flag per
 * capability, the kill switch, and the `trusted-agents` segment with its standing permissions.
 * Safe to run again: anything that exists is left as it is.
 */
export async function ensureLeashProject(admin: FlagsmithAdmin): Promise<ProvisionReport> {
  const report: ProvisionReport = { created: [], existing: [] };
  const featureIds = new Map<CapabilityId, number>();
  for (const id of capabilityIds) {
    const info = capabilities[id];
    const feature = await ensureFeature(
      admin,
      {
        name: info.flag,
        description: `${info.label}: ${info.description} Off means Leash ${
          info.defaultMode === "ask" ? "asks a human" : "refuses"
        }. Severity: ${info.severity}.`,
        initialValue: capabilityValue(id),
      },
      report,
    );
    featureIds.set(id, feature.id);
  }
  await ensureFeature(
    admin,
    {
      name: KILL_SWITCH_FLAG,
      description:
        "ON stops every risky action by every agent. The value is the reason shown to agents.",
      initialValue: "",
    },
    report,
  );
  const segmentId = await ensureSegment(admin, report);
  for (const id of trustedCapabilities) {
    await ensureSegmentOverride(
      admin,
      {
        featureId: featureIds.get(id) as number,
        segmentId,
        value: capabilityValue(id),
        label: `${capabilities[id].flag} on for ${TRUSTED_SEGMENT}`,
      },
      report,
    );
  }
  return report;
}
