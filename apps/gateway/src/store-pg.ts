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
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type {
  ActivityRow,
  AgentRecord,
  ArmTotals,
  SessionChange,
  SessionRecord,
  SessionRef,
  SessionRow,
  SessionTouch,
  Store,
} from "./store";

const {
  agent,
  agentSession,
  agentToken,
  approval,
  decision,
  event,
  grant,
  leashSession,
  sessionActivity,
  user,
} = schema;

const toSessionRow = (row: typeof leashSession.$inferSelect): SessionRow => ({
  key: row.key,
  agentId: row.agentId,
  ...(row.sessionId && { sessionId: row.sessionId }),
  agent: row.agent,
  startedAt: iso(row.startedAt) as string,
  lastActivityAt: iso(row.lastActivityAt) as string,
  ...(row.endedAt && { endedAt: iso(row.endedAt) }),
  ...(row.lastAction && { lastAction: row.lastAction }),
  actions: row.actions,
  risky: row.risky,
  blocked: row.blocked,
});

const toActivity = (row: typeof sessionActivity.$inferSelect): ActivityRow => ({
  id: row.id,
  ...(row.sessionKey && { sessionKey: row.sessionKey }),
  agentId: row.agentId,
  at: iso(row.at) as string,
  kind: row.kind,
  ...(row.action && { action: row.action }),
  ...(row.prompt !== null && { prompt: row.prompt }),
  ...(row.latencyMs !== null && { latencyMs: row.latencyMs }),
  ...(row.stopOn !== null && { stopOn: row.stopOn }),
  ...(row.reason && { reason: row.reason }),
  ...(row.actorUserId && { actorUserId: row.actorUserId }),
});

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

  /**
   * The agent table has no host/branch columns; the agent's latest session carries them, so
   * they're filled in from there.
   */
  private async whereabouts(agentIds?: string[]) {
    const rows = await this.db
      .selectDistinctOn([leashSession.agentId], {
        agentId: leashSession.agentId,
        host: leashSession.host,
        branch: leashSession.branch,
      })
      .from(leashSession)
      .where(
        and(
          eq(leashSession.organizationId, this.org),
          agentIds ? inArray(leashSession.agentId, agentIds) : undefined,
        ),
      )
      .orderBy(leashSession.agentId, desc(leashSession.lastActivityAt));
    return new Map(rows.map((row) => [row.agentId, row]));
  }

  private withWhereabouts(
    record: AgentRecord,
    where: { host: string | null; branch: string | null } | undefined,
  ): AgentRecord {
    if (!where) return record;
    return {
      ...record,
      agent: {
        ...record.agent,
        ...(where.host && { host: where.host }),
        ...(where.branch && { branch: where.branch }),
      },
    };
  }

  async getAgent(id: string) {
    const [row] = await this.db
      .select()
      .from(agent)
      .where(and(eq(agent.organizationId, this.org), eq(agent.id, id)));
    if (!row) return undefined;
    return this.withWhereabouts(this.toAgent(row), (await this.whereabouts([id])).get(id));
  }

  async listAgents() {
    const rows = await this.db
      .select()
      .from(agent)
      .where(eq(agent.organizationId, this.org))
      .orderBy(desc(agent.lastSeenAt));
    const where = await this.whereabouts();
    return rows.map((row) => this.withWhereabouts(this.toAgent(row), where.get(row.id)));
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

  // Sessions (v3)

  async touchLeashSession(touch: SessionTouch, tokenId?: string) {
    const ref = touch.agent;
    const started = date(touch.startedAt ?? touch.at);
    await this.db.transaction(async (tx) => {
      await tx
        .insert(leashSession)
        .values({
          organizationId: this.org,
          key: touch.key,
          agentId: ref.id,
          sessionId: ref.sessionId ?? null,
          agent: ref,
          host: ref.host ?? null,
          repo: ref.repo ?? null,
          branch: ref.branch ?? null,
          startedAt: started,
          lastActivityAt: date(touch.at),
          endedAt: touch.endedAt ? date(touch.endedAt) : null,
          lastAction: touch.lastAction ?? null,
          actions: touch.actions ?? 0,
          risky: touch.risky ?? 0,
          blocked: touch.blocked ?? 0,
        })
        .onConflictDoUpdate({
          target: [leashSession.organizationId, leashSession.key],
          set: {
            agent: ref,
            ...(ref.host && { host: ref.host }),
            ...(ref.repo && { repo: ref.repo }),
            ...(ref.branch && { branch: ref.branch }),
            // Raw values in sql`` aren't typed by postgres-js: cast ISO strings explicitly.
            startedAt: sql`least(${leashSession.startedAt}, ${started.toISOString()}::timestamptz)`,
            lastActivityAt: sql`greatest(${leashSession.lastActivityAt}, ${touch.at}::timestamptz)`,
            ...(touch.endedAt !== undefined && {
              endedAt: touch.endedAt === null ? null : date(touch.endedAt),
            }),
            ...(touch.lastAction && { lastAction: touch.lastAction }),
            actions: sql`${leashSession.actions} + ${touch.actions ?? 0}`,
            risky: sql`${leashSession.risky} + ${touch.risky ?? 0}`,
            blocked: sql`${leashSession.blocked} + ${touch.blocked ?? 0}`,
          },
        });
      await this.touchAgent(tx, ref, touch.at, {}, tokenId);
    });
  }

  async getLeashSession(key: string) {
    const [row] = await this.db
      .select()
      .from(leashSession)
      .where(and(eq(leashSession.organizationId, this.org), eq(leashSession.key, key)));
    return row ? toSessionRow(row) : undefined;
  }

  async listLeashSessions(options: { limit?: number } = {}) {
    const rows = await this.db
      .select()
      .from(leashSession)
      .where(eq(leashSession.organizationId, this.org))
      .orderBy(desc(leashSession.lastActivityAt))
      .limit(options.limit ?? 500);
    return rows.map(toSessionRow);
  }

  async addActivity(rows: ActivityRow[]) {
    if (rows.length === 0) return;
    await this.db.insert(sessionActivity).values(
      rows.map((row) => ({
        id: row.id,
        organizationId: this.org,
        sessionKey: row.sessionKey ?? null,
        agentId: row.agentId,
        at: date(row.at),
        kind: row.kind,
        action: row.action ?? null,
        prompt: row.prompt ?? null,
        latencyMs: row.latencyMs === undefined ? null : Math.round(row.latencyMs),
        stopOn: row.stopOn ?? null,
        reason: row.reason ?? null,
        actorUserId: row.actorUserId ?? null,
      })),
    );
  }

  async listActivity(options: {
    sessionKey?: string;
    agentId?: string;
    kinds?: ActivityRow["kind"][];
    since?: string;
    limit?: number;
  }) {
    const rows = await this.db
      .select()
      .from(sessionActivity)
      .where(
        and(
          eq(sessionActivity.organizationId, this.org),
          options.sessionKey ? eq(sessionActivity.sessionKey, options.sessionKey) : undefined,
          options.agentId ? eq(sessionActivity.agentId, options.agentId) : undefined,
          options.kinds?.length ? inArray(sessionActivity.kind, options.kinds) : undefined,
          options.since ? gt(sessionActivity.at, date(options.since)) : undefined,
        ),
      )
      .orderBy(desc(sessionActivity.at))
      .limit(options.limit ?? 1000);
    return rows.reverse().map(toActivity);
  }

  async sessionDecisions(agentId: string, sessionId: string | undefined, limit = 1000) {
    const session = sql`${decision.json} -> 'agent' ->> 'sessionId'`;
    const rows = await this.db
      .select({ json: decision.json })
      .from(decision)
      .where(
        and(
          eq(decision.organizationId, this.org),
          eq(decision.agentId, agentId),
          sessionId === undefined ? sql`${session} is null` : sql`${session} = ${sessionId}`,
        ),
      )
      .orderBy(desc(decision.at))
      .limit(limit);
    return rows.reverse().flatMap((row) => {
      const parsed = DecisionSchema.safeParse(row.json);
      return parsed.success ? [parsed.data] : [];
    });
  }

  async sessionApprovals(agentId: string, sessionId: string | undefined) {
    const session = sql`${approval.agent} ->> 'sessionId'`;
    const rows = await this.db
      .select()
      .from(approval)
      .where(
        and(
          eq(approval.organizationId, this.org),
          eq(approval.agentId, agentId),
          sessionId === undefined ? sql`${session} is null` : sql`${session} = ${sessionId}`,
        ),
      )
      .orderBy(asc(approval.createdAt));
    return rows.map((row) => ({
      approval: toApproval(row),
      ...(row.decidedByUserId && { decidedByUserId: row.decidedByUserId }),
    }));
  }

  async agentGrants(agentId: string) {
    const rows = await this.db
      .select()
      .from(grant)
      .where(and(eq(grant.organizationId, this.org), eq(grant.agentId, agentId)))
      .orderBy(asc(grant.createdAt));
    return rows.map((row) => ({
      grant: toGrant(row),
      ...(row.grantedByUserId && { grantedByUserId: row.grantedByUserId }),
      ...(row.revokedByUserId && { revokedByUserId: row.revokedByUserId }),
    }));
  }

  async eventsOfType(type: LeashEvent["type"], since: string, until?: string) {
    const rows = await this.db
      .select({ json: event.json })
      .from(event)
      .where(
        and(
          eq(event.organizationId, this.org),
          eq(event.type, type),
          gt(event.at, date(since)),
          until ? lte(event.at, date(until)) : undefined,
        ),
      )
      .orderBy(asc(event.seq))
      .limit(500);
    return rows.flatMap((row) => {
      const parsed = LeashEventSchema.safeParse(row.json);
      return parsed.success ? [parsed.data] : [];
    });
  }

  async agentTokenName(agentId: string) {
    const [row] = await this.db
      .select({ name: agentToken.name })
      .from(agent)
      .innerJoin(agentToken, eq(agent.tokenId, agentToken.id))
      .where(and(eq(agent.organizationId, this.org), eq(agent.id, agentId)));
    return row?.name;
  }
}
