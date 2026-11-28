/**
 * End-to-end through the running multi-tenant gateway, one organisation, its real Flagsmith.
 * Run manually (about 90 s: it waits for a real 1-minute grant to expire):
 *
 *   bun apps/gateway/test/live.e2e.ts              # org "acme" on http://127.0.0.1:8788
 *   LEASH_E2E_ORG=northwind LEASH_E2E_GATEWAY=http://127.0.0.1:8799 bun apps/gateway/test/live.e2e.ts
 *
 * agent token → decide (ask) → agent and member can't approve → the approver approves 1 min
 * (recorded as them) → identity override in Flagsmith → allow → held decision approved by the
 * owner → earned-autonomy experiment → Feature Health → policy change → expiry → kill switch
 * flipped in Flagsmith reaches Leash by signed webhook → healthy again → people-only kill off.
 *
 * Mints its own agent token (revoked at the end), uses fresh agent identities, and deletes them
 * and their rows afterwards. A couple of test sessions do get exposed in the running experiment.
 */
import type {
  Approval,
  AutonomyExperiment,
  Decision,
  Finding,
  KillSwitch,
  LeashEvent,
} from "@leash/core";
import { createDatabase, decryptSecret, newAgentToken, newId, schema } from "@leash/database";
import { FlagsmithAdmin } from "@leash/flagsmith";
import { and, eq, inArray, like, sql as raw } from "drizzle-orm";
import { loadRootEnv } from "../src/config";
import { adminControl } from "../src/flagsmith";

loadRootEnv();
const base = (process.env.LEASH_E2E_GATEWAY ?? "http://127.0.0.1:8788").replace(/\/+$/, "");
const slug = process.env.LEASH_E2E_ORG ?? "acme";
const internalToken = process.env.LEASH_INTERNAL_TOKEN;
const run = Date.now().toString(36);
const agent = { id: `e2e-${run}@leash-live`, tool: "other" as const, repo: "leash-e2e" };
const sessionAgent = { ...agent, id: `e2e-${run}-x@leash-live`, sessionId: `s-${run}` };

let step = 0;
const ok = (message: string) => console.log(`  ✓ ${++step}. ${message}`);
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAILED: ${message}`);
}
async function until<T>(what: string, ms: number, probe: () => Promise<T | undefined | false>) {
  const started = Date.now();
  for (;;) {
    const value = await probe();
    if (value) return value as T;
    check(Date.now() - started < ms, `timed out after ${ms / 1000} s waiting for ${what}`);
    await Bun.sleep(500);
  }
}

check(internalToken, "LEASH_INTERNAL_TOKEN is not set");
const { db, sql } = createDatabase(undefined, 2);
const { organization, member, user, agentToken, flagsmithConnection } = schema;

const [found] = await db.select().from(organization).where(eq(organization.slug, slug));
check(found, `no organisation ${slug}`);
const org = found;
const people = await db
  .select({ id: user.id, name: user.name, role: member.role })
  .from(member)
  .innerJoin(user, eq(member.userId, user.id))
  .where(eq(member.organizationId, org.id));
const person = (role: string) => people.find((p) => p.role.split(",").includes(role));
const owner = person("owner");
const approver = person("approver") ?? person("admin") ?? owner;
const viewer = person("member");
check(owner && approver, `${slug} needs an owner and an approver`);
const [connection] = await db
  .select()
  .from(flagsmithConnection)
  .where(eq(flagsmithConnection.organizationId, org.id));
check(
  connection?.status === "connected" && connection.projectId && connection.environmentKey,
  `${slug} hasn't connected Flagsmith (POST /v1/org/flagsmith/connect)`,
);
const reveal = (v: string) => (v.startsWith("v1.") ? decryptSecret(v) : v);
const admin = new FlagsmithAdmin({
  apiUrl: connection.apiUrl,
  adminKey: reveal(connection.adminKey),
  projectId: connection.projectId,
  environmentKey: connection.environmentKey,
});
const control = adminControl(admin, { healthWebhookUrl: connection.healthWebhookUrl ?? undefined });
console.log(
  `Organisation ${org.name} (${org.id}) · Flagsmith ${connection.apiUrl} · gateway ${base}`,
);

const minted = newAgentToken();
const tokenId = newId("tok");
await db.insert(agentToken).values({
  id: tokenId,
  organizationId: org.id,
  name: `live e2e ${run}`,
  prefix: minted.prefix,
  tokenHash: minted.hash,
});

type Who = "agent" | { id: string; role: string };
async function api<T>(
  who: Who,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  expectStatus = 200,
): Promise<T> {
  const headers: Record<string, string> =
    who === "agent"
      ? { authorization: `Bearer ${minted.token}` }
      : {
          authorization: `Bearer ${internalToken}`,
          "x-leash-org-id": org.id,
          "x-leash-user-id": who.id,
          "x-leash-role": who.role,
        };
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  check(
    response.status === expectStatus,
    `${method} ${path} → ${response.status} (wanted ${expectStatus}) ${JSON.stringify(data)}`,
  );
  return data as T;
}
const asOwner = { id: owner.id, role: owner.role };
const asApprover = { id: approver.id, role: approver.role };

const finding = (capability: Finding["capability"], severity: Finding["severity"]): Finding => ({
  capability,
  severity,
  summary: `Uses ${capability} (live e2e).`,
  evidence: "e2e",
  rule: `e2e.${capability}`,
});
/** Neutral commands, so only the findings given here count (core's classify() finds nothing). */
const decide = (
  label: string,
  findings: Finding[],
  options: { wait?: boolean; who?: typeof agent } = {},
) =>
  api<Decision>("agent", "POST", "/v1/decide", {
    agent: options.who ?? agent,
    action: { kind: "shell", toolName: "Bash", command: `echo leash-e2e ${label}` },
    findings,
    wait: options.wait ?? false,
  });
const overrides = async () =>
  (await admin.listIdentityOverrides(agent.id)).filter((o) => o.enabled).map((o) => o.featureName);
const events = () => api<LeashEvent[]>(asOwner, "GET", "/v1/events?limit=500");
const warehouseEvents = async () => {
  const data = (await admin.api.GET(
    "/api/v1/environments/{environment_api_key}/warehouse-connections/",
    { params: { path: { environment_api_key: connection.environmentKey as string } } },
  )) as { data?: { total_events_received?: number | null }[] };
  return data.data?.[0]?.total_events_received ?? 0;
};
const unhealthyAtStart = new Set(
  ((await control.unhealthyFeatures?.()) ?? []).map((feature) => feature.feature),
);

try {
  const health = await api<{ ok: boolean; flagsmith: boolean; multiTenant: boolean }>(
    "agent",
    "GET",
    "/health",
  );
  check(health.multiTenant && health.flagsmith, `health: ${JSON.stringify(health)}`);
  const status = await api<{ connected: boolean; webhookUrl: string }>(
    asOwner,
    "GET",
    "/v1/org/flagsmith",
  );
  check(status.connected, "org not connected");
  ok(`multi-tenant gateway; ${slug}'s Flagsmith reachable with an lsh_ agent token`);
  await admin.setFeatureState("leash_kill_switch", { enabled: false, value: "" });

  const write = [finding("prod_db_write", "critical")];
  const asked = await decide("migrate", write);
  check(asked.outcome === "ask" && asked.approvalId, `expected ask, got ${JSON.stringify(asked)}`);
  ok(`decide → ask · ${asked.flagsmithReason}`);

  await api("agent", "POST", `/v1/approvals/${asked.approvalId}`, { decision: "approve" }, 403);
  if (viewer) {
    await api(
      { id: viewer.id, role: viewer.role },
      "POST",
      `/v1/approvals/${asked.approvalId}`,
      { decision: "approve" },
      403,
    );
  }
  ok(`the agent token${viewer ? ` and ${viewer.name} (member)` : ""} can't approve`);

  const approved = await api<Approval>(asApprover, "POST", `/v1/approvals/${asked.approvalId}`, {
    decision: "approve",
    minutes: 1,
  });
  check(
    approved.status === "approved" && approved.decidedBy === approver.name,
    JSON.stringify(approved),
  );
  const [row] = await db
    .select({ by: schema.approval.decidedByUserId })
    .from(schema.approval)
    .where(eq(schema.approval.id, asked.approvalId));
  check(row?.by === approver.id, "decided_by_user_id not recorded");
  check((await overrides()).includes("cap_prod_db_write"), "no identity override in Flagsmith");
  ok(
    `${approver.name} (${approver.role}) approved 1 min → recorded as them; Flagsmith identity override on`,
  );

  const allowed = await decide("migrate", write);
  check(allowed.outcome === "allow" && allowed.grantId, `expected allow, got ${allowed.outcome}`);
  check(
    allowed.flagsmithReason?.includes("identity override (Leash grant)"),
    `${allowed.flagsmithReason}`,
  );
  ok(`decide → allow · ${allowed.flagsmithReason}`);

  const held = decide("read-env", [finding("secrets_read", "high")], { wait: true });
  const pending = await until("the held approval", 5000, async () =>
    (await api<Approval[]>(asOwner, "GET", "/v1/approvals?status=pending")).find(
      (a) => a.agent.id === agent.id,
    ),
  );
  await api<Approval>(asOwner, "POST", `/v1/approvals/${pending.id}`, {
    decision: "approve",
    minutes: 1,
  });
  check((await held).outcome === "allow", "held decision wasn't allowed");
  ok(`held decision (wait: true) allowed as soon as ${owner.name} approved`);

  const before = await warehouseEvents();
  const session = await decide("select", [finding("prod_db_read", "high")], { who: sessionAgent });
  check(
    session.experiment?.flag === "autonomy_prod_db_read",
    `no experiment: ${JSON.stringify(session)}`,
  );
  const arm = session.experiment.variant;
  check(
    (arm === "auto" && session.outcome === "allow") || (arm === "ask" && session.outcome === "ask"),
    `arm ${arm} but outcome ${session.outcome}`,
  );
  await api("agent", "POST", `/v1/sessions/${encodeURIComponent(sessionAgent.sessionId)}/complete`);
  const autonomy = await api<AutonomyExperiment>(asOwner, "GET", "/v1/autonomy");
  check(autonomy.status === "running", `experiment is ${autonomy.status}`);
  ok(`experiment: session in the ${arm} arm → ${session.outcome}; task completion tracked`);

  await decide("exfil", [finding("secrets_read", "high"), finding("network_egress", "critical")]);
  const unhealthy = await until("cap_network_egress unhealthy in Flagsmith", 10_000, async () => {
    const features = (await control.unhealthyFeatures?.()) ?? [];
    return features.some((f) => f.feature === "cap_network_egress") && features;
  });
  ok(`Feature Health in Flagsmith: ${unhealthy.map((f) => f.feature).join(", ")} unhealthy`);

  const policy = await api<{ maxGrantMinutes: number }>(
    asOwner,
    "POST",
    "/v1/policies/package_publish",
    {
      maxGrantMinutes: 20,
    },
  );
  check(policy.maxGrantMinutes === 20, "policy not applied");
  const value = (await admin.getFeatureState("cap_package_publish")).value;
  check(value && JSON.parse(value).maxGrantMinutes === 20, `Flagsmith value ${value}`);
  await api(
    asApprover,
    "POST",
    "/v1/policies/package_publish",
    { maxGrantMinutes: 30 },
    asApprover.role.includes("admin") || asApprover.role.includes("owner") ? 200 : 403,
  );
  await api(asOwner, "POST", "/v1/policies/package_publish", { maxGrantMinutes: 30 });
  ok("policy change written to Flagsmith by the owner (approvers can't)");

  console.log("  … waiting for the 1-minute grants to expire");
  const started = Date.now();
  await until("overrides to be removed", 90_000, async () => (await overrides()).length === 0);
  ok(
    `expiry removed the overrides from Flagsmith after ${Math.round((Date.now() - started) / 1000)} s more`,
  );

  // Flagsmith caches warehouse stats for 60 s, which the expiry wait has outlasted.
  const after = await until("experiment events in Flagsmith's warehouse", 75_000, async () => {
    const total = await warehouseEvents();
    return total >= before + 2 && total;
  });
  ok(`Flagsmith's warehouse received the session's exposure and conversions (+${after - before})`);

  const again = await decide("migrate", write);
  check(again.outcome === "ask", `after expiry expected ask, got ${again.outcome}`);
  ok("decide → ask again after expiry");

  // Flip the kill switch in Flagsmith itself; its signed webhook should reach the gateway.
  await admin.setFeatureState("leash_kill_switch", { enabled: true, value: "live e2e" });
  const flipped = await until("the kill switch flip to reach Leash", 30_000, async () => {
    const list = await events();
    return (
      list.find(
        (e) =>
          e.type === "flagsmith" && e.change.feature === "leash_kill_switch" && e.change.enabled,
      ) ?? false
    );
  });
  ok(
    `kill switch flipped in Flagsmith reached Leash by signed webhook (changed by ${flipped.type === "flagsmith" ? flipped.change.changedBy : "?"})`,
  );

  const killed = await decide("migrate", write);
  check(killed.outcome === "deny" && killed.killSwitch, `kill: ${killed.outcome}`);
  ok(`kill switch → deny · ${killed.flagsmithReason}`);

  await admin.setFeatureState("leash_kill_switch", { enabled: false, value: "" });
  await until("Feature Health to recover in Flagsmith", 30_000, async () => {
    const features = (await control.unhealthyFeatures?.()) ?? [];
    return !features.some((f) => ["cap_prod_db_write", "cap_network_egress"].includes(f.feature));
  });
  ok("kill switch off in Flagsmith → Leash reported the features healthy again");

  await api<KillSwitch>("agent", "POST", "/v1/kill", { on: true, reason: "agent noticed" });
  await api("agent", "POST", "/v1/kill", { on: false }, 403);
  const off = await api<KillSwitch>(asApprover, "POST", "/v1/kill", { on: false });
  check(!off.on, "kill switch still on");
  const killEvent = (await events()).reverse().find((e) => e.type === "kill" && !e.kill.on);
  check(killEvent?.actorUserId === approver.id, "kill-off event has no actor");
  ok(
    `an agent may stop everything but not restart it; ${approver.name} turned it off (on the record)`,
  );

  console.log(`\nLive e2e passed (${step} checks).`);
} finally {
  await admin.setFeatureState("leash_kill_switch", { enabled: false, value: "" }).catch(() => {});
  for (const { feature } of (await control.unhealthyFeatures?.().catch(() => [])) ?? []) {
    if (unhealthyAtStart.has(feature)) continue;
    await control
      .reportHealth?.({
        feature,
        status: "healthy",
        reason: "Live e2e finished; cleared its test trips.",
      })
      .catch(() => {});
  }
  for (const id of [agent.id, sessionAgent.id, `${sessionAgent.id}#${sessionAgent.sessionId}`]) {
    const identityId = await admin.findIdentity(id).catch(() => null);
    if (identityId === null) continue;
    await admin.api.DELETE("/api/v1/environments/{environment_api_key}/identities/{id}/", {
      params: { path: { environment_api_key: connection.environmentKey, id: identityId } },
    });
  }
  // Keep the organisation's console clean: drop this run's rows, revoke its token.
  const ids = [agent.id, sessionAgent.id];
  const scope = (column: Parameters<typeof eq>[0]) => and(eq(column, org.id));
  await db
    .delete(schema.decision)
    .where(and(scope(schema.decision.organizationId), inArray(schema.decision.agentId, ids)));
  await db
    .delete(schema.approval)
    .where(and(scope(schema.approval.organizationId), inArray(schema.approval.agentId, ids)));
  await db
    .delete(schema.grant)
    .where(and(scope(schema.grant.organizationId), inArray(schema.grant.agentId, ids)));
  await db
    .delete(schema.agentSession)
    .where(
      and(scope(schema.agentSession.organizationId), inArray(schema.agentSession.agentId, ids)),
    );
  await db
    .delete(schema.agent)
    .where(and(scope(schema.agent.organizationId), inArray(schema.agent.id, ids)));
  await db
    .delete(schema.event)
    .where(
      and(
        scope(schema.event.organizationId),
        like(raw`${schema.event.json}::text`, `%e2e-${run}%`),
      ),
    );
  await db.update(agentToken).set({ revokedAt: new Date() }).where(eq(agentToken.id, tokenId));
  await sql.end({ timeout: 2 });
}
