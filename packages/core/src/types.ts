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
    decision: DecisionSchema,
  }),
  z.object({
    type: z.literal("approval"),
    id: z.string(),
    at: z.string(),
    approval: ApprovalSchema,
  }),
  z.object({ type: z.literal("grant"), id: z.string(), at: z.string(), grant: GrantSchema }),
  z.object({ type: z.literal("kill"), id: z.string(), at: z.string(), kill: KillSwitchSchema }),
]);
export type LeashEvent = z.infer<typeof LeashEventSchema>;
