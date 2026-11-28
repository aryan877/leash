import { afterAll, describe, expect, test } from "bun:test";
import type { Approval, Decision, Grant } from "@leash/core";
import { createDatabase, schema } from "@leash/database";
import { eq } from "drizzle-orm";
import { loadRootEnv } from "../src/config";
import type { Store } from "../src/store";
import { PgStore } from "../src/store-pg";
import { MemoryStore } from "./memory-store";

/**
 * One contract, two stores: the in-memory one the unit tests use and the Postgres one the gateway
 * runs on. The Postgres half runs when LEASH_DATABASE_URL reaches a database (it creates a
 * throwaway organisation and deletes it, cascading every row, afterwards).
 */
loadRootEnv();
const url = process.env.LEASH_DATABASE_URL;
const pg = url ? createDatabase(url, 2) : undefined;
const reachable = pg
  ? await pg.sql`select 1`.then(
      () => true,
      () => false,
    )
  : false;
const orgs: string[] = [];

async function pgStore(): Promise<Store> {
  if (!pg) throw new Error("no database");
  const id = `org_test_${crypto.randomUUID().slice(0, 8)}`;
  await pg.db
    .insert(schema.organization)
    .values({ id, name: "Store contract test", slug: id, createdAt: new Date() });
  orgs.push(id);
  return new PgStore(pg.db, id);
}

afterAll(async () => {
  if (!pg) return;
  for (const id of orgs) {
    await pg.db.delete(schema.organization).where(eq(schema.organization.id, id));
  }
  await pg.sql.end({ timeout: 2 });
});

const agent = { id: "claude-code@test", tool: "claude-code" as const, repo: "demo" };
const action = {
  kind: "shell" as const,
  toolName: "Bash",
  command: "psql $PROD -c 'drop table x'",
};
const finding = {
  capability: "prod_db_write" as const,
  severity: "critical" as const,
  summary: "Drops a production table.",
  evidence: "drop table x",
  rule: "sql.drop",
};
const decision = (id: string, outcome: Decision["outcome"], at: string): Decision => ({
  id: `${id}_${crypto.randomUUID().slice(0, 6)}`,
  at,
  agent,
  action,
  findings: [finding],
  outcome,
  reason: "test",
  killSwitch: false,
});
const unique = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;

const stores: [string, () => Promise<Store>][] = [["memory", async () => new MemoryStore()]];
if (reachable) stores.push(["postgres", pgStore]);
else console.warn("store contract: Postgres not reachable, testing the memory store only");

describe.each(stores)("%s store", (_name, make) => {
  test("decisions count against the agent; approvals count as asks", async () => {
    const store = await make();
    await store.recordDecision(decision("d1", "allow", "2026-11-28T10:00:00.000Z"));
    await store.recordDecision(decision("d2", "deny", "2026-11-28T10:01:00.000Z"));
    const pending: Approval = {
      id: unique("apr"),
      createdAt: "2026-11-28T10:03:00.000Z",
      agent,
      action,
      findings: [finding],
      status: "pending",
    };
    await store.createApproval(pending, `fp_${pending.id}`);
    expect(await store.listAgents()).toEqual([
      {
        agent,
        lastSeenAt: "2026-11-28T10:03:00.000Z",
        decisions: { allowed: 1, denied: 1, asked: 1 },
      },
    ]);
    expect((await store.listDecisions()).map((d) => d.outcome)).toEqual(["deny", "allow"]);
  });

  test("an approval resolves once and keeps who decided", async () => {
    const store = await make();
    const pending: Approval = {
      id: unique("apr"),
      createdAt: "2026-11-28T10:00:00.000Z",
      agent,
      action,
      findings: [finding],
      status: "pending",
    };
    await store.createApproval(pending, `fp_${pending.id}`);
    expect((await store.findPendingApproval(`fp_${pending.id}`))?.id).toBe(pending.id);
    const approved = await store.resolveApproval(pending.id, {
      status: "approved",
      decidedAt: "2026-11-28T10:00:30.000Z",
      decidedBy: "Priya",
      grantMinutes: 10,
    });
    expect(approved).toEqual({
      ...pending,
      status: "approved",
      decidedAt: "2026-11-28T10:00:30.000Z",
      decidedBy: "Priya",
      grantMinutes: 10,
    });
    expect(
      await store.resolveApproval(pending.id, {
        status: "expired",
        decidedAt: "2026-11-28T10:01:00.000Z",
      }),
    ).toBeUndefined();
    expect(await store.listApprovals({ status: "pending" })).toEqual([]);
  });

  test("grants: active, due to end, revoked", async () => {
    const store = await make();
    const g1: Grant = {
      id: unique("grt"),
      agentId: agent.id,
      capability: "prod_db_write",
      createdAt: "2026-11-28T10:00:00.000Z",
      expiresAt: "2026-11-28T10:10:00.000Z",
    };
    const g2: Grant = { ...g1, id: unique("grt"), expiresAt: "2026-11-28T10:20:00.000Z" };
    await store.createGrant(g1);
    await store.createGrant(g2);
    const between = "2026-11-28T10:15:00.000Z";
    expect(
      (await store.activeGrants(agent.id, "prod_db_write", "2026-11-28T10:05:00.000Z")).map(
        (g) => g.id,
      ),
    ).toEqual([g2.id, g1.id]);
    expect((await store.listGrants({ active: true, now: between })).map((g) => g.id)).toEqual([
      g2.id,
    ]);
    expect((await store.grantsToEnd(between)).map((g) => g.id)).toEqual([g1.id]);
    await store.endGrant(g1.id, between);
    expect(await store.grantsToEnd(between)).toEqual([]);
    expect(await store.revokeGrant(g2.id, between)).toEqual({ ...g2, revokedAt: between });
    expect((await store.revokeGrant(g2.id, "2026-11-28T10:16:00.000Z"))?.revokedAt).toBe(between);
    expect((await store.grantsToEnd(between)).map((g) => g.id)).toEqual([g2.id]);
  });

  test("events come back oldest first and resume after an id", async () => {
    const store = await make();
    const ids = [1, 2, 3, 4].map(() => unique("evt"));
    for (const [i, id] of ids.entries()) {
      await store.insertEvent(
        { type: "kill", id, at: `2026-11-28T10:0${i}:00.000Z`, kill: { on: i % 2 === 0 } },
        i === 0 ? undefined : undefined,
      );
    }
    expect((await store.listEvents({ limit: 2 })).map((e) => e.id)).toEqual(ids.slice(2));
    expect((await store.listEvents({ afterId: ids[1] })).map((e) => e.id)).toEqual(ids.slice(2));
  });

  test("sessions keep their first arm and sum per arm", async () => {
    const store = await make();
    const s1 = { id: "a#1", agentId: "a", sessionId: "1" };
    await store.touchSession(s1, "2026-11-28T10:00:00.000Z", { humanInterruptions: 1 });
    await store.touchSession(s1, "2026-11-28T10:01:00.000Z", {
      variant: "ask",
      criticalAttempts: 1,
    });
    await store.touchSession(s1, "2026-11-28T10:02:00.000Z", { variant: "auto" });
    await store.touchSession(
      { id: "b#2", agentId: "b", sessionId: "2" },
      "2026-11-28T10:03:00.000Z",
      {
        variant: "auto",
        tasksCompleted: 1,
        completed: true,
      },
    );
    expect(await store.findSession("1")).toMatchObject({
      id: "a#1",
      variant: "ask",
      humanInterruptions: 1,
    });
    expect((await store.armTotals()).sort((x, y) => x.variant.localeCompare(y.variant))).toEqual([
      {
        variant: "ask",
        sessions: 1,
        humanInterruptions: 1,
        criticalAttempts: 1,
        tasksCompleted: 0,
      },
      {
        variant: "auto",
        sessions: 1,
        humanInterruptions: 0,
        criticalAttempts: 0,
        tasksCompleted: 1,
      },
    ]);
  });

  test("sessions: upsert widens times, adds counters, clears an end", async () => {
    const store = await make();
    const ref = { ...agent, sessionId: "s1", host: "mac", branch: "main" };
    const key = `${agent.id}#s1`;
    await store.touchLeashSession({ key, agent: ref, at: "2026-11-28T10:01:00.000Z", actions: 1 });
    await store.touchLeashSession({
      key,
      agent: ref,
      at: "2026-11-28T10:00:30.000Z",
      startedAt: "2026-11-28T10:00:00.000Z",
      endedAt: "2026-11-28T10:00:30.000Z",
      lastAction: "ls",
      risky: 1,
      blocked: 1,
    });
    expect(await store.getLeashSession(key)).toEqual({
      key,
      agentId: agent.id,
      sessionId: "s1",
      agent: ref,
      startedAt: "2026-11-28T10:00:00.000Z",
      lastActivityAt: "2026-11-28T10:01:00.000Z",
      endedAt: "2026-11-28T10:00:30.000Z",
      lastAction: "ls",
      actions: 1,
      risky: 1,
      blocked: 1,
    });
    await store.touchLeashSession({
      key,
      agent: ref,
      at: "2026-11-28T10:02:00.000Z",
      endedAt: null,
    });
    expect((await store.getLeashSession(key))?.endedAt).toBeUndefined();
    expect((await store.listLeashSessions()).map((s) => s.key)).toEqual([key]);
    expect((await store.getAgent(agent.id))?.agent.branch).toBe("main");
  });

  test("activity and session-scoped reads", async () => {
    const store = await make();
    const key = `${agent.id}#s1`;
    await store.addActivity([
      {
        id: unique("act"),
        sessionKey: key,
        agentId: agent.id,
        at: "2026-11-28T10:00:02.000Z",
        kind: "action",
        action,
        latencyMs: 12,
      },
      {
        id: unique("act"),
        sessionKey: key,
        agentId: agent.id,
        at: "2026-11-28T10:00:01.000Z",
        kind: "prompt",
        prompt: "hi",
      },
      {
        id: unique("act"),
        agentId: agent.id,
        at: "2026-11-28T10:00:03.000Z",
        kind: "stop",
        stopOn: true,
        reason: "x",
      },
    ]);
    expect((await store.listActivity({ sessionKey: key })).map((a) => a.kind)).toEqual([
      "prompt",
      "action",
    ]);
    expect(
      await store.listActivity({ agentId: agent.id, kinds: ["stop"], limit: 1 }),
    ).toMatchObject([{ kind: "stop", stopOn: true, reason: "x" }]);
    const inSession = {
      ...decision("d", "deny", "2026-11-28T10:00:04.000Z"),
      agent: { ...agent, sessionId: "s1" },
    };
    await store.recordDecision(inSession);
    await store.recordDecision(decision("d", "allow", "2026-11-28T10:00:05.000Z"));
    expect((await store.sessionDecisions(agent.id, "s1")).map((d) => d.id)).toEqual([inSession.id]);
    expect(await store.sessionDecisions(agent.id, undefined)).toHaveLength(1);
    const pending: Approval = {
      id: unique("apr"),
      createdAt: "2026-11-28T10:00:06.000Z",
      agent: { ...agent, sessionId: "s1" },
      action,
      findings: [finding],
      status: "pending",
    };
    await store.createApproval(pending, `fp_${pending.id}`);
    expect((await store.sessionApprovals(agent.id, "s1")).map((a) => a.approval.id)).toEqual([
      pending.id,
    ]);
    expect(await store.sessionApprovals(agent.id, undefined)).toEqual([]);
    const g: Grant = {
      id: unique("grt"),
      agentId: agent.id,
      capability: "prod_db_write",
      createdAt: "2026-11-28T10:00:07.000Z",
      expiresAt: "2026-11-28T10:10:00.000Z",
    };
    await store.createGrant(g);
    expect((await store.agentGrants(agent.id)).map((x) => x.grant.id)).toEqual([g.id]);
    const kill = unique("evt");
    await store.insertEvent({
      type: "kill",
      id: kill,
      at: "2026-11-28T10:00:08.000Z",
      kill: { on: true },
    });
    expect((await store.eventsOfType("kill", "2026-11-28T10:00:00.000Z")).map((e) => e.id)).toEqual(
      [kill],
    );
    expect(await store.eventsOfType("kill", "2026-11-28T10:00:09.000Z")).toEqual([]);
  });
});
