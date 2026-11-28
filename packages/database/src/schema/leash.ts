/**
 * Leash domain tables. Every row belongs to one organisation; ids that came from the v1 SQLite
 * store (dec_…, apr_…, grt_…, evt_…) stay text. Ported from packages/db/src/schema.ts.
 */
import type { ActionInput, AgentRef, Decision, Finding, LeashEvent } from "@leash/core";
import {
  bigserial,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth";

const orgId = () =>
  text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });

const userRef = (name: string) => text(name).references(() => user.id, { onDelete: "set null" });

const at = (name: string) => timestamp(name, { withTimezone: true });

/** One Flagsmith project per organisation. Secrets are encrypted with LEASH_SECRET (AES-256-GCM). */
export const flagsmithConnection = pgTable("flagsmith_connection", {
  organizationId: orgId().primaryKey(),
  apiUrl: text("api_url").notNull(),
  /** `v1.<iv>.<tag>.<ciphertext>`; see encryptSecret(). */
  adminKey: text("admin_key").notNull(),
  projectId: integer("project_id"),
  environmentKey: text("environment_key"),
  serverKey: text("server_key"),
  healthWebhookUrl: text("health_webhook_url"),
  webhookSecret: text("webhook_secret"),
  status: text("status", { enum: ["pending", "connected", "error"] })
    .notNull()
    .default("pending"),
  /** Last provisioning checklist, step by step, so the UI can show what exists. */
  checklist: jsonb("checklist").$type<ChecklistItem[]>(),
  error: text("error"),
  connectedBy: userRef("connected_by"),
  connectedAt: at("connected_at"),
  createdAt: at("created_at").notNull().defaultNow(),
  updatedAt: at("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export interface ChecklistItem {
  id: string;
  label: string;
  status: "done" | "missing" | "error";
  detail?: string;
}

/** Hooks authenticate with `Bearer lsh_…`; only the SHA-256 of the token is stored. */
export const agentToken = pgTable(
  "agent_token",
  {
    id: text("id").primaryKey(),
    organizationId: orgId(),
    name: text("name").notNull(),
    /** First 10 characters (`lsh_` + 6), safe to show. */
    prefix: text("prefix").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdBy: userRef("created_by"),
    createdAt: at("created_at").notNull().defaultNow(),
    lastUsedAt: at("last_used_at"),
    revokedAt: at("revoked_at"),
  },
  (t) => [
    uniqueIndex("agent_token_hash_uidx").on(t.tokenHash),
    index("agent_token_org_idx").on(t.organizationId),
  ],
);

export const agent = pgTable(
  "agent",
  {
    organizationId: orgId(),
    /** Flagsmith identity, e.g. claude-code@aryans-mac. */
    id: text("id").notNull(),
    tool: text("tool").notNull(),
    owner: text("owner"),
    repo: text("repo"),
    sessionId: text("session_id"),
    /** Token the agent last authenticated with. */
    tokenId: text("token_id").references(() => agentToken.id, { onDelete: "set null" }),
    firstSeenAt: at("first_seen_at").notNull(),
    lastSeenAt: at("last_seen_at").notNull(),
    allowed: integer("allowed").notNull().default(0),
    denied: integer("denied").notNull().default(0),
    asked: integer("asked").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.id] })],
);

export const decision = pgTable(
  "decision",
  {
    id: text("id").primaryKey(),
    organizationId: orgId(),
    at: at("at").notNull(),
    agentId: text("agent_id").notNull(),
    outcome: text("outcome", { enum: ["allow", "deny", "ask"] }).notNull(),
    approvalId: text("approval_id"),
    json: jsonb("json").$type<Decision>().notNull(),
  },
  (t) => [
    index("decision_org_at_idx").on(t.organizationId, t.at),
    index("decision_org_agent_idx").on(t.organizationId, t.agentId, t.at),
  ],
);

export const approval = pgTable(
  "approval",
  {
    id: text("id").primaryKey(),
    organizationId: orgId(),
    createdAt: at("created_at").notNull(),
    agentId: text("agent_id").notNull(),
    status: text("status", { enum: ["pending", "approved", "denied", "expired"] }).notNull(),
    /** Same agent + same action + same capabilities: a retry reuses the pending approval. */
    fingerprint: text("fingerprint").notNull(),
    agent: jsonb("agent").$type<AgentRef>().notNull(),
    action: jsonb("action").$type<ActionInput>().notNull(),
    findings: jsonb("findings").$type<Finding[]>().notNull(),
    decidedAt: at("decided_at"),
    /** Display name at decision time (kept even if the user is deleted). */
    decidedBy: text("decided_by"),
    decidedByUserId: userRef("decided_by_user_id"),
    grantMinutes: integer("grant_minutes"),
  },
  (t) => [
    index("approval_org_status_idx").on(t.organizationId, t.status, t.createdAt),
    index("approval_org_fingerprint_idx").on(t.organizationId, t.fingerprint, t.status),
  ],
);

export const grant = pgTable(
  "grant",
  {
    id: text("id").primaryKey(),
    organizationId: orgId(),
    agentId: text("agent_id").notNull(),
    capability: text("capability").notNull(),
    createdAt: at("created_at").notNull(),
    expiresAt: at("expires_at").notNull(),
    approvalId: text("approval_id"),
    grantedByUserId: userRef("granted_by_user_id"),
    revokedAt: at("revoked_at"),
    revokedByUserId: userRef("revoked_by_user_id"),
    /** When Leash removed (or decided to keep) the Flagsmith override after expiry or revoke. */
    endedAt: at("ended_at"),
  },
  (t) => [
    index("grant_org_agent_idx").on(t.organizationId, t.agentId, t.capability),
    index("grant_org_open_idx").on(t.organizationId, t.endedAt),
  ],
);

export const event = pgTable(
  "event",
  {
    seq: bigserial("seq", { mode: "number" }).primaryKey(),
    id: text("id").notNull().unique(),
    organizationId: orgId(),
    at: at("at").notNull(),
    type: text("type", {
      enum: ["decision", "approval", "grant", "kill", "flagsmith", "health", "activity"],
    }).notNull(),
    /** The person behind a human action (approve, deny, revoke, kill, ship); null for agents. */
    actorUserId: userRef("actor_user_id"),
    json: jsonb("json").$type<LeashEvent>().notNull(),
  },
  (t) => [index("event_org_at_idx").on(t.organizationId, t.at)],
);

/**
 * One agent session as the earned-autonomy experiment sees it. `id` is the Flagsmith identity the
 * experiment buckets: `${agentId}#${sessionId}`, or the agent id when there's no session.
 */
export const agentSession = pgTable(
  "agent_session",
  {
    organizationId: orgId(),
    id: text("id").notNull(),
    agentId: text("agent_id").notNull(),
    sessionId: text("session_id"),
    /** Experiment arm ("ask" or "auto") once Flagsmith exposed this session to it. */
    variant: text("variant"),
    firstSeenAt: at("first_seen_at").notNull(),
    lastSeenAt: at("last_seen_at").notNull(),
    completedAt: at("completed_at"),
    humanInterruptions: integer("human_interruptions").notNull().default(0),
    criticalAttempts: integer("critical_attempts").notNull().default(0),
    tasksCompleted: integer("tasks_completed").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.id] }),
    index("agent_session_org_variant_idx").on(t.organizationId, t.variant),
  ],
);
