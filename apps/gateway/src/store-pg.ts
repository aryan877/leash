import {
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
import { type Database, schema } from "@leash/database";
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type {
  AgentRecord,
  ArmTotals,
  SessionChange,
  SessionRecord,
  SessionRef,
  Store,
} from "./store";

const { agent, agentSession, approval, decision, event, grant, user } = schema;

const iso = (value: Date | null | undefined) => (value ? value.toISOString() : undefined);
const date = (value: string) => new Date(value);

type ApprovalRow = typeof approval.$inferSelect;
type GrantRow = typeof grant.$inferSelect;

const toApproval = (row: ApprovalRow): Approval =>
  ApprovalSchema.parse({
    id: row.id,
    createdAt: iso(row.createdAt),
    agent: row.agent,
    action: row.action,
    findings: row.findings,
    status: row.status,
    decidedAt: iso(row.decidedAt),
    decidedBy: row.decidedBy ?? undefined,
    grantMinutes: row.grantMinutes ?? undefined,
  });

const toGrant = (row: GrantRow): Grant =>
  GrantSchema.parse({
    id: row.id,
    agentId: row.agentId,
    capability: row.capability,
    createdAt: iso(row.createdAt),
    expiresAt: iso(row.expiresAt),
    approvalId: row.approvalId ?? undefined,
    revokedAt: iso(row.revokedAt),
  });

const toSession = (row: typeof agentSession.$inferSelect): SessionRecord => ({
  id: row.id,
  agentId: row.agentId,
  ...(row.sessionId && { sessionId: row.sessionId }),
  ...(row.variant && { variant: row.variant }),
  firstSeenAt: iso(row.firstSeenAt) as string,
  lastSeenAt: iso(row.lastSeenAt) as string,
  ...(row.completedAt && { completedAt: iso(row.completedAt) }),
  humanInterruptions: row.humanInterruptions,
  criticalAttempts: row.criticalAttempts,
  tasksCompleted: row.tasksCompleted,
});

/** Postgres (packages/database), one organisation at a time. */
export class PgStore implements Store {
  constructor(
    private readonly db: Database,
    readonly organizationId: string,
  ) {}

  private get org() {
    return this.organizationId;
  }

  private async touchAgent(
    tx: Pick<Database, "insert">,
    ref: Decision["agent"],
    at: string,
    counts: { allowed?: number; denied?: number; asked?: number },
    tokenId?: string,
  ) {
    const values = {
      tool: ref.tool,
      owner: ref.owner ?? null,
      repo: ref.repo ?? null,
      sessionId: ref.sessionId ?? null,
      lastSeenAt: date(at),
      ...(tokenId && { tokenId }),
    };
    await tx
      .insert(agent)
      .values({
        organizationId: this.org,
        id: ref.id,
        firstSeenAt: date(at),
        allowed: counts.allowed ?? 0,
        denied: counts.denied ?? 0,
        asked: counts.asked ?? 0,
        ...values,
      })
      .onConflictDoUpdate({
        target: [agent.organizationId, agent.id],
        set: {
          ...values,
          allowed: sql`${agent.allowed} + ${counts.allowed ?? 0}`,
          denied: sql`${agent.denied} + ${counts.denied ?? 0}`,
          asked: sql`${agent.asked} + ${counts.asked ?? 0}`,
        },
      });
  }

  async recordDecision(input: Decision, tokenId?: string) {
    const parsed = DecisionSchema.parse(input);
    await this.db.transaction(async (tx) => {
      await tx.insert(decision).values({
        id: parsed.id,
        organizationId: this.org,
        at: date(parsed.at),
        agentId: parsed.agent.id,
        outcome: parsed.outcome,
        approvalId: parsed.approvalId ?? null,
        json: parsed,
      });
      await this.touchAgent(
        tx,
        parsed.agent,
        parsed.at,
        {
          allowed: parsed.outcome === "allow" ? 1 : 0,
          denied: parsed.outcome === "deny" ? 1 : 0,
        },
        tokenId,
      );
    });
  }

  async listDecisions(options: { limit?: number; agentId?: string } = {}) {
    const rows = await this.db
      .select({ json: decision.json })
      .from(decision)
      .where(
        and(
          eq(decision.organizationId, this.org),
          options.agentId ? eq(decision.agentId, options.agentId) : undefined,
        ),
      )
      .orderBy(desc(decision.at))
      .limit(options.limit ?? 200);
    return rows.flatMap((row) => {
      const parsed = DecisionSchema.safeParse(row.json);
      return parsed.success ? [parsed.data] : [];
    });
  }

  private toAgent(row: typeof agent.$inferSelect): AgentRecord {
    return {
      agent: {
        id: row.id,
        tool: row.tool as AgentRecord["agent"]["tool"],
        ...(row.owner && { owner: row.owner }),
        ...(row.repo && { repo: row.repo }),
        ...(row.sessionId && { sessionId: row.sessionId }),
      },
      lastSeenAt: iso(row.lastSeenAt) as string,
      decisions: { allowed: row.allowed, denied: row.denied, asked: row.asked },
    };
  }

  async getAgent(id: string) {
    const [row] = await this.db
      .select()
      .from(agent)
      .where(and(eq(agent.organizationId, this.org), eq(agent.id, id)));
    return row ? this.toAgent(row) : undefined;
  }

  async listAgents() {
    const rows = await this.db
      .select()
      .from(agent)
      .where(eq(agent.organizationId, this.org))
      .orderBy(desc(agent.lastSeenAt));
    return rows.map((row) => this.toAgent(row));
  }

  async createApproval(input: Approval, fingerprint: string) {
    const parsed = ApprovalSchema.parse(input);
    await this.db.transaction(async (tx) => {
      await tx.insert(approval).values({
        id: parsed.id,
        organizationId: this.org,
        createdAt: date(parsed.createdAt),
        agentId: parsed.agent.id,
        status: parsed.status,
        fingerprint,
        agent: parsed.agent,
        action: parsed.action,
        findings: parsed.findings,
      });
      await this.touchAgent(tx, parsed.agent, parsed.createdAt, { asked: 1 });
    });
  }

  async getApproval(id: string) {
    const [row] = await this.db
      .select()
      .from(approval)
      .where(and(eq(approval.organizationId, this.org), eq(approval.id, id)));
    return row ? toApproval(row) : undefined;
  }

  async findPendingApproval(fingerprint: string) {
    const [row] = await this.db
      .select()
      .from(approval)
      .where(
        and(
          eq(approval.organizationId, this.org),
          eq(approval.fingerprint, fingerprint),
          eq(approval.status, "pending"),
        ),
      )
      .orderBy(desc(approval.createdAt))
      .limit(1);
    return row ? toApproval(row) : undefined;
  }

  async listApprovals(options: { status?: Approval["status"]; limit?: number } = {}) {
    const rows = await this.db
      .select()
      .from(approval)
      .where(
        and(
          eq(approval.organizationId, this.org),
          options.status ? eq(approval.status, options.status) : undefined,
        ),
      )
      .orderBy(desc(approval.createdAt))
      .limit(options.limit ?? 200);
    return rows.map(toApproval);
  }

  async resolveApproval(
    id: string,
    change: Parameters<Store["resolveApproval"]>[1],
  ): Promise<Approval | undefined> {
    const [row] = await this.db
      .update(approval)
      .set({
        status: change.status,
        decidedAt: date(change.decidedAt),
        decidedBy: change.decidedBy ?? null,
        decidedByUserId: change.decidedByUserId ?? null,
        grantMinutes: change.grantMinutes ?? null,
      })
      .where(
        and(
          eq(approval.organizationId, this.org),
          eq(approval.id, id),
          eq(approval.status, "pending"),
        ),
      )
      .returning();
    return row ? toApproval(row) : undefined;
  }

  async createGrant(input: Grant, grantedByUserId?: string) {
    const parsed = GrantSchema.parse(input);
    await this.db.insert(grant).values({
      id: parsed.id,
      organizationId: this.org,
      agentId: parsed.agentId,
      capability: parsed.capability,
      createdAt: date(parsed.createdAt),
      expiresAt: date(parsed.expiresAt),
      approvalId: parsed.approvalId ?? null,
      grantedByUserId: grantedByUserId ?? null,
      revokedAt: parsed.revokedAt ? date(parsed.revokedAt) : null,
    });
  }

  async getGrant(id: string) {
    const [row] = await this.db
      .select()
      .from(grant)
      .where(and(eq(grant.organizationId, this.org), eq(grant.id, id)));
    return row ? toGrant(row) : undefined;
  }

  async listGrants(options: { active?: boolean; agentId?: string; now: string; limit?: number }) {
    const rows = await this.db
      .select()
      .from(grant)
      .where(
        and(
          eq(grant.organizationId, this.org),
          options.agentId ? eq(grant.agentId, options.agentId) : undefined,
          options.active
            ? and(isNull(grant.revokedAt), gt(grant.expiresAt, date(options.now)))
            : undefined,
        ),
      )
      .orderBy(desc(grant.createdAt))
      .limit(options.limit ?? 200);
    return rows.map(toGrant);
  }

  async activeGrants(agentId: string, capability: CapabilityId, now: string) {
    const rows = await this.db
      .select()
      .from(grant)
      .where(
        and(
          eq(grant.organizationId, this.org),
          eq(grant.agentId, agentId),
          eq(grant.capability, capability),
          isNull(grant.revokedAt),
          gt(grant.expiresAt, date(now)),
        ),
      )
      .orderBy(desc(grant.expiresAt));
    return rows.map(toGrant);
  }

  async grantsToEnd(now: string) {
    const rows = await this.db
      .select()
      .from(grant)
      .where(
        and(
          eq(grant.organizationId, this.org),
          isNull(grant.endedAt),
          or(isNotNull(grant.revokedAt), lte(grant.expiresAt, date(now))),
        ),
      )
      .orderBy(asc(grant.expiresAt));
    return rows.map(toGrant);
  }

  async revokeGrant(id: string, at: string, byUserId?: string) {
    await this.db
      .update(grant)
      .set({ revokedAt: date(at), revokedByUserId: byUserId ?? null })
      .where(and(eq(grant.organizationId, this.org), eq(grant.id, id), isNull(grant.revokedAt)));
    return this.getGrant(id);
  }

  async endGrant(id: string, at: string) {
    await this.db
      .update(grant)
      .set({ endedAt: date(at) })
      .where(and(eq(grant.organizationId, this.org), eq(grant.id, id)));
  }

  async insertEvent(input: LeashEvent, actorUserId?: string) {
    const parsed = LeashEventSchema.parse(input);
    await this.db.insert(event).values({
      id: parsed.id,
      organizationId: this.org,
      at: date(parsed.at),
      type: parsed.type,
      actorUserId: actorUserId ?? null,
      json: parsed,
    });
  }

  async listEvents(options: { limit?: number; afterId?: string } = {}) {
    const limit = options.limit ?? 200;
    const scope = eq(event.organizationId, this.org);
    let rows: { json: unknown }[];
    if (options.afterId) {
      const [after] = await this.db
        .select({ seq: event.seq })
        .from(event)
        .where(and(scope, eq(event.id, options.afterId)));
      rows = after
        ? await this.db
            .select({ json: event.json })
            .from(event)
            .where(and(scope, gt(event.seq, after.seq)))
            .orderBy(asc(event.seq))
            .limit(limit)
        : (
            await this.db
              .select({ json: event.json })
              .from(event)
              .where(scope)
              .orderBy(desc(event.seq))
              .limit(limit)
          ).reverse();
    } else {
      rows = (
        await this.db
          .select({ json: event.json })
          .from(event)
          .where(scope)
          .orderBy(desc(event.seq))
          .limit(limit)
      ).reverse();
    }
    // Rows other writers added (e.g. the console in legacy mode) may not match the contract.
    return rows.flatMap((row) => {
      const parsed = LeashEventSchema.safeParse(row.json);
      return parsed.success ? [parsed.data] : [];
    });
  }

  async touchSession(ref: SessionRef, at: string, change: SessionChange = {}) {
    const add = {
      humanInterruptions: change.humanInterruptions ?? 0,
      criticalAttempts: change.criticalAttempts ?? 0,
      tasksCompleted: change.tasksCompleted ?? 0,
    };
    const [row] = await this.db
      .insert(agentSession)
      .values({
        organizationId: this.org,
        id: ref.id,
        agentId: ref.agentId,
        sessionId: ref.sessionId ?? null,
        variant: change.variant ?? null,
        firstSeenAt: date(at),
        lastSeenAt: date(at),
        completedAt: change.completed ? date(at) : null,
        ...add,
      })
      .onConflictDoUpdate({
        target: [agentSession.organizationId, agentSession.id],
        set: {
          lastSeenAt: date(at),
          variant: sql`coalesce(${agentSession.variant}, ${change.variant ?? null})`,
          ...(change.completed && { completedAt: date(at) }),
          humanInterruptions: sql`${agentSession.humanInterruptions} + ${add.humanInterruptions}`,
          criticalAttempts: sql`${agentSession.criticalAttempts} + ${add.criticalAttempts}`,
          tasksCompleted: sql`${agentSession.tasksCompleted} + ${add.tasksCompleted}`,
        },
      })
      .returning();
    return toSession(row as typeof agentSession.$inferSelect);
  }

  async findSession(idOrSessionId: string) {
    const scope = eq(agentSession.organizationId, this.org);
    const [byId] = await this.db
      .select()
      .from(agentSession)
      .where(and(scope, eq(agentSession.id, idOrSessionId)));
    if (byId) return toSession(byId);
    const [bySession] = await this.db
      .select()
      .from(agentSession)
      .where(and(scope, eq(agentSession.sessionId, idOrSessionId)))
      .orderBy(desc(agentSession.lastSeenAt))
      .limit(1);
    return bySession ? toSession(bySession) : undefined;
  }

  async armTotals(): Promise<ArmTotals[]> {
    const rows = await this.db
      .select({
        variant: agentSession.variant,
        sessions: sql<number>`count(*)::int`,
        humanInterruptions: sql<number>`coalesce(sum(${agentSession.humanInterruptions}), 0)::int`,
        criticalAttempts: sql<number>`coalesce(sum(${agentSession.criticalAttempts}), 0)::int`,
        tasksCompleted: sql<number>`coalesce(sum(${agentSession.tasksCompleted}), 0)::int`,
      })
      .from(agentSession)
      .where(and(eq(agentSession.organizationId, this.org), isNotNull(agentSession.variant)))
      .groupBy(agentSession.variant);
    return rows.map((row) => ({ ...row, variant: row.variant as string }));
  }

  async userName(userId: string) {
    const [row] = await this.db
      .select({ name: user.name, email: user.email })
      .from(user)
      .where(eq(user.id, userId));
    return row ? row.name || row.email : undefined;
  }
}
