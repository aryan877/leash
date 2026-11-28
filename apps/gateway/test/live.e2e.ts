/**
 * End-to-end against the real local Flagsmith. Run manually (about 90 s: it waits for a real
 * 1-minute grant to expire):
 *
 *   bun apps/gateway/test/live.e2e.ts
 *
 * bootstrap → decide (ask) → approve 1 min → identity override in Flagsmith → allow (reason:
 * identity override) → held decision approved over HTTP → trusted-agents segment (reason) →
 * earned-autonomy experiment (exposure, events land in Flagsmith's warehouse) → Feature Health
 * unhealthy in Flagsmith → expiry removes overrides → kill switch flipped in Flagsmith reaches
 * Leash (webhook through a tunnel when cloudflared is installed, else polling) → healthy again.
 *
 * Runs its own gateway on :8799 with a temporary database and fresh agent identities; restores
 * the kill switch, removes the test webhook and deletes the identities when it's done. A few
 * test sessions do get exposed in the running experiment.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type {
  Approval,
  AutonomyExperiment,
  Decision,
  Finding,
  KillSwitch,
  LeashEvent,
} from "@leash/core";
import { ensureEnvironmentWebhook, FlagsmithAdmin, LeashFlags } from "@leash/flagsmith";
import { loadConfig, loadRootEnv, repoRoot } from "../src/config";
import { adminControl } from "../src/flagsmith";

const port = 8799;
const base = `http://127.0.0.1:${port}`;
const run = Date.now().toString(36);
const agent = { id: `e2e-${run}@leash-live`, tool: "other" as const, repo: "leash-e2e" };
const sessionAgent = { ...agent, id: `e2e-${run}-x@leash-live`, sessionId: `s-${run}` };
const useTunnel = process.env.LEASH_E2E_TUNNEL !== "0" && Bun.which("cloudflared") !== null;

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

console.log("Bootstrapping Flagsmith…");
const bootstrap = Bun.spawnSync(["bun", "scripts/bootstrap.ts"], { cwd: repoRoot });
check(bootstrap.exitCode === 0, `bootstrap failed:\n${bootstrap.stderr.toString()}`);
ok("bootstrap succeeded (experiment running, health provider, webhook secret)");

loadRootEnv();
const config = loadConfig();
check(
  config.webhookSecret && config.flagsmith.healthWebhookUrl,
  "bootstrap didn't write .env.local",
);
const admin = new FlagsmithAdmin({
  apiUrl: config.flagsmith.apiUrl,
  adminKey: config.flagsmith.adminKey,
  projectId: config.flagsmith.projectId,
  environmentKey: config.flagsmith.environmentKey,
});
const control = adminControl(admin, { healthWebhookUrl: config.flagsmith.healthWebhookUrl });
const auth = { authorization: `Bearer ${config.token}`, "content-type": "application/json" };

// The test gateway picks up features Flagsmith already shows unhealthy and won't re-report them.
const unhealthyAtStart = new Set(
  ((await control.unhealthyFeatures?.()) ?? []).map((feature) => feature.feature),
);
if (unhealthyAtStart.size)
  console.log(`  · already unhealthy in Flagsmith: ${[...unhealthyAtStart].join(", ")}`);

const dir = mkdtempSync(join(tmpdir(), "leash-e2e-"));
const cleanups: (() => Promise<unknown> | unknown)[] = [
  () => rmSync(dir, { recursive: true, force: true }),
];
const gateway = Bun.spawn(["bun", "src/index.ts"], {
  cwd: resolve(repoRoot, "apps/gateway"),
  env: {
    ...process.env,
    LEASH_GATEWAY_PORT: String(port),
    LEASH_DB: join(dir, "leash.sqlite"),
    LEASH_APPROVAL_TIMEOUT_SECONDS: "30",
    // Reachable from the internet through the tunnel: reads need the token too.
    LEASH_LOCK_READS: useTunnel ? "1" : "0",
  },
  stdout: "inherit",
  stderr: "inherit",
});
cleanups.push(async () => {
  gateway.kill();
  await gateway.exited;
});

async function api<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: auth,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  check(response.ok, `${method} ${path} → ${response.status} ${JSON.stringify(data)}`);
  return data as T;
}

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
  api<Decision>("POST", "/v1/decide", {
    agent: options.who ?? agent,
    action: { kind: "shell", toolName: "Bash", command: `echo leash-e2e ${label}` },
    findings,
    wait: options.wait ?? false,
  });
const overrides = async () =>
  (await admin.listIdentityOverrides(agent.id)).filter((o) => o.enabled).map((o) => o.featureName);
const events = () => api<LeashEvent[]>("GET", "/v1/events?limit=500");
const warehouseEvents = async () => {
  const data = (await admin.api.GET(
    "/api/v1/environments/{environment_api_key}/warehouse-connections/",
    { params: { path: { environment_api_key: config.flagsmith.environmentKey } } },
  )) as { data?: { total_events_received?: number | null }[] };
  return data.data?.[0]?.total_events_received ?? 0;
};

try {
  await until("the gateway", 10_000, async () => {
    const health = await fetch(`${base}/health`).then(
      (r) => r.json() as Promise<{ ok: boolean; flagsmith: boolean }>,
      () => undefined,
    );
    return health?.ok && health;
  }).then((health) => check(health.flagsmith, "gateway can't reach Flagsmith"));
  ok("gateway is serving and reaches Flagsmith");
  await admin.setFeatureState("leash_kill_switch", { enabled: false, value: "" });

  const write = [finding("prod_db_write", "critical")];
  const asked = await decide("migrate", write);
  check(asked.outcome === "ask" && asked.approvalId, `expected ask, got ${JSON.stringify(asked)}`);
  check(asked.flagsmithReason?.includes("STATIC"), `no Flagsmith reason: ${asked.flagsmithReason}`);
  ok(`decide → ask · ${asked.flagsmithReason}`);

  const approved = await api<Approval>("POST", `/v1/approvals/${asked.approvalId}`, {
    decision: "approve",
    minutes: 1,
    by: "live-e2e",
  });
  check(approved.status === "approved" && approved.grantMinutes === 1, "approval not recorded");
  check((await overrides()).includes("cap_prod_db_write"), "no identity override in Flagsmith");
  ok("approved for 1 minute → Flagsmith identity override cap_prod_db_write = on");

  const allowed = await decide("migrate", write);
  check(allowed.outcome === "allow" && allowed.grantId, `expected allow, got ${allowed.outcome}`);
  check(
    allowed.flagsmithReason?.includes("identity override (Leash grant)"),
    `reason: ${allowed.flagsmithReason}`,
  );
  ok(`decide → allow · ${allowed.flagsmithReason}`);

  const secrets = [finding("secrets_read", "high")];
  const held = decide("read-env", secrets, { wait: true });
  const pending = await until("the held approval", 5000, async () =>
    (await api<Approval[]>("GET", "/v1/approvals?status=pending")).find(
      (a) => a.agent.id === agent.id,
    ),
  );
  await api<Approval>("POST", `/v1/approvals/${pending.id}`, { decision: "approve", minutes: 1 });
  check((await held).outcome === "allow", "held decision wasn't allowed");
  ok("held decision (wait: true) was allowed as soon as it was approved");

  const flags = new LeashFlags({
    apiUrl: config.flagsmith.apiUrl,
    environmentKey: config.flagsmith.serverKey,
  });
  await flags.getAgentFlags({ ...agent, trust: 2 });
  const read = await decide("select", [finding("prod_db_read", "high")]);
  check(read.outcome === "allow" && !read.grantId, `segment read: ${read.outcome}`);
  check(
    read.flagsmithReason?.includes("segment trusted-agents matched"),
    `${read.flagsmithReason}`,
  );
  ok(`trust=2 trait → ${read.flagsmithReason}`);

  // Earned autonomy: an untrusted agent's session, where prod_db_read alone is in the way.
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
  await api("POST", `/v1/sessions/${encodeURIComponent(sessionAgent.sessionId)}/complete`);
  const autonomy = await api<AutonomyExperiment>("GET", "/v1/autonomy");
  check(autonomy.status === "running", `experiment is ${autonomy.status}`);
  check(
    autonomy.arms.find((a) => a.variant === arm)?.tasksCompleted === 1,
    `arms: ${JSON.stringify(autonomy.arms)}`,
  );
  ok(`experiment: session in the ${arm} arm → ${session.outcome}; task completion tracked`);

  // Feature Health: the prompt-injection shape flags both capabilities in Flagsmith.
  await decide("exfil", [finding("secrets_read", "high"), finding("network_egress", "critical")]);
  const unhealthy = await until("cap_network_egress unhealthy in Flagsmith", 10_000, async () => {
    const features = (await control.unhealthyFeatures?.()) ?? [];
    return features.some((f) => f.feature === "cap_network_egress") && features;
  });
  check(
    unhealthyAtStart.has("cap_network_egress") ||
      (await events()).some(
        (e) => e.type === "health" && e.health.feature === "cap_network_egress",
      ),
    "no health event",
  );
  ok(`Feature Health in Flagsmith: ${unhealthy.map((f) => f.feature).join(", ")} unhealthy`);

  const agents = await api<
    { agent: { id: string }; capabilities: { capability: string; state: string }[] }[]
  >("GET", "/v1/agents");
  const me = agents.find((a) => a.agent.id === agent.id);
  check(
    me?.capabilities.find((c) => c.capability === "prod_db_write")?.state === "granted",
    "agent summary doesn't show the grant",
  );
  const caps = await api<{ live: boolean; capabilities: { flagsmithUrl: string }[] }>(
    "GET",
    "/v1/capabilities",
  );
  check(caps.live && caps.capabilities[0]?.flagsmithUrl.includes("?feature="), "capabilities");
  ok("agents and capabilities reflect Flagsmith");

  // A public tunnel lets Flagsmith's containers call this test gateway's webhook. Fresh
  // trycloudflare names can take a while to resolve on some networks, so this step is
  // opportunistic: without it, the gateway's 5 s kill-switch poll still covers the flip.
  let webhookLive = false;
  if (useTunnel) {
    const tunnel = Bun.spawn(
      ["cloudflared", "tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`],
      { stdout: "ignore", stderr: "pipe" },
    );
    cleanups.push(() => tunnel.kill());
    const reader = tunnel.stderr.getReader();
    let log = "";
    await until("a cloudflared quick tunnel", 30_000, async () => {
      const { value } = await reader.read();
      log += new TextDecoder().decode(value);
      return /Registered tunnel connection/.test(log);
    });
    void (async () => {
      while (!(await reader.read()).done) {}
    })();
    const url = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0] as string;
    const host = new URL(url).hostname;
    const container =
      process.env.LEASH_E2E_FLAGSMITH_CONTAINER ?? "flagbearer-flagsmith-task-processor-1";
    const resolvable = await until("the tunnel name inside Docker", 45_000, async () => {
      const probe = Bun.spawnSync([
        "docker",
        "exec",
        container,
        "python",
        "-c",
        `import socket; socket.getaddrinfo("${host}", 443)`,
      ]);
      return probe.exitCode === 0;
    }).catch(() => false);
    if (resolvable) {
      const hook = await ensureEnvironmentWebhook(admin, {
        url: `${url}/v1/flagsmith/webhook`,
        secret: config.webhookSecret,
      });
      cleanups.push(() =>
        admin.api.DELETE("/api/v1/environments/{environment_api_key}/webhooks/{id}/", {
          params: { path: { environment_api_key: config.flagsmith.environmentKey, id: hook.id } },
        } as never),
      );
      webhookLive = true;
      ok(`Flagsmith environment webhook registered through ${url}`);
    } else {
      console.log(`  · webhook skipped: ${host} doesn't resolve inside Docker yet`);
    }
  }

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
  ok(
    `Flagsmith's warehouse received the session's exposure and conversions (+${after - before} events)`,
  );

  const again = await decide("migrate", write);
  check(again.outcome === "ask", `after expiry expected ask, got ${again.outcome}`);
  ok("decide → ask again after expiry");
  // This agent has now made well over 3 critical attempts within five minutes.
  await until("cap_prod_db_write unhealthy in Flagsmith", 10_000, async () =>
    ((await control.unhealthyFeatures?.()) ?? []).some((f) => f.feature === "cap_prod_db_write"),
  );
  ok("≥3 critical attempts in 5 minutes → cap_prod_db_write unhealthy in Flagsmith");

  // Flip the kill switch in Flagsmith itself, not through Leash.
  await admin.setFeatureState("leash_kill_switch", { enabled: true, value: "live e2e" });
  const flipped = await until("the kill switch flip to reach Leash", 30_000, async () => {
    const list = await events();
    const viaWebhook = list.find(
      (e) => e.type === "flagsmith" && e.change.feature === "leash_kill_switch" && e.change.enabled,
    );
    if (webhookLive) return viaWebhook;
    return list.find((e) => e.type === "kill" && e.kill.on);
  });
  const changedBy = flipped.type === "flagsmith" ? ` by ${flipped.change.changedBy}` : "";
  ok(
    `kill switch flipped in Flagsmith reached Leash via ${webhookLive ? `signed webhook${changedBy}` : "polling"}`,
  );

  const killed = await decide("migrate", write);
  check(killed.outcome === "deny" && killed.killSwitch, `kill: ${killed.outcome}`);
  ok(`kill switch → deny · ${killed.flagsmithReason}`);

  await admin.setFeatureState("leash_kill_switch", { enabled: false, value: "" });
  await until("Feature Health to recover in Flagsmith", 30_000, async () => {
    const features = (await control.unhealthyFeatures?.()) ?? [];
    return !features.some((f) => ["cap_prod_db_write", "cap_network_egress"].includes(f.feature));
  });
  const kill = await api<KillSwitch>("GET", "/v1/kill");
  check(!kill.on, "kill switch still on");
  ok("kill switch off → Leash reported the features healthy again in Flagsmith");
  if (webhookLive) ok("signed Flagsmith webhooks verified end to end");

  console.log(`\nLive e2e passed (${step} checks).`);
} finally {
  await admin.setFeatureState("leash_kill_switch", { enabled: false, value: "" }).catch(() => {});
  // Don't leave this run's guardrail trips showing in Flagsmith if it stopped early.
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
      params: { path: { environment_api_key: config.flagsmith.environmentKey, id: identityId } },
    });
  }
  for (const cleanup of cleanups.reverse()) await Promise.resolve(cleanup()).catch(() => {});
}
