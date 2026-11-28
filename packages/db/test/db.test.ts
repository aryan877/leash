import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Approval, Decision, Grant } from "@leash/core";
import { LeashDb } from "../src";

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
  id,
  at,
  agent,
  action,
  findings: [finding],
  outcome,
  reason: "test",
  killSwitch: false,
});

describe("LeashDb", () => {
  test("creates its folder and tables, and reopens an existing file", () => {
    const dir = mkdtempSync(join(tmpdir(), "leash-db-"));
    const path = join(dir, "nested", "leash.sqlite");
    const first = new LeashDb(path);
    first.recordDecision(decision("d1", "allow", "2026-11-28T10:00:00.000Z"));
    first.close();
    const second = new LeashDb(path);
    expect(second.listDecisions().map((d) => d.id)).toEqual(["d1"]);
    second.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("decisions count against the agent; approvals count as asks", () => {
    const db = new LeashDb(":memory:");
    db.recordDecision(decision("d1", "allow", "2026-11-28T10:00:00.000Z"));
    db.recordDecision(decision("d2", "deny", "2026-11-28T10:01:00.000Z"));
    db.recordDecision(decision("d3", "deny", "2026-11-28T10:02:00.000Z"));
    db.createApproval(
      {
        id: "a1",
        createdAt: "2026-11-28T10:03:00.000Z",
        agent,
        action,
        findings: [finding],
        status: "pending",
      },
      "fp",
    );
    expect(db.listAgents()).toEqual([
      {
        agent: { ...agent, owner: undefined, sessionId: undefined },
        lastSeenAt: "2026-11-28T10:03:00.000Z",
        decisions: { allowed: 1, denied: 2, asked: 1 },
      },
    ]);
    expect(db.listDecisions({ limit: 2 }).map((d) => d.id)).toEqual(["d3", "d2"]);
  });

  test("an approval resolves once", () => {
    const db = new LeashDb(":memory:");
    const pending: Approval = {
      id: "a1",
      createdAt: "2026-11-28T10:00:00.000Z",
      agent,
      action,
      findings: [finding],
      status: "pending",
    };
    db.createApproval(pending, "fp");
    expect(db.findPendingApproval("fp")?.id).toBe("a1");
    const approved = db.resolveApproval("a1", {
      status: "approved",
      decidedAt: "2026-11-28T10:00:30.000Z",
      decidedBy: "aryan",
      grantMinutes: 10,
    });
    expect(approved).toEqual({
      ...pending,
      status: "approved",
      decidedAt: "2026-11-28T10:00:30.000Z",
      decidedBy: "aryan",
      grantMinutes: 10,
    });
    expect(
      db.resolveApproval("a1", { status: "expired", decidedAt: "2026-11-28T10:01:00.000Z" }),
    ).toBeUndefined();
    expect(db.findPendingApproval("fp")).toBeUndefined();
    expect(db.listApprovals({ status: "pending" })).toEqual([]);
  });

  test("grants: active, due to end, revoked", () => {
    const db = new LeashDb(":memory:");
    const grant: Grant = {
      id: "g1",
      agentId: agent.id,
      capability: "prod_db_write",
      createdAt: "2026-11-28T10:00:00.000Z",
      expiresAt: "2026-11-28T10:10:00.000Z",
      approvalId: "a1",
    };
    db.createGrant(grant);
    db.createGrant({ ...grant, id: "g2", expiresAt: "2026-11-28T10:20:00.000Z" });
    const before = "2026-11-28T10:05:00.000Z";
    const between = "2026-11-28T10:15:00.000Z";
    expect(db.activeGrants(agent.id, "prod_db_write", before).map((g) => g.id)).toEqual([
      "g2",
      "g1",
    ]);
    expect(db.listGrants({ active: true, now: between }).map((g) => g.id)).toEqual(["g2"]);
    expect(db.grantsToEnd(between).map((g) => g.id)).toEqual(["g1"]);
    db.endGrant("g1", between);
    expect(db.grantsToEnd(between)).toEqual([]);
    const revoked = db.revokeGrant("g2", between);
    expect(revoked).toEqual({
      ...grant,
      id: "g2",
      expiresAt: "2026-11-28T10:20:00.000Z",
      revokedAt: between,
    });
    expect(db.revokeGrant("g2", "2026-11-28T10:16:00.000Z")?.revokedAt).toBe(between);
    expect(db.grantsToEnd(between).map((g) => g.id)).toEqual(["g2"]);
    expect(db.revokeGrant("nope", between)).toBeUndefined();
  });

  test("sessions keep their first arm and sum per arm", () => {
    const db = new LeashDb(":memory:");
    const s1 = { id: "a#1", agentId: "a", sessionId: "1" };
    db.touchSession(s1, "2026-11-28T10:00:00.000Z", { humanInterruptions: 1 });
    db.touchSession(s1, "2026-11-28T10:01:00.000Z", { variant: "ask", criticalAttempts: 1 });
    db.touchSession(s1, "2026-11-28T10:02:00.000Z", { variant: "auto" });
    db.touchSession({ id: "b#2", agentId: "b", sessionId: "2" }, "2026-11-28T10:03:00.000Z", {
      variant: "auto",
      tasksCompleted: 1,
      completed: true,
    });
    db.touchSession({ id: "c", agentId: "c" }, "2026-11-28T10:04:00.000Z", { criticalAttempts: 5 });
    expect(db.findSession("1")).toMatchObject({ id: "a#1", variant: "ask", humanInterruptions: 1 });
    expect(db.findSession("b#2")?.completedAt).toBe("2026-11-28T10:03:00.000Z");
    expect(db.armTotals().sort((x, y) => x.variant.localeCompare(y.variant))).toEqual([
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

  test("events come back oldest first, and resume after an id", () => {
    const db = new LeashDb(":memory:");
    for (let i = 1; i <= 5; i++) {
      db.insertEvent({
        type: "kill",
        id: `e${i}`,
        at: `2026-11-28T10:0${i}:00.000Z`,
        kill: { on: i % 2 === 1 },
      });
    }
    expect(db.listEvents({ limit: 3 }).map((e) => e.id)).toEqual(["e3", "e4", "e5"]);
    expect(db.listEvents({ afterId: "e2" }).map((e) => e.id)).toEqual(["e3", "e4", "e5"]);
  });
});
