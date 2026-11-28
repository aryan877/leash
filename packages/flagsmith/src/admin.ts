import createClient from "openapi-fetch";
import type { components, paths } from "./schema";

export type Schemas = components["schemas"];

export interface AdminConfig {
  /** Flagsmith base URL, e.g. http://localhost:8010 (the API and dashboard share it when self-hosted). */
  apiUrl: string;
  /** Organisation API key, sent as `Authorization: Api-Key <key>`. */
  adminKey: string;
  projectId: number;
  /** The environment's client-side key (also its id in dashboard URLs). */
  environmentKey: string;
  /** Per request; a hung Flagsmith must not hold up the gateway. Default 4 s. */
  requestTimeoutMs?: number;
}

export class FlagsmithAdminError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
    readonly detail: unknown,
  ) {
    super(`Flagsmith ${operation} failed (${status}): ${JSON.stringify(detail)}`);
    this.name = "FlagsmithAdminError";
  }
}

export function unwrap<T>(
  operation: string,
  result: { data?: T; error?: unknown; response: Response },
): T {
  if (result.error !== undefined || !result.response.ok) {
    throw new FlagsmithAdminError(operation, result.response.status, result.error);
  }
  return result.data as T;
}

export interface FeatureSummary {
  id: number;
  name: string;
  description: string;
  /** The environment default, i.e. what everyone gets without a segment or identity override. */
  environmentState: { id: number; enabled: boolean; value: string | null } | null;
}

export interface EnvironmentFeatureState {
  featureId: number;
  featureName: string;
  featureStateId: number;
  enabled: boolean;
  value: string | null;
  updatedAt: string | null;
}

export interface IdentityOverride {
  id: number;
  identityId: number;
  identifier: string;
  featureId: number;
  featureName: string | null;
  enabled: boolean;
  value: string | null;
  updatedAt: string | null;
}

export interface AuditEntry {
  id: number;
  at: string;
  log: string;
  author: string | null;
  environmentId: number | null;
  relatedObjectType: string | null;
}

interface RawFeatureState {
  id: number;
  feature: number;
  enabled: boolean;
  identity: number | { id: number; identifier: string } | null;
  feature_segment: unknown;
  feature_state_value: unknown;
  updated_at?: string;
}

interface RawTrait {
  trait_key: string;
  value_type?: string;
  string_value?: string | null;
  integer_value?: number | null;
  float_value?: number | null;
  boolean_value?: boolean | null;
}

const asString = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

/**
 * Typed Flagsmith Admin REST client for the writes Leash needs: the kill switch and per-agent
 * identity overrides. This instance runs core (Postgres) identities, so overrides are identity
 * feature states, not edge identity overrides.
 */
export class FlagsmithAdmin {
  readonly api: ReturnType<typeof createClient<paths>>;
  readonly baseUrl: string;
  private readonly featureIds = new Map<string, { id: number; name: string }>();
  private readonly identityIds = new Map<string, number>();
  private environmentId: number | undefined;

  constructor(readonly config: AdminConfig) {
    this.baseUrl = config.apiUrl.replace(/\/+$/, "");
    const timeoutMs = config.requestTimeoutMs ?? 4000;
    this.api = createClient<paths>({
      baseUrl: this.baseUrl,
      headers: { Authorization: `Api-Key ${config.adminKey}` },
      fetch: (request) => fetch(request, { signal: AbortSignal.timeout(timeoutMs) }),
    });
  }

  private get env() {
    return { environment_api_key: this.config.environmentKey };
  }

  async getEnvironmentId(): Promise<number> {
    if (this.environmentId !== undefined) return this.environmentId;
    const data = unwrap(
      "get environment",
      await this.api.GET("/api/v1/environments/{api_key}/", {
        params: { path: { api_key: this.config.environmentKey } },
      }),
    );
    this.environmentId = data.id as number;
    return this.environmentId;
  }

  /** Exact-name lookup; Flagsmith's `search` is a substring match. */
  async findFeature(name: string): Promise<{ id: number; name: string } | null> {
    const cached = this.featureIds.get(name);
    if (cached) return cached;
    const data = unwrap(
      "find feature",
      await this.api.GET("/api/v1/projects/{project_pk}/features/", {
        params: { path: { project_pk: this.config.projectId }, query: { search: name } },
      }),
    );
    const feature = data.results.find((candidate) => candidate.name === name);
    if (!feature) return null;
    const ref = { id: feature.id as number, name: feature.name };
    this.featureIds.set(name, ref);
    return ref;
  }

  async requireFeature(name: string) {
    const feature = await this.findFeature(name);
    if (!feature) {
      throw new FlagsmithAdminError(
        "find feature",
        404,
        `No feature named ${name}. Run bootstrap.`,
      );
    }
    return feature;
  }

  /** Every live feature in the project with its default state in this environment. */
  async listFeatures(): Promise<FeatureSummary[]> {
    const environment = await this.getEnvironmentId();
    const features: FeatureSummary[] = [];
    for (let page = 1; ; page++) {
      const data = unwrap(
        "list features",
        await this.api.GET("/api/v1/projects/{project_pk}/features/", {
          params: {
            path: { project_pk: this.config.projectId },
            query: { environment, is_archived: false, page, page_size: 100 },
          },
        }),
      );
      for (const feature of data.results) {
        const state = feature.environment_feature_state;
        this.featureIds.set(feature.name, { id: feature.id as number, name: feature.name });
        features.push({
          id: feature.id as number,
          name: feature.name,
          description: feature.description ?? "",
          environmentState: state
            ? {
                id: state.id as number,
                enabled: Boolean(state.enabled),
                value: asString(state.feature_state_value),
              }
            : null,
        });
      }
      if (!data.next) return features;
    }
  }

  private async listFeatureStates(query: { feature?: number; anyIdentity?: string }) {
    const states: RawFeatureState[] = [];
    for (let page = 1; ; page++) {
      const data = unwrap(
        "list feature states",
        await this.api.GET("/api/v1/environments/{environment_api_key}/featurestates/", {
          params: { path: this.env, query: { ...query, page } },
        }),
      ) as unknown as { next: string | null; results: RawFeatureState[] };
      states.push(...data.results);
      if (!data.next) return states;
    }
  }

  /** The environment default for one feature (no segment, no identity). */
  async getFeatureState(featureName: string): Promise<EnvironmentFeatureState> {
    const feature = await this.requireFeature(featureName);
    const state = (await this.listFeatureStates({ feature: feature.id })).find(
      (candidate) => candidate.identity === null && candidate.feature_segment === null,
    );
    if (!state) throw new FlagsmithAdminError("get feature state", 404, featureName);
    return {
      featureId: feature.id,
      featureName,
      featureStateId: state.id,
      enabled: state.enabled,
      value: asString(state.feature_state_value),
      updatedAt: state.updated_at ?? null,
    };
  }

  /** Turns a feature on or off for the whole environment, e.g. the kill switch. */
  async setFeatureState(
    featureName: string,
    change: { enabled: boolean; value?: string },
  ): Promise<EnvironmentFeatureState> {
    const current = await this.getFeatureState(featureName);
    const data = unwrap(
      "update feature state",
      await this.api.PATCH("/api/v1/environments/{environment_api_key}/featurestates/{id}/", {
        params: { path: { ...this.env, id: current.featureStateId } },
        // The generated schema omits feature_state_value, but the endpoint accepts a plain value.
        body: {
          enabled: change.enabled,
          ...(change.value !== undefined && { feature_state_value: change.value }),
        } as never,
      }),
    ) as unknown as RawFeatureState;
    return {
      ...current,
      enabled: data.enabled,
      value: asString(data.feature_state_value),
      updatedAt: data.updated_at ?? new Date().toISOString(),
    };
  }

  async findIdentity(identifier: string): Promise<number | null> {
    const cached = this.identityIds.get(identifier);
    if (cached !== undefined) return cached;
    // A quoted `q` is an exact match; unquoted it is a substring search.
    const data = unwrap(
      "find identity",
      await this.api.GET("/api/v1/environments/{environment_api_key}/identities/", {
        params: { path: this.env, query: { q: `"${identifier}"` } as never },
      }),
    );
    const identity = data.results.find((candidate) => candidate.identifier === identifier);
    if (!identity) return null;
    this.identityIds.set(identifier, identity.id as number);
    return identity.id as number;
  }

  async ensureIdentity(identifier: string): Promise<number> {
    const existing = await this.findIdentity(identifier);
    if (existing !== null) return existing;
    const result = await this.api.POST("/api/v1/environments/{environment_api_key}/identities/", {
      params: { path: this.env },
      body: { identifier },
    });
    if (result.response.status === 400) {
      // Created concurrently, e.g. by the SDK evaluating this agent at the same moment.
      const raced = await this.findIdentity(identifier);
      if (raced !== null) return raced;
    }
    const created = unwrap("create identity", result);
    this.identityIds.set(identifier, created.id as number);
    return created.id as number;
  }

  async listIdentityOverrides(identifier: string): Promise<IdentityOverride[]> {
    const identityId = await this.findIdentity(identifier);
    if (identityId === null) return [];
    const result = await this.api.GET(
      "/api/v1/environments/{environment_api_key}/identities/{identity_pk}/featurestates/",
      { params: { path: { ...this.env, identity_pk: identityId } } },
    );
    if (result.response.status === 404 && this.identityIds.delete(identifier)) {
      // Someone deleted the identity in the dashboard; look it up afresh.
      return this.listIdentityOverrides(identifier);
    }
    const data = unwrap("list identity overrides", result) as unknown as
      | { results: RawFeatureState[] }
      | RawFeatureState[];
    const states = Array.isArray(data) ? data : data.results;
    let names = new Map([...this.featureIds.values()].map((f) => [f.id, f.name]));
    if (states.some((state) => !names.has(state.feature))) {
      names = new Map((await this.listFeatures()).map((f) => [f.id, f.name]));
    }
    return states.map((state) => ({
      id: state.id,
      identityId,
      identifier,
      featureId: state.feature,
      featureName: names.get(state.feature) ?? null,
      enabled: state.enabled,
      value: asString(state.feature_state_value),
      updatedAt: state.updated_at ?? null,
    }));
  }

  /**
   * Turns a feature on (or off) for one identity, creating the identity if it has never called
   * Flagsmith. Re-applying an existing override updates it instead of failing.
   */
  async setIdentityOverride(
    identifier: string,
    featureName: string,
    change: { enabled: boolean; value?: string },
  ): Promise<IdentityOverride> {
    const feature = await this.requireFeature(featureName);
    const existing = (await this.listIdentityOverrides(identifier)).find(
      (override) => override.featureId === feature.id,
    );
    const identityId = await this.ensureIdentity(identifier);
    let state: RawFeatureState;
    if (existing) {
      state = unwrap(
        "update identity override",
        // PUT (treated as partial) answers with the whole feature state; PATCH only echoes the body.
        await this.api.PUT(
          "/api/v1/environments/{environment_api_key}/identities/{identity_pk}/featurestates/{id}/",
          {
            params: { path: { ...this.env, identity_pk: identityId, id: existing.id } },
            body: {
              feature: feature.id,
              enabled: change.enabled,
              ...(change.value !== undefined && { feature_state_value: change.value }),
            } as never,
          },
        ),
      ) as unknown as RawFeatureState;
    } else {
      state = unwrap(
        "create identity override",
        await this.api.POST("/api/v1/features/featurestates/", {
          body: {
            feature: feature.id,
            environment: await this.getEnvironmentId(),
            identity: identityId,
            enabled: change.enabled,
            ...(change.value !== undefined && {
              feature_state_value: { type: "unicode", string_value: change.value },
            }),
          } as never,
        }),
      ) as unknown as RawFeatureState;
    }
    const value = state.feature_state_value;
    return {
      id: state.id,
      identityId,
      identifier,
      featureId: feature.id,
      featureName,
      enabled: state.enabled,
      value:
        value && typeof value === "object" && "string_value" in value
          ? asString((value as { string_value: unknown }).string_value)
          : asString(value),
      updatedAt: state.updated_at ?? null,
    };
  }

  /** An identity's traits as Flagsmith stores them, or null if Flagsmith has never seen it. */
  async listTraits(identifier: string): Promise<Record<string, string | number | boolean> | null> {
    const identityId = await this.findIdentity(identifier);
    if (identityId === null) return null;
    const data = unwrap(
      "list traits",
      await this.api.GET(
        "/api/v1/environments/{environment_api_key}/identities/{identity_pk}/traits/",
        { params: { path: { ...this.env, identity_pk: identityId } } } as never,
      ),
    ) as unknown as { results: RawTrait[] } | RawTrait[];
    const traits: Record<string, string | number | boolean> = {};
    for (const trait of Array.isArray(data) ? data : data.results) {
      const value =
        trait.value_type === "int"
          ? trait.integer_value
          : trait.value_type === "float"
            ? trait.float_value
            : trait.value_type === "bool"
              ? trait.boolean_value
              : trait.string_value;
      if (value !== null && value !== undefined) traits[trait.trait_key] = value;
    }
    return traits;
  }

  /** Removes one identity override. Returns false if there was none (already removed). */
  async deleteIdentityOverride(identifier: string, featureName: string): Promise<boolean> {
    const feature = await this.requireFeature(featureName);
    const existing = (await this.listIdentityOverrides(identifier)).find(
      (override) => override.featureId === feature.id,
    );
    if (!existing) return false;
    const result = await this.api.DELETE(
      "/api/v1/environments/{environment_api_key}/identities/{identity_pk}/featurestates/{id}/",
      { params: { path: { ...this.env, identity_pk: existing.identityId, id: existing.id } } },
    );
    if (result.response.status === 404) return false;
    unwrap("delete identity override", result);
    return true;
  }

  /**
   * The project's audit log, newest first. Note: open-source self-hosted Flagsmith on the free
   * plan records audit entries but serves none (`audit_log_visibility_days` is 0), so this
   * returns [] there.
   */
  async listAuditLog(options: { limit?: number; search?: string } = {}): Promise<AuditEntry[]> {
    const data = unwrap(
      "list audit log",
      await this.api.GET("/api/v1/projects/{project_pk}/audit/", {
        params: {
          path: { project_pk: this.config.projectId },
          query: {
            page_size: options.limit ?? 50,
            ...(options.search && { search: options.search }),
          },
        },
      }),
    );
    return data.results.map((entry) => ({
      id: entry.id as number,
      at: entry.created_date,
      log: entry.log,
      author: entry.author?.email ?? null,
      environmentId: entry.environment?.id ?? null,
      relatedObjectType: entry.related_object_type ?? null,
    }));
  }

  /** Dashboard links. Self-hosted Flagsmith serves the dashboard from the API's origin. */
  readonly urls = {
    features: () =>
      `${this.baseUrl}/project/${this.config.projectId}/environment/${this.config.environmentKey}/features`,
    feature: (featureId: number) => `${this.urls.features()}?feature=${featureId}`,
    identity: (identifier: string, identityId: number) =>
      `${this.baseUrl}/project/${this.config.projectId}/environment/${this.config.environmentKey}/users/${encodeURIComponent(identifier)}/${identityId}`,
    auditLog: () => `${this.baseUrl}/project/${this.config.projectId}/audit-log`,
  };
}
