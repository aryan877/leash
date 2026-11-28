import type {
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
}
