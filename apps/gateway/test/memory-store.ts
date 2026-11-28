import type { AgentRef, Approval, CapabilityId, Decision, Grant, LeashEvent } from "@leash/core";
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
} from "../src/store";

/** The Store contract in memory, for unit tests: same semantics as PgStore, no Postgres. */
export class MemoryStore implements Store {
  readonly decisions: (Decision & { tokenId?: string })[] = [];
  readonly agents = new Map<string, AgentRecord & { tokenId?: string }>();
  readonly approvals = new Map<
    string,
    Approval & { fingerprint: string; decidedByUserId?: string }
  >();
  readonly grants = new Map<
    string,
    Grant & { grantedByUserId?: string; revokedByUserId?: string; endedAt?: string }
  >();
  readonly events: (LeashEvent & { actorUserId?: string })[] = [];
  readonly sessions = new Map<string, SessionRecord>();
  readonly users = new Map<string, string>();
  readonly leashSessions = new Map<string, SessionRow>();
  readonly activity: ActivityRow[] = [];
  readonly tokens = new Map<string, string>();

  constructor(readonly organizationId = "org_test") {}

  private touchAgent(
    ref: AgentRef,
    at: string,
    counts: { allowed?: number; denied?: number; asked?: number },
    tokenId?: string,
  ) {
    const current = this.agents.get(ref.id);
    const decisions = current?.decisions ?? { allowed: 0, denied: 0, asked: 0 };
    this.agents.set(ref.id, {
      agent: { ...ref },
      lastSeenAt: at,
      decisions: {
        allowed: decisions.allowed + (counts.allowed ?? 0),
        denied: decisions.denied + (counts.denied ?? 0),
        asked: decisions.asked + (counts.asked ?? 0),
      },
      ...((tokenId ?? current?.tokenId) && { tokenId: tokenId ?? current?.tokenId }),
    });
  }

  async recordDecision(decision: Decision, tokenId?: string) {
    this.decisions.push({ ...structuredClone(decision), ...(tokenId && { tokenId }) });
    this.touchAgent(
      decision.agent,
      decision.at,
      {
        allowed: decision.outcome === "allow" ? 1 : 0,
        denied: decision.outcome === "deny" ? 1 : 0,
      },
      tokenId,
    );
  }

  async listDecisions(options: { limit?: number; agentId?: string } = {}) {
    return this.decisions
      .filter((d) => !options.agentId || d.agent.id === options.agentId)
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, options.limit ?? 200)
      .map(({ tokenId: _, ...d }) => d);
  }

  async getAgent(id: string) {
    const found = this.agents.get(id);
    if (!found) return undefined;
    const { tokenId: _, ...record } = found;
    return record;
  }

  async listAgents() {
    return [...this.agents.values()]
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
      .map(({ tokenId: _, ...record }) => record);
  }

  private publicApproval(row: Approval & { fingerprint: string; decidedByUserId?: string }) {
    const { fingerprint: _, decidedByUserId: __, ...approval } = row;
    return structuredClone(approval);
  }

  async createApproval(approval: Approval, fingerprint: string) {
    this.approvals.set(approval.id, { ...structuredClone(approval), fingerprint });
    this.touchAgent(approval.agent, approval.createdAt, { asked: 1 });
  }

  async getApproval(id: string) {
    const row = this.approvals.get(id);
    return row ? this.publicApproval(row) : undefined;
  }

  async findPendingApproval(fingerprint: string) {
    const row = [...this.approvals.values()]
      .filter((a) => a.fingerprint === fingerprint && a.status === "pending")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return row ? this.publicApproval(row) : undefined;
  }

  async listApprovals(options: { status?: Approval["status"]; limit?: number } = {}) {
    return [...this.approvals.values()]
      .filter((a) => !options.status || a.status === options.status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, options.limit ?? 200)
      .map((row) => this.publicApproval(row));
  }

  async resolveApproval(id: string, change: Parameters<Store["resolveApproval"]>[1]) {
    const row = this.approvals.get(id);
    if (row?.status !== "pending") return undefined;
    row.status = change.status;
    row.decidedAt = change.decidedAt;
    if (change.decidedBy) row.decidedBy = change.decidedBy;
    if (change.decidedByUserId) row.decidedByUserId = change.decidedByUserId;
    if (change.grantMinutes) row.grantMinutes = change.grantMinutes;
    return this.publicApproval(row);
  }

  private publicGrant(
    row: Grant & { grantedByUserId?: string; revokedByUserId?: string; endedAt?: string },
  ) {
    const { grantedByUserId: _, revokedByUserId: __, endedAt: ___, ...grant } = row;
    return { ...grant };
  }

  async createGrant(grant: Grant, grantedByUserId?: string) {
    this.grants.set(grant.id, { ...grant, ...(grantedByUserId && { grantedByUserId }) });
  }

  async getGrant(id: string) {
    const row = this.grants.get(id);
    return row ? this.publicGrant(row) : undefined;
  }

  async listGrants(options: { active?: boolean; agentId?: string; now: string; limit?: number }) {
    return [...this.grants.values()]
      .filter((g) => !options.agentId || g.agentId === options.agentId)
      .filter((g) => !options.active || (!g.revokedAt && g.expiresAt > options.now))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, options.limit ?? 200)
      .map((row) => this.publicGrant(row));
  }

  async activeGrants(agentId: string, capability: CapabilityId, now: string) {
    return [...this.grants.values()]
      .filter(
        (g) =>
          g.agentId === agentId && g.capability === capability && !g.revokedAt && g.expiresAt > now,
      )
      .sort((a, b) => b.expiresAt.localeCompare(a.expiresAt))
      .map((row) => this.publicGrant(row));
  }

  async grantsToEnd(now: string) {
    return [...this.grants.values()]
      .filter((g) => !g.endedAt && (g.revokedAt || g.expiresAt <= now))
      .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
      .map((row) => this.publicGrant(row));
  }

  async revokeGrant(id: string, at: string, byUserId?: string) {
    const row = this.grants.get(id);
    if (!row) return undefined;
    if (!row.revokedAt) {
      row.revokedAt = at;
      if (byUserId) row.revokedByUserId = byUserId;
    }
    return this.publicGrant(row);
  }

  async endGrant(id: string, at: string) {
    const row = this.grants.get(id);
    if (row) row.endedAt = at;
  }

  async insertEvent(event: LeashEvent, actorUserId?: string) {
    this.events.push({ ...structuredClone(event), ...(actorUserId && { actorUserId }) });
  }

  async listEvents(options: { limit?: number; afterId?: string } = {}) {
    const limit = options.limit ?? 200;
    const index = options.afterId ? this.events.findIndex((e) => e.id === options.afterId) : -1;
    const list =
      index >= 0 ? this.events.slice(index + 1, index + 1 + limit) : this.events.slice(-limit);
    return list.map((event) => structuredClone(event));
  }

  async touchSession(ref: SessionRef, at: string, change: SessionChange = {}) {
    const current = this.sessions.get(ref.id);
    const next: SessionRecord = {
      id: ref.id,
      agentId: ref.agentId,
      ...((current?.sessionId ?? ref.sessionId) && {
        sessionId: current?.sessionId ?? ref.sessionId,
      }),
      ...((current?.variant ?? change.variant) && { variant: current?.variant ?? change.variant }),
      firstSeenAt: current?.firstSeenAt ?? at,
      lastSeenAt: at,
      ...((change.completed ? at : current?.completedAt) && {
        completedAt: change.completed ? at : current?.completedAt,
      }),
      humanInterruptions: (current?.humanInterruptions ?? 0) + (change.humanInterruptions ?? 0),
      criticalAttempts: (current?.criticalAttempts ?? 0) + (change.criticalAttempts ?? 0),
      tasksCompleted: (current?.tasksCompleted ?? 0) + (change.tasksCompleted ?? 0),
    };
    this.sessions.set(ref.id, next);
    return { ...next };
  }

  async findSession(idOrSessionId: string) {
    const byId = this.sessions.get(idOrSessionId);
    if (byId) return { ...byId };
    const bySession = [...this.sessions.values()]
      .filter((s) => s.sessionId === idOrSessionId)
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))[0];
    return bySession ? { ...bySession } : undefined;
  }

  async armTotals(): Promise<ArmTotals[]> {
    const totals = new Map<string, ArmTotals>();
    for (const s of this.sessions.values()) {
      if (!s.variant) continue;
      const t = totals.get(s.variant) ?? {
        variant: s.variant,
        sessions: 0,
        humanInterruptions: 0,
        criticalAttempts: 0,
        tasksCompleted: 0,
      };
      t.sessions++;
      t.humanInterruptions += s.humanInterruptions;
      t.criticalAttempts += s.criticalAttempts;
      t.tasksCompleted += s.tasksCompleted;
      totals.set(s.variant, t);
    }
    return [...totals.values()];
  }

  async userName(userId: string) {
    return this.users.get(userId);
  }

  async touchLeashSession(touch: SessionTouch, tokenId?: string) {
    const current = this.leashSessions.get(touch.key);
    const startedAt = touch.startedAt ?? touch.at;
    const ref = touch.agent;
    this.leashSessions.set(touch.key, {
      key: touch.key,
      agentId: ref.id,
      ...(ref.sessionId && { sessionId: ref.sessionId }),
      agent: { ...ref },
      startedAt: current && current.startedAt < startedAt ? current.startedAt : startedAt,
      lastActivityAt:
        current && current.lastActivityAt > touch.at ? current.lastActivityAt : touch.at,
      ...((touch.endedAt === undefined ? current?.endedAt : (touch.endedAt ?? undefined)) && {
        endedAt: touch.endedAt === undefined ? current?.endedAt : (touch.endedAt ?? undefined),
      }),
      ...((touch.lastAction ?? current?.lastAction) && {
        lastAction: touch.lastAction ?? current?.lastAction,
      }),
      actions: (current?.actions ?? 0) + (touch.actions ?? 0),
      risky: (current?.risky ?? 0) + (touch.risky ?? 0),
      blocked: (current?.blocked ?? 0) + (touch.blocked ?? 0),
    });
    this.touchAgent(ref, touch.at, {}, tokenId);
  }

  async getLeashSession(key: string) {
    const row = this.leashSessions.get(key);
    return row ? structuredClone(row) : undefined;
  }

  async listLeashSessions(options: { limit?: number } = {}) {
    return [...this.leashSessions.values()]
      .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
      .slice(0, options.limit ?? 500)
      .map((row) => structuredClone(row));
  }

  async addActivity(rows: ActivityRow[]) {
    this.activity.push(...structuredClone(rows));
  }

  async listActivity(options: {
    sessionKey?: string;
    agentId?: string;
    kinds?: ActivityRow["kind"][];
    since?: string;
    limit?: number;
  }) {
    const since = options.since;
    return this.activity
      .filter((row) => !options.sessionKey || row.sessionKey === options.sessionKey)
      .filter((row) => !options.agentId || row.agentId === options.agentId)
      .filter((row) => !options.kinds?.length || options.kinds.includes(row.kind))
      .filter((row) => !since || row.at > since)
      .sort((a, b) => a.at.localeCompare(b.at))
      .slice(-(options.limit ?? 1000))
      .map((row) => structuredClone(row));
  }

  async sessionDecisions(agentId: string, sessionId: string | undefined, limit = 1000) {
    return this.decisions
      .filter((d) => d.agent.id === agentId && d.agent.sessionId === sessionId)
      .sort((a, b) => a.at.localeCompare(b.at))
      .slice(-limit)
      .map(({ tokenId: _, ...d }) => structuredClone(d));
  }

  async sessionApprovals(agentId: string, sessionId: string | undefined) {
    return [...this.approvals.values()]
      .filter((a) => a.agent.id === agentId && a.agent.sessionId === sessionId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((row) => ({
        approval: this.publicApproval(row),
        ...(row.decidedByUserId && { decidedByUserId: row.decidedByUserId }),
      }));
  }

  async agentGrants(agentId: string) {
    return [...this.grants.values()]
      .filter((g) => g.agentId === agentId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((row) => ({
        grant: this.publicGrant(row),
        ...(row.grantedByUserId && { grantedByUserId: row.grantedByUserId }),
        ...(row.revokedByUserId && { revokedByUserId: row.revokedByUserId }),
      }));
  }

  async eventsOfType(type: LeashEvent["type"], since: string, until?: string) {
    return this.events
      .filter((e) => e.type === type && e.at > since && (!until || e.at <= until))
      .map((e) => structuredClone(e));
  }

  async agentTokenName(agentId: string) {
    const tokenId = this.agents.get(agentId)?.tokenId;
    return tokenId ? this.tokens.get(tokenId) : undefined;
  }
}
