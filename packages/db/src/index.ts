import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  type AgentRef,
  type AgentSummary,
  type Approval,
  ApprovalSchema,
  type CapabilityId,
  type Decision,
  DecisionSchema,
  type Grant,
  GrantSchema,
  type LeashEvent,
  LeashEventSchema,
} from "@leash/core";
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
import * as schema from "./schema";

export * as schema from "./schema";

const { agents, approvals, decisions, events, grants, sessions } = schema;

/** A session's experiment arm and what happened in it. */
export interface SessionRecord {
  id: string;
  agentId: string;
  sessionId?: string;
  variant?: string;
  firstSeenAt: string;
  lastSeenAt: string;
  completedAt?: string;
  humanInterruptions: number;
  criticalAttempts: number;
  tasksCompleted: number;
}

export interface ArmTotals {
  variant: string;
  sessions: number;
  humanInterruptions: number;
  criticalAttempts: number;
  tasksCompleted: number;
}

/** An agent as Leash has seen it; the gateway adds live capability states from Flagsmith. */
export type AgentRecord = Omit<AgentSummary, "capabilities">;

const optional = <T>(value: T | null) => (value === null ? undefined : value);

type ApprovalRow = typeof approvals.$inferSelect;
type GrantRow = typeof grants.$inferSelect;
type AgentRow = typeof agents.$inferSelect;

const toApproval = (row: ApprovalRow): Approval =>
  ApprovalSchema.parse({
    id: row.id,
    createdAt: row.createdAt,
    agent: row.agent,
    action: row.action,
    findings: row.findings,
    status: row.status,
    decidedAt: optional(row.decidedAt),
    decidedBy: optional(row.decidedBy),
    grantMinutes: optional(row.grantMinutes),
  });

const toGrant = (row: GrantRow): Grant =>
  GrantSchema.parse({
    id: row.id,
    agentId: row.agentId,
    capability: row.capability,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    approvalId: optional(row.approvalId),
    revokedAt: optional(row.revokedAt),
  });

const toSession = (row: typeof sessions.$inferSelect): SessionRecord => ({
  id: row.id,
  agentId: row.agentId,
  sessionId: optional(row.sessionId),
  variant: optional(row.variant),
  firstSeenAt: row.firstSeenAt,
  lastSeenAt: row.lastSeenAt,
  completedAt: optional(row.completedAt),
  humanInterruptions: row.humanInterruptions,
  criticalAttempts: row.criticalAttempts,
  tasksCompleted: row.tasksCompleted,
});

const toAgent = (row: AgentRow): AgentRecord => ({
  agent: {
    id: row.id,
    tool: row.tool as AgentRef["tool"],
    owner: optional(row.owner),
    repo: optional(row.repo),
    sessionId: optional(row.sessionId),
  },
  lastSeenAt: row.lastSeenAt,
  decisions: { allowed: row.allowed, denied: row.denied, asked: row.asked },
});

/** Tiny repository over SQLite. Every read returns the zod contract types from @leash/core. */
export class LeashDb {
  readonly sqlite: Database;
  readonly orm: BunSQLiteDatabase<typeof schema>;

  /** `path` may be ":memory:". Parent folders are created; tables are created if missing. */
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.sqlite = new Database(path, { create: true });
    this.sqlite.run("PRAGMA journal_mode = WAL");
    this.sqlite.run("PRAGMA busy_timeout = 5000");
    for (const statement of schema.migrations) this.sqlite.run(statement);
    this.orm = drizzle({ client: this.sqlite, schema });
  }

  close() {
    this.sqlite.close();
  }

  // Agents

  /** Records that the agent was active, refreshing its traits. */
  touchAgent(
    agent: AgentRef,
    at: string,
    counts: { allowed?: number; denied?: number; asked?: number } = {},
  ) {
    const values = {
      tool: agent.tool,
      owner: agent.owner ?? null,
      repo: agent.repo ?? null,
      sessionId: agent.sessionId ?? null,
      lastSeenAt: at,
    };
    this.orm
      .insert(agents)
      .values({
        id: agent.id,
        firstSeenAt: at,
        allowed: counts.allowed ?? 0,
        denied: counts.denied ?? 0,
        asked: counts.asked ?? 0,
        ...values,
      })
      .onConflictDoUpdate({
        target: agents.id,
        set: {
          ...values,
          allowed: sql`${agents.allowed} + ${counts.allowed ?? 0}`,
          denied: sql`${agents.denied} + ${counts.denied ?? 0}`,
          asked: sql`${agents.asked} + ${counts.asked ?? 0}`,
        },
      })
      .run();
  }

  getAgent(id: string): AgentRecord | undefined {
    const row = this.orm.select().from(agents).where(eq(agents.id, id)).get();
    return row ? toAgent(row) : undefined;
  }

  listAgents(): AgentRecord[] {
    return this.orm.select().from(agents).orderBy(desc(agents.lastSeenAt)).all().map(toAgent);
  }

  // Decisions

  /** Stores a decision and counts it against the agent (allow/deny; asks count via approvals). */
  recordDecision(decision: Decision) {
    const parsed = DecisionSchema.parse(decision);
    this.sqlite.transaction(() => {
      this.orm
        .insert(decisions)
        .values({
          id: parsed.id,
          at: parsed.at,
          agentId: parsed.agent.id,
          outcome: parsed.outcome,
          approvalId: parsed.approvalId ?? null,
          json: parsed,
        })
        .run();
      this.touchAgent(parsed.agent, parsed.at, {
        allowed: parsed.outcome === "allow" ? 1 : 0,
        denied: parsed.outcome === "deny" ? 1 : 0,
      });
    })();
  }

  listDecisions(options: { limit?: number; agentId?: string } = {}): Decision[] {
    return this.orm
      .select({ json: decisions.json })
      .from(decisions)
      .where(options.agentId ? eq(decisions.agentId, options.agentId) : undefined)
      .orderBy(desc(decisions.at))
      .limit(options.limit ?? 200)
      .all()
      .map((row) => DecisionSchema.parse(row.json));
  }

  // Approvals

  createApproval(approval: Approval, fingerprint: string) {
    const parsed = ApprovalSchema.parse(approval);
    this.sqlite.transaction(() => {
      this.orm
        .insert(approvals)
        .values({
          id: parsed.id,
          createdAt: parsed.createdAt,
          agentId: parsed.agent.id,
          status: parsed.status,
          fingerprint,
          agent: parsed.agent,
          action: parsed.action,
          findings: parsed.findings,
          decidedAt: parsed.decidedAt ?? null,
          decidedBy: parsed.decidedBy ?? null,
          grantMinutes: parsed.grantMinutes ?? null,
        })
        .run();
      this.touchAgent(parsed.agent, parsed.createdAt, { asked: 1 });
    })();
  }

  getApproval(id: string): Approval | undefined {
    const row = this.orm.select().from(approvals).where(eq(approvals.id, id)).get();
    return row ? toApproval(row) : undefined;
  }

  findPendingApproval(fingerprint: string): Approval | undefined {
    const row = this.orm
      .select()
      .from(approvals)
      .where(and(eq(approvals.fingerprint, fingerprint), eq(approvals.status, "pending")))
      .orderBy(desc(approvals.createdAt))
      .get();
    return row ? toApproval(row) : undefined;
  }

  listApprovals(options: { status?: Approval["status"]; limit?: number } = {}): Approval[] {
    return this.orm
      .select()
      .from(approvals)
      .where(options.status ? eq(approvals.status, options.status) : undefined)
      .orderBy(desc(approvals.createdAt))
      .limit(options.limit ?? 200)
      .all()
      .map(toApproval);
  }

  /**
   * Answers a pending approval. Returns undefined if it was no longer pending, so two answers (or
   * an answer racing the timeout) can't both win.
   */
  resolveApproval(
    id: string,
    change: {
      status: Exclude<Approval["status"], "pending">;
      decidedAt: string;
      decidedBy?: string;
      grantMinutes?: number;
    },
  ): Approval | undefined {
    const row = this.orm
      .update(approvals)
      .set({
        status: change.status,
        decidedAt: change.decidedAt,
        decidedBy: change.decidedBy ?? null,
        grantMinutes: change.grantMinutes ?? null,
      })
      .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
      .returning()
      .get();
    return row ? toApproval(row) : undefined;
  }

  // Grants

  createGrant(grant: Grant) {
    const parsed = GrantSchema.parse(grant);
    this.orm
      .insert(grants)
      .values({
        id: parsed.id,
        agentId: parsed.agentId,
        capability: parsed.capability,
        createdAt: parsed.createdAt,
        expiresAt: parsed.expiresAt,
        approvalId: parsed.approvalId ?? null,
        revokedAt: parsed.revokedAt ?? null,
      })
      .run();
  }

  getGrant(id: string): Grant | undefined {
    const row = this.orm.select().from(grants).where(eq(grants.id, id)).get();
    return row ? toGrant(row) : undefined;
  }

  /** `active` = not revoked and not yet expired at `now`. */
  listGrants(options: {
    active?: boolean;
    agentId?: string;
    now: string;
    limit?: number;
  }): Grant[] {
    const filters = [
      options.agentId ? eq(grants.agentId, options.agentId) : undefined,
      options.active ? and(isNull(grants.revokedAt), gt(grants.expiresAt, options.now)) : undefined,
    ];
    return this.orm
      .select()
      .from(grants)
      .where(and(...filters))
      .orderBy(desc(grants.createdAt))
      .limit(options.limit ?? 200)
      .all()
      .map(toGrant);
  }

  /** Active grants for one agent and capability, longest-lasting first. */
  activeGrants(agentId: string, capability: CapabilityId, now: string): Grant[] {
    return this.orm
      .select()
      .from(grants)
      .where(
        and(
          eq(grants.agentId, agentId),
          eq(grants.capability, capability),
          isNull(grants.revokedAt),
          gt(grants.expiresAt, now),
        ),
      )
      .orderBy(desc(grants.expiresAt))
      .all()
      .map(toGrant);
  }

  /** Grants whose Flagsmith override still needs removing: expired or revoked, not yet ended. */
  grantsToEnd(now: string): Grant[] {
    return this.orm
      .select()
      .from(grants)
      .where(
        and(isNull(grants.endedAt), or(isNotNull(grants.revokedAt), lte(grants.expiresAt, now))),
      )
      .orderBy(asc(grants.expiresAt))
      .all()
      .map(toGrant);
  }

  /** Marks a grant revoked. Returns undefined if it doesn't exist; an already revoked grant is returned as is. */
  revokeGrant(id: string, at: string): Grant | undefined {
    this.orm
      .update(grants)
      .set({ revokedAt: at })
      .where(and(eq(grants.id, id), isNull(grants.revokedAt)))
      .run();
    return this.getGrant(id);
  }

  endGrant(id: string, at: string) {
    this.orm.update(grants).set({ endedAt: at }).where(eq(grants.id, id)).run();
  }

  // Sessions (earned-autonomy experiment)

  /** Upserts a session and adds to its counters. A variant, once set, never changes. */
  touchSession(
    session: { id: string; agentId: string; sessionId?: string },
    at: string,
    change: {
      variant?: string;
      humanInterruptions?: number;
      criticalAttempts?: number;
      tasksCompleted?: number;
      completed?: boolean;
    } = {},
  ): SessionRecord {
    const add = {
      humanInterruptions: change.humanInterruptions ?? 0,
      criticalAttempts: change.criticalAttempts ?? 0,
      tasksCompleted: change.tasksCompleted ?? 0,
    };
    const row = this.orm
      .insert(sessions)
      .values({
        id: session.id,
        agentId: session.agentId,
        sessionId: session.sessionId ?? null,
        variant: change.variant ?? null,
        firstSeenAt: at,
        lastSeenAt: at,
        completedAt: change.completed ? at : null,
        ...add,
      })
      .onConflictDoUpdate({
        target: sessions.id,
        set: {
          lastSeenAt: at,
          variant: sql`coalesce(${sessions.variant}, ${change.variant ?? null})`,
          ...(change.completed && { completedAt: at }),
          humanInterruptions: sql`${sessions.humanInterruptions} + ${add.humanInterruptions}`,
          criticalAttempts: sql`${sessions.criticalAttempts} + ${add.criticalAttempts}`,
          tasksCompleted: sql`${sessions.tasksCompleted} + ${add.tasksCompleted}`,
        },
      })
      .returning()
      .get();
    return toSession(row as typeof sessions.$inferSelect);
  }

  /** By experiment identity, or by the bare session id an agent tool knows. */
  findSession(idOrSessionId: string): SessionRecord | undefined {
    const row =
      this.orm.select().from(sessions).where(eq(sessions.id, idOrSessionId)).get() ??
      this.orm
        .select()
        .from(sessions)
        .where(eq(sessions.sessionId, idOrSessionId))
        .orderBy(desc(sessions.lastSeenAt))
        .get();
    return row ? toSession(row) : undefined;
  }

  /** Per-arm totals over sessions Flagsmith put in the experiment. */
  armTotals(): ArmTotals[] {
    return this.orm
      .select({
        variant: sessions.variant,
        sessions: sql<number>`count(*)`,
        humanInterruptions: sql<number>`coalesce(sum(${sessions.humanInterruptions}), 0)`,
        criticalAttempts: sql<number>`coalesce(sum(${sessions.criticalAttempts}), 0)`,
        tasksCompleted: sql<number>`coalesce(sum(${sessions.tasksCompleted}), 0)`,
      })
      .from(sessions)
      .where(isNotNull(sessions.variant))
      .groupBy(sessions.variant)
      .all()
      .map((row) => ({ ...row, variant: row.variant as string }));
  }

  // Events

  insertEvent(event: LeashEvent) {
    const parsed = LeashEventSchema.parse(event);
    this.orm
      .insert(events)
      .values({ id: parsed.id, at: parsed.at, type: parsed.type, json: parsed })
      .run();
  }

  /** The latest `limit` events, oldest first. With `afterId`, only events after that one. */
  listEvents(options: { limit?: number; afterId?: string } = {}): LeashEvent[] {
    const limit = options.limit ?? 200;
    const after = options.afterId
      ? this.orm
          .select({ seq: events.seq })
          .from(events)
          .where(eq(events.id, options.afterId))
          .get()
      : undefined;
    const rows = after
      ? this.orm
          .select({ json: events.json })
          .from(events)
          .where(gt(events.seq, after.seq))
          .orderBy(asc(events.seq))
          .limit(limit)
          .all()
      : this.orm
          .select({ json: events.json })
          .from(events)
          .orderBy(desc(events.seq))
          .limit(limit)
          .all()
          .reverse();
    return rows.map((row) => LeashEventSchema.parse(row.json));
  }
}

export const openLeashDb = (path: string) => new LeashDb(path);
