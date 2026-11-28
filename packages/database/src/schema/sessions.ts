/**
 * Sessions as the v3 console shows them (docs/REDESIGN.md): the sidebar's session list and the
 * timeline's ordinary actions, prompts, session phases and per-agent stops. Owned by the gateway.
 * Decisions, approvals, grants and events stay in their own tables (./leash.ts) and are merged in.
 */
import type { ActionInput, AgentRef } from "@leash/core";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth";

const orgId = () =>
  text("organization_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" });

const at = (name: string) => timestamp(name, { withTimezone: true });

/**
 * One agent session. `key` = `${agentId}#${sessionId}` (the agent id alone when the tool sends no
 * session id), the same identity the earned-autonomy experiment buckets.
 */
export const leashSession = pgTable(
  "leash_session",
  {
    organizationId: orgId(),
    key: text("key").notNull(),
    agentId: text("agent_id").notNull(),
    sessionId: text("session_id"),
    /** Latest AgentRef the hook sent (tool, owner, repo, host, branch). */
    agent: jsonb("agent").$type<AgentRef>().notNull(),
    host: text("host"),
    repo: text("repo"),
    branch: text("branch"),
    startedAt: at("started_at").notNull(),
    lastActivityAt: at("last_activity_at").notNull(),
    endedAt: at("ended_at"),
    /** One line, e.g. "git push --force origin main". */
    lastAction: text("last_action"),
    actions: integer("actions").notNull().default(0),
    risky: integer("risky").notNull().default(0),
    blocked: integer("blocked").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.key] }),
    index("leash_session_org_activity_idx").on(t.organizationId, t.lastActivityAt),
    index("leash_session_org_agent_idx").on(t.organizationId, t.agentId),
  ],
);

/**
 * Timeline rows that have no other home: ordinary actions allowed locally, prompts, session
 * start/end (all from POST /v1/activity) and per-agent stops (an identity override of the kill
 * switch, so `session_key` is null: it applies to every session of the agent).
 */
export const sessionActivity = pgTable(
  "session_activity",
  {
    id: text("id").primaryKey(),
    organizationId: orgId(),
    sessionKey: text("session_key"),
    agentId: text("agent_id").notNull(),
    at: at("at").notNull(),
    kind: text("kind", {
      enum: ["action", "prompt", "session_start", "session_end", "stop"],
    }).notNull(),
    action: jsonb("action").$type<ActionInput>(),
    prompt: text("prompt"),
    latencyMs: integer("latency_ms"),
    /** kind "stop": stopped (true) or released (false). */
    stopOn: boolean("stop_on"),
    reason: text("reason"),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [
    index("session_activity_org_session_idx").on(t.organizationId, t.sessionKey, t.at),
    index("session_activity_org_agent_idx").on(t.organizationId, t.agentId, t.kind, t.at),
  ],
);
