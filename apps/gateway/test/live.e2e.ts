/**
 * End-to-end against the real local Flagsmith. Run manually (takes ~75 s, waits for a real
 * 1-minute grant to expire):
 *
 *   bun apps/gateway/test/live.e2e.ts
 *
 * bootstrap → decide (ask) → approve 1 min → override exists in Flagsmith → allow → a held
 * decision approved over HTTP → expiry removes the overrides → kill switch denies.
 * Uses a fresh agent identity and a temporary database; restores the kill switch and deletes the
 * identity when it's done.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Approval, Decision, Finding, KillSwitch } from "@leash/core";
import { FlagsmithAdmin, LeashFlags } from "@leash/flagsmith";
import { loadConfig, loadRootEnv, repoRoot } from "../src/config";

const port = 8799;
const base = `http://127.0.0.1:${port}`;
const agentId = `e2e-${Date.now()}@leash-live`;
const agent = { id: agentId, tool: "other" as const, repo: "leash-e2e" };

let step = 0;
const ok = (message: string) => console.log(`  ✓ ${++step}. ${message}`);
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAILED: ${message}`);
}

console.log("Bootstrapping Flagsmith…");
const bootstrap = Bun.spawnSync(["bun", "scripts/bootstrap.ts"], { cwd: repoRoot });
check(bootstrap.exitCode === 0, `bootstrap failed:\n${bootstrap.stderr.toString()}`);
ok("bootstrap succeeded");

loadRootEnv();
const config = loadConfig();
const admin = new FlagsmithAdmin({
  apiUrl: config.flagsmith.apiUrl,
  adminKey: config.flagsmith.adminKey,
  projectId: config.flagsmith.projectId,
  environmentKey: config.flagsmith.environmentKey,
});
const auth = { authorization: `Bearer ${config.token}`, "content-type": "application/json" };

const dir = mkdtempSync(join(tmpdir(), "leash-e2e-"));
const gateway = Bun.spawn(["bun", "src/index.ts"], {
  cwd: resolve(repoRoot, "apps/gateway"),
  env: {
    ...process.env,
    LEASH_GATEWAY_PORT: String(port),
    LEASH_DB: join(dir, "leash.sqlite"),
    LEASH_APPROVAL_TIMEOUT_SECONDS: "30",
  },
  stdout: "inherit",
  stderr: "inherit",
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
const decide = (command: string, findings: Finding[], wait = false) =>
  api<Decision>("POST", "/v1/decide", {
    agent,
    action: { kind: "shell", toolName: "Bash", command },
    findings,
    wait,
  });
const overrides = async () =>
  (await admin.listIdentityOverrides(agentId)).filter((o) => o.enabled).map((o) => o.featureName);

try {
  for (let i = 0; i < 50; i++) {
    const health = await fetch(`${base}/health`).then(
      (r) => r.json() as Promise<{ ok: boolean; flagsmith: boolean }>,
      () => undefined,
    );
    if (health?.ok) {
      check(health.flagsmith, "gateway can't reach Flagsmith");
      break;
    }
    await Bun.sleep(100);
  }
  ok("gateway is serving and reaches Flagsmith");

  await api<KillSwitch>("POST", "/v1/kill", { on: false });
  const write = [finding("prod_db_write", "critical")];
  const asked = await decide("npx prisma migrate reset --force", write);
  check(asked.outcome === "ask" && asked.approvalId, `expected ask, got ${JSON.stringify(asked)}`);
  ok(`decide → ask (${asked.reason})`);

  const approved = await api<Approval>("POST", `/v1/approvals/${asked.approvalId}`, {
    decision: "approve",
    minutes: 1,
    by: "live-e2e",
  });
  check(approved.status === "approved" && approved.grantMinutes === 1, "approval not recorded");
  ok("approved for 1 minute");

  check((await overrides()).includes("cap_prod_db_write"), "no identity override in Flagsmith");
  ok("Flagsmith has the identity override cap_prod_db_write = on");

  const allowed = await decide("npx prisma migrate reset --force", write);
  check(allowed.outcome === "allow" && allowed.grantId, `expected allow, got ${allowed.outcome}`);
  ok(`decide → allow under grant ${allowed.grantId} (${allowed.reason})`);

  // A held decision, answered over HTTP while the request waits.
  const secrets = [finding("secrets_read", "high")];
  const held = decide("cat .env", secrets, true);
  let pending: Approval | undefined;
  for (let i = 0; i < 50 && !pending; i++) {
    await Bun.sleep(100);
    pending = (await api<Approval[]>("GET", "/v1/approvals?status=pending")).find(
      (a) => a.agent.id === agentId,
    );
  }
  check(pending, "the held decision never created an approval");
  await api<Approval>("POST", `/v1/approvals/${pending.id}`, { decision: "approve", minutes: 1 });
  const heldDecision = await held;
  check(heldDecision.outcome === "allow", `held decision: ${heldDecision.outcome}`);
  ok("held decision (wait: true) was allowed as soon as it was approved");

  const segmentFlags = await new LeashFlags({
    apiUrl: config.flagsmith.apiUrl,
    environmentKey: config.flagsmith.serverKey,
  }).getAgentFlags({ ...agent, trust: 2 });
  check(segmentFlags.caps.prod_db_read.enabled, "trusted-agents segment did not apply");
  const read = await decide("psql $PROD -c 'select 1'", [finding("prod_db_read", "high")]);
  check(read.outcome === "allow" && !read.grantId, `segment read: ${read.outcome}`);
  ok("trust=2 trait → trusted-agents segment allows prod_db_read with no grant");

  const agents = await api<
    { agent: { id: string }; capabilities: { capability: string; state: string }[] }[]
  >("GET", "/v1/agents");
  const me = agents.find((a) => a.agent.id === agentId);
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

  console.log("  … waiting for the 1-minute grants to expire");
  const started = Date.now();
  while ((await overrides()).length > 0) {
    check(Date.now() - started < 90_000, "overrides were not removed within 90 s");
    await Bun.sleep(2000);
  }
  ok(
    `expiry removed the overrides from Flagsmith after ${Math.round((Date.now() - started) / 1000)} s more`,
  );

  const after = await decide("npx prisma migrate reset --force", write);
  check(after.outcome === "ask", `after expiry expected ask, got ${after.outcome}`);
  ok("decide → ask again after expiry");

  const kill = await api<KillSwitch>("POST", "/v1/kill", { on: true, reason: "live e2e" });
  check(kill.on, "kill switch did not turn on");
  const killed = await decide("npx prisma migrate reset --force", write);
  check(killed.outcome === "deny" && killed.killSwitch, `kill: ${killed.outcome}`);
  ok(`kill switch → deny (${killed.reason})`);
  await api<KillSwitch>("POST", "/v1/kill", { on: false });
  ok("kill switch turned back off");

  console.log(`\nLive e2e passed (${step} checks).`);
} finally {
  await admin.setFeatureState("leash_kill_switch", { enabled: false, value: "" }).catch(() => {});
  const identityId = await admin.findIdentity(agentId).catch(() => null);
  if (identityId !== null) {
    await admin.api.DELETE("/api/v1/environments/{environment_api_key}/identities/{id}/", {
      params: { path: { environment_api_key: config.flagsmith.environmentKey, id: identityId } },
    });
  }
  gateway.kill();
  await gateway.exited;
  rmSync(dir, { recursive: true, force: true });
}
