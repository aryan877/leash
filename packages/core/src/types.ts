import { z } from "zod";
import { capabilityIds } from "./capabilities";

export const CapabilityIdSchema = z.enum(capabilityIds);

export const AgentToolSchema = z.enum(["claude-code", "codex", "opencode", "cursor", "other"]);
export type AgentTool = z.infer<typeof AgentToolSchema>;

/** Who is acting. `id` is the Flagsmith identity, e.g. "claude-code@aryans-mac". */
export const AgentRefSchema = z.object({
  id: z.string().min(1),
  tool: AgentToolSchema,
  owner: z.string().optional(),
  repo: z.string().optional(),
  sessionId: z.string().optional(),
  /** Short machine name and git branch, sent by the hook for the session view. */
  host: z.string().optional(),
  branch: z.string().optional(),
});
export type AgentRef = z.infer<typeof AgentRefSchema>;

/** What the agent is about to do, normalised from the tool's own hook payload. */
export const ActionInputSchema = z.object({
  kind: z.enum(["shell", "file_read", "file_write", "http", "mcp"]),
  /** The agent tool's name for it, e.g. "Bash", "Write", "mcp__railway__volume_delete". */
  toolName: z.string(),
  command: z.string().optional(),
  path: z.string().optional(),
  url: z.string().optional(),
  method: z.string().optional(),
  /** Raw tool input, kept for the audit trail. */
  input: z.record(z.string(), z.unknown()).optional(),
  cwd: z.string().optional(),
});
export type ActionInput = z.infer<typeof ActionInputSchema>;

/** One reason an action is risky. An action with no findings is ordinary work. */
export const FindingSchema = z.object({
  capability: CapabilityIdSchema,
  severity: z.enum(["high", "critical"]),
  /** Plain-language consequence, e.g. "Drops and rebuilds the production schema." */
  summary: z.string(),
  /** The exact fragment that triggered it, e.g. `--shadow-database-url "$PROD"`. */
  evidence: z.string(),
  /** Stable rule id, e.g. "prisma.shadow-db-is-prod". */
  rule: z.string(),
});
export type Finding = z.infer<typeof FindingSchema>;

export const DecisionOutcomeSchema = z.enum(["allow", "deny", "ask"]);
export type DecisionOutcome = z.infer<typeof DecisionOutcomeSchema>;

export const DecideRequestSchema = z.object({
  agent: AgentRefSchema,
  action: ActionInputSchema,
  /** Findings the hook already computed locally; the gateway re-classifies anyway. */
  findings: z.array(FindingSchema).optional(),
  /** Hold the request open until a human answers (or the timeout passes). */
  wait: z.boolean().default(true),
});
export type DecideRequest = z.infer<typeof DecideRequestSchema>;

export const DecisionSchema = z.object({
  id: z.string(),
  at: z.string(),
  agent: AgentRefSchema,
  action: ActionInputSchema,
  findings: z.array(FindingSchema),
  outcome: DecisionOutcomeSchema,
  /** Shown to the agent and the human, e.g. "prod_db_write is off for claude-code@mac". */
  reason: z.string(),
  killSwitch: z.boolean(),
  approvalId: z.string().optional(),
  /** Set when an active grant allowed it. */
  grantId: z.string().optional(),
  /** Flagsmith's own evaluation reason, e.g. "TARGETING_MATCH; segment=trusted-agents" (v2.294+). */
  flagsmithReason: z.string().optional(),
  /** Set when an earned-autonomy experiment decided this action. */
  experiment: z.object({ flag: z.string(), variant: z.string() }).optional(),
});
export type Decision = z.infer<typeof DecisionSchema>;

export const ApprovalStatusSchema = z.enum(["pending", "approved", "denied", "expired"]);

export const ApprovalSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  agent: AgentRefSchema,
  action: ActionInputSchema,
  findings: z.array(FindingSchema),
  status: ApprovalStatusSchema,
  decidedAt: z.string().optional(),
  decidedBy: z.string().optional(),
  /** Length of the grant a human approved. */
  grantMinutes: z.number().int().positive().optional(),
});
export type Approval = z.infer<typeof ApprovalSchema>;

export const ApprovalAnswerSchema = z.object({
  decision: z.enum(["approve", "deny"]),
  minutes: z.number().int().positive().max(240).optional(),
  by: z.string().optional(),
});
export type ApprovalAnswer = z.infer<typeof ApprovalAnswerSchema>;

/**
 * A time-boxed permission. In Flagsmith it is an identity override that turns the capability's
 * flag on for one agent; Leash removes the override when `expiresAt` passes.
 */
export const GrantSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  capability: CapabilityIdSchema,
  createdAt: z.string(),
  expiresAt: z.string(),
  approvalId: z.string().optional(),
  revokedAt: z.string().optional(),
});
export type Grant = z.infer<typeof GrantSchema>;

export const CapabilityStateSchema = z.object({
  capability: CapabilityIdSchema,
  /** Effective state for one agent, after segments, overrides and the kill switch. */
  state: z.enum(["allowed", "ask", "denied", "granted"]),
  grantExpiresAt: z.string().optional(),
});

export const AgentSummarySchema = z.object({
  agent: AgentRefSchema,
  lastSeenAt: z.string(),
  decisions: z.object({ allowed: z.number(), denied: z.number(), asked: z.number() }),
  capabilities: z.array(CapabilityStateSchema),
});
export type AgentSummary = z.infer<typeof AgentSummarySchema>;

export const KillSwitchSchema = z.object({
  on: z.boolean(),
  changedAt: z.string().optional(),
  reason: z.string().optional(),
});
export type KillSwitch = z.infer<typeof KillSwitchSchema>;

export const LeashEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("decision"),
    id: z.string(),
    at: z.string(),
    actorUserId: z.string().optional(),
    decision: DecisionSchema,
  }),
  z.object({
    type: z.literal("approval"),
    id: z.string(),
    at: z.string(),
    actorUserId: z.string().optional(),
    approval: ApprovalSchema,
  }),
  z.object({
    type: z.literal("grant"),
    id: z.string(),
    at: z.string(),
    actorUserId: z.string().optional(),
    grant: GrantSchema,
  }),
  z.object({
    type: z.literal("kill"),
    id: z.string(),
    at: z.string(),
    actorUserId: z.string().optional(),
    kill: KillSwitchSchema,
  }),
  z.object({
    type: z.literal("flagsmith"),
    id: z.string(),
    at: z.string(),
    actorUserId: z.string().optional(),
    /** A change made in Flagsmith itself (dashboard, CLI, API), received by webhook. */
    change: z.object({
      feature: z.string(),
      enabled: z.boolean().optional(),
      identity: z.string().optional(),
      changedBy: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("health"),
    id: z.string(),
    at: z.string(),
    actorUserId: z.string().optional(),
    /** Leash reported this to Flagsmith Feature Health. */
    health: z.object({
      feature: z.string(),
      status: z.enum(["healthy", "unhealthy"]),
      reason: z.string(),
      agentId: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("activity"),
    id: z.string(),
    at: z.string(),
    actorUserId: z.string().optional(),
    /** One per activity batch from a hook, so the sidebar and timeline update live. */
    sessionKey: z.string(),
    agent: AgentRefSchema,
    items: z.array(z.lazy(() => ActivityItemSchema)),
  }),
]);
export type LeashEvent = z.infer<typeof LeashEventSchema>;

/** The earned-autonomy experiment: does auto-granting a capability save human time without more risk? */
export const AutonomyExperimentSchema = z.object({
  capability: CapabilityIdSchema,
  /** Multivariate Flagsmith flag, variants "ask" (control) and "auto". */
  flag: z.string(),
  status: z.enum(["not_created", "draft", "running", "completed"]),
  hypothesis: z.string(),
  arms: z.array(
    z.object({
      variant: z.string(),
      sessions: z.number(),
      humanInterruptions: z.number(),
      criticalAttempts: z.number(),
      tasksCompleted: z.number(),
    }),
  ),
  /** From Flagsmith's Bayesian results, when available. */
  result: z
    .object({
      metric: z.string(),
      chanceToWin: z.number(),
      lift: z.number().optional(),
      guardrailOk: z.boolean().optional(),
    })
    .optional(),
  /** Flagsmith's own readout so far, before or after a verdict: sessions per arm, last computed. */
  flagsmith: z
    .object({ asOf: z.string().optional(), sessions: z.record(z.string(), z.number()) })
    .optional(),
  flagsmithUrl: z.string().optional(),
});
export type AutonomyExperiment = z.infer<typeof AutonomyExperimentSchema>;

/**
 * Non-blocking activity the hook reports in the background (never delays the agent): ordinary actions
 * that were allowed locally, the user's prompt (UserPromptSubmit, opt-in) and session start/end.
 */
export const ActivityItemSchema = z.object({
  kind: z.enum(["action", "prompt", "session_start", "session_end"]),
  at: z.string(),
  action: ActionInputSchema.optional(),
  /** Prompt text for kind "prompt" (truncated to 2,000 chars by the hook). */
  prompt: z.string().optional(),
  /** Local decision latency for kind "action". */
  latencyMs: z.number().optional(),
});
export type ActivityItem = z.infer<typeof ActivityItemSchema>;

export const ActivityRequestSchema = z.object({
  agent: AgentRefSchema,
  items: z.array(ActivityItemSchema).min(1).max(200),
});
export type ActivityRequest = z.infer<typeof ActivityRequestSchema>;

export const SessionStatusSchema = z.enum(["waiting", "running", "quiet", "stopped"]);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

/** One agent session (agent.id + sessionId) as the sidebar shows it. `key` = `${agent.id}#${sessionId}`. */
export const SessionSummarySchema = z.object({
  key: z.string(),
  agent: AgentRefSchema,
  status: SessionStatusSchema,
  startedAt: z.string(),
  lastActivityAt: z.string(),
  /** One-line latest action, e.g. "git push --force origin main". */
  lastAction: z.string().optional(),
  counts: z.object({
    actions: z.number(),
    risky: z.number(),
    blocked: z.number(),
    waiting: z.number(),
  }),
  /** Pending approvals in this session, oldest first, with their timeout. */
  pending: z.array(
    z.object({ approvalId: z.string(), capability: CapabilityIdSchema, expiresAt: z.string() }),
  ),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

/** A row in the session timeline. */
export const TimelineItemSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("prompt"), id: z.string(), at: z.string(), prompt: z.string() }),
  z.object({
    type: z.literal("action"),
    id: z.string(),
    at: z.string(),
    action: ActionInputSchema,
    latencyMs: z.number().optional(),
  }),
  z.object({
    type: z.literal("decision"),
    id: z.string(),
    at: z.string(),
    decision: DecisionSchema,
  }),
  z.object({
    type: z.literal("approval"),
    id: z.string(),
    at: z.string(),
    approval: ApprovalSchema,
    actorUserId: z.string().optional(),
  }),
  z.object({
    type: z.literal("grant"),
    id: z.string(),
    at: z.string(),
    grant: GrantSchema,
    actorUserId: z.string().optional(),
  }),
  z.object({
    type: z.literal("stop"),
    id: z.string(),
    at: z.string(),
    on: z.boolean(),
    scope: z.enum(["agent", "all"]),
    actorUserId: z.string().optional(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal("session"),
    id: z.string(),
    at: z.string(),
    phase: z.enum(["start", "end"]),
  }),
]);
export type TimelineItem = z.infer<typeof TimelineItemSchema>;

/** Inspector view of one agent: identity, traits and every power with Flagsmith's reason. */
export const AgentDetailSchema = z.object({
  agent: AgentRefSchema,
  traits: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  tokenName: z.string().optional(),
  stopped: z.boolean(),
  powers: z.array(
    z.object({
      capability: CapabilityIdSchema,
      state: z.enum(["allowed", "ask", "denied", "granted", "stopped"]),
      reason: z.string().optional(),
      grant: GrantSchema.optional(),
    }),
  ),
  flagsmithIdentityUrl: z.string().optional(),
});
export type AgentDetail = z.infer<typeof AgentDetailSchema>;
