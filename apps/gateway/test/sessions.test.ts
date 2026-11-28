import { describe, expect, test } from "bun:test";
import type { ActivityItem, AgentRef } from "@leash/core";
import { createApp } from "../src/app";
import type { Caller, Tenancy } from "../src/tenancy";
import { setup, shell } from "./helpers";

const MINUTE = 60_000;
const claude: AgentRef = {
  id: "claude-code@aryans-macbook",
  tool: "claude-code",
  repo: "rentals-api",
  host: "aryans-macbook",
  branch: "main",
  sessionId: "s1",
};
const key = `${claude.id}#s1`;
const ls = { kind: "shell" as const, toolName: "Bash", command: "npx prisma migrate status" };

function ctx() {
  const c = setup();
  const at = (offsetMs = 0) => new Date(c.now() + offsetMs).toISOString();
  const activity = (items: ActivityItem[], agent: AgentRef = claude) =>
    c.service.recordActivity({ agent, items });
  const decide = (command: string, agent: AgentRef = claude, wait = false) =>
    c.service.decide({ ...shell(command, wait), agent });
  return { ...c, at, activity, decide };
}

describe("sessions", () => {
  test("activity opens a session; ordinary actions count and set the last action", async () => {
    const c = ctx();
    await c.activity([
      { kind: "session_start", at: c.at() },
      { kind: "prompt", at: c.at(1000), prompt: "fix the staging migration drift" },
      { kind: "action", at: c.at(2000), action: ls, latencyMs: 31 },
    ]);
    const [session] = await c.service.listSessions();
    expect(session).toEqual({
      key,
      agent: claude,
      status: "running",
      startedAt: c.at(),
      lastActivityAt: c.at(2000),
      lastAction: "npx prisma migrate status",
      counts: { actions: 1, risky: 0, blocked: 0, waiting: 0 },
      pending: [],
    });
    // One live (SSE-only) event per batch, not kept in the event history.
    expect(c.events.filter((e) => e.type === "activity")).toMatchObject([
      { sessionKey: key, agent: { id: claude.id }, items: [{ kind: "session_start" }, {}, {}] },
    ]);
    expect(c.db.events.filter((e) => e.type === "activity")).toEqual([]);
    // Agent rows follow activity too, so the inspector knows the agent.
    expect((await c.db.getAgent(claude.id))?.agent.branch).toBe("main");
  });

  test("decisions update the session; pending approvals make it waiting, soonest timeout first", async () => {
    const c = ctx();
    const codex: AgentRef = { id: "codex@ci", tool: "codex", sessionId: "c1" };
    await c.decide("npx prisma migrate reset --force", codex);
    c.advance(30_000);
    await c.decide("npx prisma migrate reset --force");
    await c.activity([{ kind: "action", at: c.at(), action: ls }], {
      id: "cursor@priya",
      tool: "cursor",
      sessionId: "p1",
    });
    await c.decide("curl -X DELETE https://api/volumes/v1");
    const sessions = await c.service.listSessions();
    expect(sessions.map((s) => [s.key, s.status])).toEqual([
      ["codex@ci#c1", "waiting"],
      [key, "waiting"],
      ["cursor@priya#p1", "running"],
    ]);
    const mine = sessions[1];
    expect(mine?.counts).toEqual({ actions: 2, risky: 2, blocked: 1, waiting: 1 });
    expect(mine?.lastAction).toBe("curl -X DELETE https://api/volumes/v1");
    expect(mine?.pending[0]).toMatchObject({
      capability: "prod_db_write",
      expiresAt: c.at(2000),
    });
    expect(await c.service.listSessions({ status: "running" })).toHaveLength(1);
  });

  test("a request held for a human shows its new session as waiting before anyone answers", async () => {
    const c = ctx();
    const held = c.decide("npx prisma migrate reset --force", claude, true);
    let pending = await c.db.listApprovals({ status: "pending" });
    while (pending.length === 0) {
      await Bun.sleep(1);
      pending = await c.db.listApprovals({ status: "pending" });
    }
    const [session] = await c.service.listSessions();
    expect(session).toMatchObject({
      key,
      status: "waiting",
      lastAction: "npx prisma migrate reset --force",
      counts: { actions: 0, risky: 0, blocked: 0, waiting: 1 },
    });
    const timeline = await c.service.timeline(key);
    expect(timeline.map((item) => item.type)).toEqual(["approval"]);

    await c.service.answerApproval(pending[0]?.id as string, { decision: "deny" });
    expect((await held).outcome).toBe("deny");
    expect((await c.service.listSessions())[0]?.counts).toEqual({
      actions: 1,
      risky: 1,
      blocked: 1,
      waiting: 0,
    });
  });

  test("ended or idle sessions are quiet; a stopped agent's sessions are stopped", async () => {
    const c = ctx();
    await c.activity([{ kind: "action", at: c.at(), action: ls }]);
    await c.activity([{ kind: "action", at: c.at(), action: ls }], { ...claude, sessionId: "s2" });
    await c.activity([{ kind: "session_end", at: c.at(1000) }], { ...claude, sessionId: "s2" });
    expect((await c.service.listSessions()).map((s) => s.status).sort()).toEqual([
      "quiet",
      "running",
    ]);
    c.advance(11 * MINUTE);
    expect((await c.service.listSessions()).map((s) => s.status)).toEqual(["quiet", "quiet"]);
    await c.service.stopAgent(claude.id, true, "looping on prod");
    expect((await c.service.listSessions()).map((s) => s.status)).toEqual(["stopped", "stopped"]);
  });

  test("pending approvals nobody waits on expire at their timeout", async () => {
    const c = ctx();
    const asked = await c.decide("npx prisma migrate reset --force");
    c.advance(3000);
    await c.service.tick();
    expect((await c.db.getApproval(asked.approvalId as string))?.status).toBe("expired");
    expect((await c.service.listSessions())[0]?.status).toBe("running");
  });
});

describe("timeline", () => {
  test("merges prompts, actions, decisions, approvals, grants, stops and kills in order", async () => {
    const c = ctx();
    c.db.users.set("usr_priya", "Priya");
    await c.activity([
      { kind: "session_start", at: c.at() },
      { kind: "prompt", at: c.at(1), prompt: "fix the staging migration drift" },
      { kind: "action", at: c.at(2), action: ls, latencyMs: 31 },
    ]);
    c.advance(1000);
    const asked = await c.decide("npx prisma migrate reset --force");
    c.advance(1000);
    await c.service.answerApproval(
      asked.approvalId as string,
      { decision: "approve", minutes: 5 },
      { userId: "usr_priya" },
    );
    c.advance(1000);
    await c.service.setKill(true, "storm", { userId: "usr_priya" });
    c.advance(1000);
    await c.service.setKill(false, undefined, { userId: "usr_priya" });
    c.advance(1000);
    await c.service.stopAgent(claude.id, true, "looping", { userId: "usr_priya" });
    // Another session's items stay out.
    await c.activity([{ kind: "action", at: c.at(), action: ls }], {
      ...claude,
      sessionId: "other",
    });

    const items = await c.service.timeline(key);
    expect(items.map((i) => i.type)).toEqual([
      "session",
      "prompt",
      "action",
      "decision",
      "approval",
      "grant",
      "stop",
      "stop",
      "stop",
    ]);
    expect(items.find((i) => i.type === "approval")).toMatchObject({
      actorUserId: "usr_priya",
      approval: { status: "approved", decidedBy: "Priya" },
    });
    expect(items.find((i) => i.type === "grant")).toMatchObject({ actorUserId: "usr_priya" });
    expect(items.filter((i) => i.type === "stop")).toMatchObject([
      { scope: "all", on: true, reason: "storm", actorUserId: "usr_priya" },
      { scope: "all", on: false, actorUserId: "usr_priya" },
      { scope: "agent", on: true, reason: "looping", actorUserId: "usr_priya" },
    ]);
    // Live updates: only what came after a given time.
    const tail = await c.service.timeline(key, { after: items[5]?.at as string });
    expect(tail.map((i) => i.type)).toEqual(["stop", "stop", "stop"]);
    await expect(c.service.timeline("nobody#x")).rejects.toMatchObject({ status: 404 });
  });
});

describe("agent detail and per-agent stop", () => {
  test("powers carry Flagsmith's reason, the live grant and the token name", async () => {
    const c = ctx();
    c.fake.segment.set(claude.id, new Set(["cap_prod_db_read"]));
    await c.decide("npx prisma migrate reset --force");
    const [approval] = await c.service.listApprovals({ status: "pending" });
    await c.service.answerApproval(approval?.id as string, { decision: "approve", minutes: 5 });
    await c.db.touchLeashSession({ key, agent: claude, at: c.at() }, "tok_1");
    c.db.tokens.set("tok_1", "Aryan's laptop");
    const detail = await c.service.agentDetail(claude.id);
    expect(detail).toMatchObject({
      agent: { id: claude.id, host: "aryans-macbook" },
      traits: { tool: "claude-code", repo: "rentals-api" },
      tokenName: "Aryan's laptop",
      stopped: false,
      flagsmithIdentityUrl: expect.stringContaining("/users/claude-code@aryans-macbook/"),
    });
    const power = Object.fromEntries(detail.powers.map((p) => [p.capability, p]));
    expect(power.prod_db_read).toEqual({
      capability: "prod_db_read",
      state: "allowed",
      reason: "segment trusted-agents matched",
    });
    expect(power.prod_db_write).toMatchObject({
      state: "granted",
      reason: "identity override (Leash grant)",
      grant: { capability: "prod_db_write" },
    });
    expect(power.infra_destroy).toEqual({
      capability: "infra_destroy",
      state: "denied",
      reason: "default off",
    });
    await expect(c.service.agentDetail("nobody@x")).rejects.toMatchObject({ status: 404 });
  });

  test("stopping one agent denies only its actions, even with a grant; releasing restores it", async () => {
    const c = ctx();
    const other: AgentRef = { id: "codex@ci", tool: "codex", sessionId: "c1" };
    c.fake.enableByDefault("prod_deploy");
    await c.decide("ls", claude);
    await c.decide("ls", other);
    const detail = await c.service.stopAgent(claude.id, true, "looping on prod", {
      userId: "usr_aryan",
    });
    expect(detail.stopped).toBe(true);
    expect(detail.powers.every((p) => p.state === "stopped")).toBe(true);

    const blocked = await c.decide("cat .env", claude);
    expect(blocked).toMatchObject({ outcome: "deny", killSwitch: true });
    expect(blocked.reason).toStartWith(
      "Blocked: claude-code@aryans-macbook has been stopped in Leash (looping on prod)",
    );
    expect(blocked.flagsmithReason).toContain("identity override");
    expect((await c.decide("cat .env", other)).outcome).toBe("ask");
    expect(c.events.at(-1)).toMatchObject({ type: "decision" });
    expect(c.db.events.find((e) => e.type === "flagsmith")).toMatchObject({
      actorUserId: "usr_aryan",
      change: { feature: "leash_kill_switch", identity: claude.id, enabled: true },
    });

    // Our own change echoed back by Flagsmith's webhook isn't recorded twice.
    await c.service.onFlagsmithChange({
      event: "FLAG_UPDATED",
      feature: "leash_kill_switch",
      identity: claude.id,
      enabled: true,
      changedBy: "leash",
    });
    expect(c.db.activity.filter((a) => a.kind === "stop")).toHaveLength(1);
    // A release made in the Flagsmith dashboard is.
    c.fake.stopped.delete(claude.id);
    await c.service.onFlagsmithChange({
      event: "FLAG_DELETED",
      feature: "leash_kill_switch",
      identity: claude.id,
      changedBy: "priya@leash.local",
    });
    expect(c.db.activity.filter((a) => a.kind === "stop").map((a) => a.stopOn)).toEqual([
      true,
      false,
    ]);
    expect((await c.decide("cat .env", claude)).outcome).toBe("ask");
  });
});

describe("HTTP", () => {
  function as(caller: Caller) {
    const c = ctx();
    const tenancy: Tenancy = {
      multiTenant: true,
      authenticate: async () => caller,
      service: async () => c.service,
      webhook: async () => undefined,
      health: async () => ({ ok: true, flagsmith: true }),
    };
    const app = createApp(tenancy, { consoleOrigins: [] });
    const post = (path: string, body: unknown) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    return { ...c, app, post };
  }
  const agentCaller: Caller = { kind: "agent", orgId: "org", tokenId: "tok_1" };
  const user = (role: string): Caller => ({ kind: "user", orgId: "org", userId: "usr", role });

  test("activity is accepted at once; sessions and timelines are readable by key", async () => {
    const c = as(agentCaller);
    const res = await c.post("/v1/activity", {
      agent: claude,
      items: [{ kind: "action", at: c.at(), action: ls, latencyMs: 12 }],
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ accepted: 1 });
    await Bun.sleep(5);
    const sessions = (await (await c.app.request("/v1/sessions")).json()) as { key: string }[];
    expect(sessions.map((s) => s.key)).toEqual([key]);
    const timeline = await c.app.request(`/v1/sessions/${encodeURIComponent(key)}/timeline`);
    expect(((await timeline.json()) as { type: string }[]).map((i) => i.type)).toEqual(["action"]);
    expect(
      (await c.app.request(`/v1/sessions/${encodeURIComponent(key)}/timeline?after=yesterday`))
        .status,
    ).toBe(400);
    expect((await c.post("/v1/activity", { agent: claude, items: [] })).status).toBe(400);
    expect((await c.app.request(`/v1/agents/${encodeURIComponent(claude.id)}`)).status).toBe(200);
  });

  test("only people with the kill power can stop an agent", async () => {
    const asAgent = as(agentCaller);
    await asAgent.decide("ls");
    expect((await asAgent.post(`/v1/agents/${claude.id}/stop`, { on: true })).status).toBe(403);
    const asMember = as(user("member"));
    await asMember.decide("ls");
    expect((await asMember.post(`/v1/agents/${claude.id}/stop`, { on: true })).status).toBe(403);
    const asApprover = as(user("approver"));
    await asApprover.decide("ls");
    const res = await asApprover.post(`/v1/agents/${claude.id}/stop`, { on: true, reason: "x" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ stopped: true });
    expect((await asApprover.post("/v1/agents/nobody@x/stop", { on: true })).status).toBe(404);
  });
});
