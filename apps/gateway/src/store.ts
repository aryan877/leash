import type {
  ActionInput,
  AgentRef,
  AgentSummary,
  Approval,
  CapabilityId,
  Decision,
  Grant,
  LeashEvent,
} from "@leash/core";

/** An agent as Leash has seen it; the service adds live capability states from Flagsmith. */
export type AgentRecord = Omit<AgentSummary, "capabilities">;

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

export interface SessionRef {
  id: string;
  agentId: string;
  sessionId?: string;
}

export interface SessionChange {
  variant?: string;
  humanInterruptions?: number;
  criticalAttempts?: number;
  tasksCompleted?: number;
  completed?: boolean;
}

/** One agent session as the sidebar shows it (table leash_session). */
export interface SessionRow {
  key: string;
  agentId: string;
  sessionId?: string;
  agent: AgentRef;
  startedAt: string;
  lastActivityAt: string;
  endedAt?: string;
  lastAction?: string;
  actions: number;
  risky: number;
  blocked: number;
}

/** What happened in a session that isn't a decision, approval, grant or event (session_activity). */
export interface ActivityRow {
  id: string;
  /** Null for agent-wide rows (a per-agent stop applies to all its sessions). */
  sessionKey?: string;
  agentId: string;
  at: string;
  kind: "action" | "prompt" | "session_start" | "session_end" | "stop";
  action?: ActionInput;
  prompt?: string;
  latencyMs?: number;
  stopOn?: boolean;
  reason?: string;
  actorUserId?: string;
}

/** An upsert of one session: timestamps widen, counters add, endedAt null clears it. */
export interface SessionTouch {
  key: string;
  agent: AgentRef;
  at: string;
  startedAt?: string;
  endedAt?: string | null;
  lastAction?: string;
  actions?: number;
  risky?: number;
  blocked?: number;
}

/**
 * Everything the gateway keeps, for ONE organisation: every read and write is scoped to it.
 * Timestamps are ISO-8601 strings, and every read returns the zod contract types.
 */
export interface Store {
  readonly organizationId: string;

  /** Stores a decision and counts it against the agent (allow/deny; asks count via approvals). */
  recordDecision(decision: Decision, tokenId?: string): Promise<void>;
  listDecisions(options?: { limit?: number; agentId?: string }): Promise<Decision[]>;
  getAgent(id: string): Promise<AgentRecord | undefined>;
  listAgents(): Promise<AgentRecord[]>;

  createApproval(approval: Approval, fingerprint: string): Promise<void>;
  getApproval(id: string): Promise<Approval | undefined>;
  findPendingApproval(fingerprint: string): Promise<Approval | undefined>;
  listApprovals(options?: { status?: Approval["status"]; limit?: number }): Promise<Approval[]>;
  /** Answers a pending approval; undefined if it was no longer pending (first answer wins). */
  resolveApproval(
    id: string,
    change: {
      status: Exclude<Approval["status"], "pending">;
      decidedAt: string;
      decidedBy?: string;
      decidedByUserId?: string;
      grantMinutes?: number;
    },
  ): Promise<Approval | undefined>;

  createGrant(grant: Grant, grantedByUserId?: string): Promise<void>;
  getGrant(id: string): Promise<Grant | undefined>;
  /** `active` = not revoked and not yet expired at `now`. */
  listGrants(options: {
    active?: boolean;
    agentId?: string;
    now: string;
    limit?: number;
  }): Promise<Grant[]>;
  /** Active grants for one agent and capability, longest-lasting first. */
  activeGrants(agentId: string, capability: CapabilityId, now: string): Promise<Grant[]>;
  /** Expired or revoked grants whose Flagsmith override hasn't been dealt with yet. */
  grantsToEnd(now: string): Promise<Grant[]>;
  /** Marks a grant revoked (an already revoked one is returned as is). */
  revokeGrant(id: string, at: string, byUserId?: string): Promise<Grant | undefined>;
  endGrant(id: string, at: string): Promise<void>;

  insertEvent(event: LeashEvent, actorUserId?: string): Promise<void>;
  /** The latest `limit` events, oldest first. With `afterId`, only events after that one. */
  listEvents(options?: { limit?: number; afterId?: string }): Promise<LeashEvent[]>;

  /** Upserts a session and adds to its counters. A variant, once set, never changes. */
  touchSession(session: SessionRef, at: string, change?: SessionChange): Promise<SessionRecord>;
  /** By experiment identity, or by the bare session id an agent tool knows. */
  findSession(idOrSessionId: string): Promise<SessionRecord | undefined>;
  /** Per-arm totals over sessions Flagsmith put in the experiment. */
  armTotals(): Promise<ArmTotals[]>;

  /** Display name of a console user, for "approved by …". */
  userName(userId: string): Promise<string | undefined>;

  // Sessions (v3)

  /** Upserts the session (and the agent's last-seen time and token). */
  touchLeashSession(touch: SessionTouch, tokenId?: string): Promise<void>;
  getLeashSession(key: string): Promise<SessionRow | undefined>;
  /** Most recently active first. */
  listLeashSessions(options?: { limit?: number }): Promise<SessionRow[]>;
  addActivity(rows: ActivityRow[]): Promise<void>;
  /** Chronological. */
  listActivity(options: {
    sessionKey?: string;
    agentId?: string;
    kinds?: ActivityRow["kind"][];
    since?: string;
    limit?: number;
  }): Promise<ActivityRow[]>;
  /** Decisions of one session (`sessionId` undefined = the agent's session-less ones), oldest first. */
  sessionDecisions(
    agentId: string,
    sessionId: string | undefined,
    limit?: number,
  ): Promise<Decision[]>;
  /** Approvals of one session with who decided them, oldest first. */
  sessionApprovals(
    agentId: string,
    sessionId: string | undefined,
  ): Promise<{ approval: Approval; decidedByUserId?: string }[]>;
  /** An agent's grants with who granted and revoked them, oldest first. */
  agentGrants(
    agentId: string,
  ): Promise<{ grant: Grant; grantedByUserId?: string; revokedByUserId?: string }[]>;
  /** Events of one type in a time window, oldest first. */
  eventsOfType(type: LeashEvent["type"], since: string, until?: string): Promise<LeashEvent[]>;
  /** Name of the agent token the agent last authenticated with. */
  agentTokenName(agentId: string): Promise<string | undefined>;
}
