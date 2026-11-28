import type { ActionInput, AgentRef, Decision, Finding, LeashEvent } from "@leash/core";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** All timestamps are ISO-8601 UTC strings, so they sort and compare as text. */
export const decisions = sqliteTable(
  "decisions",
  {
    id: text("id").primaryKey(),
    at: text("at").notNull(),
    agentId: text("agent_id").notNull(),
    outcome: text("outcome", { enum: ["allow", "deny", "ask"] }).notNull(),
    approvalId: text("approval_id"),
    json: text("json", { mode: "json" }).$type<Decision>().notNull(),
  },
  (t) => [index("decisions_at").on(t.at), index("decisions_agent").on(t.agentId, t.at)],
);

export const approvals = sqliteTable(
  "approvals",
  {
    id: text("id").primaryKey(),
    createdAt: text("created_at").notNull(),
    agentId: text("agent_id").notNull(),
    status: text("status", { enum: ["pending", "approved", "denied", "expired"] }).notNull(),
    /** Same agent + same action + same capabilities: a retry reuses the pending approval. */
    fingerprint: text("fingerprint").notNull(),
    agent: text("agent", { mode: "json" }).$type<AgentRef>().notNull(),
    action: text("action", { mode: "json" }).$type<ActionInput>().notNull(),
    findings: text("findings", { mode: "json" }).$type<Finding[]>().notNull(),
    decidedAt: text("decided_at"),
    decidedBy: text("decided_by"),
    grantMinutes: integer("grant_minutes"),
  },
  (t) => [
    index("approvals_status").on(t.status, t.createdAt),
    index("approvals_fingerprint").on(t.fingerprint, t.status),
  ],
);

export const grants = sqliteTable(
  "grants",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id").notNull(),
    capability: text("capability").notNull(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    approvalId: text("approval_id"),
    revokedAt: text("revoked_at"),
    /** When Leash removed (or decided to keep) the Flagsmith override after expiry or revoke. */
    endedAt: text("ended_at"),
  },
  (t) => [index("grants_agent").on(t.agentId, t.capability), index("grants_open").on(t.endedAt)],
);

export const agents = sqliteTable("agents", {
  id: text("id").primaryKey(),
  tool: text("tool").notNull(),
  owner: text("owner"),
  repo: text("repo"),
  sessionId: text("session_id"),
  firstSeenAt: text("first_seen_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  allowed: integer("allowed").notNull().default(0),
  denied: integer("denied").notNull().default(0),
  /** Approvals this agent has had to request. */
  asked: integer("asked").notNull().default(0),
});

export const events = sqliteTable(
  "events",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    id: text("id").notNull().unique(),
    at: text("at").notNull(),
    type: text("type", {
      enum: ["decision", "approval", "grant", "kill", "flagsmith", "health"],
    }).notNull(),
    json: text("json", { mode: "json" }).$type<LeashEvent>().notNull(),
  },
  (t) => [index("events_at").on(t.at)],
);

/**
 * One agent session as the earned-autonomy experiment sees it. `id` is the Flagsmith identity the
 * experiment buckets: `${agentId}#${sessionId}`, or the agent id when there's no session.
 */
export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id").notNull(),
    sessionId: text("session_id"),
    /** Experiment arm ("ask" or "auto") once Flagsmith exposed this session to it. */
    variant: text("variant"),
    firstSeenAt: text("first_seen_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    completedAt: text("completed_at"),
    humanInterruptions: integer("human_interruptions").notNull().default(0),
    criticalAttempts: integer("critical_attempts").notNull().default(0),
    tasksCompleted: integer("tasks_completed").notNull().default(0),
  },
  (t) => [index("sessions_variant").on(t.variant), index("sessions_session").on(t.sessionId)],
);

/** Applied on every open, so there is no migration step at runtime. Mirrors the tables above. */
export const migrations = [
  `CREATE TABLE IF NOT EXISTS decisions (
    id TEXT PRIMARY KEY NOT NULL,
    at TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    outcome TEXT NOT NULL,
    approval_id TEXT,
    json TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS decisions_at ON decisions (at)",
  "CREATE INDEX IF NOT EXISTS decisions_agent ON decisions (agent_id, at)",
  `CREATE TABLE IF NOT EXISTS approvals (
    id TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    status TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    agent TEXT NOT NULL,
    action TEXT NOT NULL,
    findings TEXT NOT NULL,
    decided_at TEXT,
    decided_by TEXT,
    grant_minutes INTEGER
  )`,
  "CREATE INDEX IF NOT EXISTS approvals_status ON approvals (status, created_at)",
  "CREATE INDEX IF NOT EXISTS approvals_fingerprint ON approvals (fingerprint, status)",
  `CREATE TABLE IF NOT EXISTS grants (
    id TEXT PRIMARY KEY NOT NULL,
    agent_id TEXT NOT NULL,
    capability TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    approval_id TEXT,
    revoked_at TEXT,
    ended_at TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS grants_agent ON grants (agent_id, capability)",
  "CREATE INDEX IF NOT EXISTS grants_open ON grants (ended_at)",
  `CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY NOT NULL,
    tool TEXT NOT NULL,
    owner TEXT,
    repo TEXT,
    session_id TEXT,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    allowed INTEGER NOT NULL DEFAULT 0,
    denied INTEGER NOT NULL DEFAULT 0,
    asked INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL,
    type TEXT NOT NULL,
    json TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS events_at ON events (at)",
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY NOT NULL,
    agent_id TEXT NOT NULL,
    session_id TEXT,
    variant TEXT,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    completed_at TEXT,
    human_interruptions INTEGER NOT NULL DEFAULT 0,
    critical_attempts INTEGER NOT NULL DEFAULT 0,
    tasks_completed INTEGER NOT NULL DEFAULT 0
  )`,
  "CREATE INDEX IF NOT EXISTS sessions_variant ON sessions (variant)",
  "CREATE INDEX IF NOT EXISTS sessions_session ON sessions (session_id)",
];
