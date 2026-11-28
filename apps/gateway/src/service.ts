import {
  type ActionInput,
  type ActivityRequest,
  type AgentDetail,
  type AgentRef,
  type AgentSummary,
  type Approval,
  type ApprovalAnswer,
  type AutonomyExperiment,
  type CapabilityId,
  type CapabilityInfo,
  capabilities,
  capabilityIds,
  classify as coreClassify,
  type DecideRequest,
  type Decision,
  type Finding,
  flagFor,
  type Grant,
  KILL_SWITCH_FLAG,
  type KillSwitch,
  type LeashEvent,
  type SessionStatus,
  type SessionSummary,
  type TimelineItem,
} from "@leash/core";
import {
  type AgentFlags,
  type AgentIdentity,
  AUTONOMY,
  type CapabilityFlag,
  type ExperimentProvider,
  type FlagChange,
  type FlagsProvider,
  parseCapabilityValue,
} from "@leash/flagsmith";
import type { AutonomyState, FlagsmithControl } from "./flagsmith";
import { type HealthChange, HealthMonitor, type HealthOptions } from "./health";
import { explainEvaluation, reasons } from "./reasons";
import type { ActivityRow, SessionRecord, Store } from "./store";

/** An error with an HTTP status the API can return as is. */
export class LeashError extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 409 | 502 | 503,
    message: string,
  ) {
    super(message);
    this.name = "LeashError";
  }
}

/** The person behind a human action (approve, deny, grant, revoke, kill, ship, policy). */
export interface Actor {
  userId?: string;
  name?: string;
  /** Set when an agent token acted; the only such action is turning the kill switch on. */
  tokenId?: string;
}

/** One organisation's Flagsmith: evaluation, admin writes, and Experimentation. */
export interface FlagsmithClients {
  flags: FlagsProvider;
  control: FlagsmithControl;
  experiments?: ExperimentProvider;
}

export interface ServiceOptions extends FlagsmithClients {
  store: Store;
  /** Defaults to core's `classify()`. */
  classify?: (action: ActionInput) => Finding[];
  now?: () => Date;
  /** How long `/v1/decide` with `wait` holds a request for a human. */
  approvalTimeoutMs: number;
  /** Grant length when the human doesn't pick one (still capped per capability). */
  defaultGrantMinutes?: number;
  /** Guardrail thresholds for Feature Health (defaults: 3 critical attempts / 5 min, 15 quiet min). */
  health?: Omit<HealthOptions, "report" | "now">;
  /** Called once for every new approval (e.g. to email the people who can answer it). */
  onApprovalCreated?: (approval: Approval) => void;
  log?: (message: string) => void;
}

/** The catalogue entry plus what Flagsmith says right now (`maxGrantMinutes` is the live value). */
export type CapabilityView = CapabilityInfo & {
  enabledByDefault: boolean;
  mode: "ask" | "deny";
  /** Dashboard link to this flag. */
  flagsmithUrl: string;
};

type EventInput =
  | { type: "decision"; decision: Decision }
  | { type: "approval"; approval: Approval }
  | { type: "grant"; grant: Grant }
  | { type: "kill"; kill: KillSwitch }
  | {
      type: "flagsmith";
      change: { feature: string; enabled?: boolean; identity?: string; changedBy?: string };
    }
  | { type: "health"; health: HealthChange };

type Verdict = { flagsmithReason?: string } & (
  | { outcome: "allow"; reason: string; grantId?: string }
  | { outcome: "deny"; reason: string }
  | { outcome: "ask"; caps: CapabilityId[] }
);

/** The Flagsmith identity the experiment buckets: one per agent session. */
export const sessionIdentity = (agent: AgentRef) =>
  agent.sessionId ? `${agent.id}#${agent.sessionId}` : agent.id;

const sessionOf = (agent: AgentRef) => ({
  id: sessionIdentity(agent),
  agentId: agent.id,
  ...(agent.sessionId && { sessionId: agent.sessionId }),
});

/** "allowed because segment trusted-agents matched (TARGETING_MATCH; segment=trusted-agents)" */
function flagsmithReasonFor(
  verb: string,
  caps: CapabilityId[],
  read: (cap: CapabilityId) => { flag: CapabilityFlag; grant: boolean },
): string | undefined {
  const parts = caps.flatMap((cap) => {
    const { flag, grant } = read(cap);
    if (!flag.evaluation) return [];
    const why = `${explainEvaluation(flag.evaluation, grant)} (${flag.evaluation})`;
    return [caps.length === 1 ? why : `${cap}: ${why}`];
  });
  return parts.length ? `${verb} ${parts.join("; ")}` : undefined;
}

const newId = (prefix: string) =>
  `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;

/** Gateway findings first, then any extra ones the hook found; one per capability + rule. */
export function mergeFindings(...sets: Finding[][]): Finding[] {
  const seen = new Set<string>();
  const merged: Finding[] = [];
  for (const finding of sets.flat()) {
    const key = `${finding.capability}|${finding.rule}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(finding);
  }
  return merged;
}

const capsOf = (findings: Finding[]) => [...new Set(findings.map((f) => f.capability))];

const commandOf = (action: ActionInput) =>
  action.command ?? action.url ?? action.path ?? action.toolName;

/** One line for the sidebar, e.g. "git push --force origin main". */
const oneLine = (text: string, max = 160) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** Flagsmith reports an identity override (a grant, or a per-agent stop) like this. */
const isIdentityOverride = (evaluation?: string) =>
  !!evaluation && /(segment=identity_overrides?|IDENTITY_OVERRIDE)/i.test(evaluation);

const RUNNING_MS = 10 * 60_000;

const identityOf = (agent: AgentRef): AgentIdentity => ({
  id: agent.id,
  tool: agent.tool,
  ...(agent.owner && { owner: agent.owner }),
  ...(agent.repo && { repo: agent.repo }),
});

export class LeashService {
  private readonly store: Store;
  private flags: FlagsProvider;
  private control: FlagsmithControl;
  private experiments: ExperimentProvider | undefined;
  private readonly classify: (action: ActionInput) => Finding[];
  private readonly now: () => Date;
  private readonly log: (message: string) => void;
  private readonly waiters = new Map<string, Set<(approval: Approval) => void>>();
  private readonly listeners = new Set<(event: LeashEvent) => void>();
  private endingQueue: Promise<unknown> = Promise.resolve();
  private lastKill: boolean | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastAutonomyRefresh = 0;
  private lastChange: { key: string; at: number } | undefined;
  /** Who revoked a grant, until the scheduler records its end. */
  private readonly pendingActor = new Map<string, string | undefined>();
  readonly guardrails: HealthMonitor;

  constructor(private readonly options: ServiceOptions) {
    this.store = options.store;
    this.flags = options.flags;
    this.control = options.control;
    this.experiments = options.experiments;
    this.classify = options.classify ?? ((action) => coreClassify(action));
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? ((message) => console.warn(`[leash] ${message}`));
    this.guardrails = new HealthMonitor({
      ...options.health,
      now: () => this.now().getTime(),
      report: (change) => this.reportHealth(change),
    });
  }

  /** Swaps in a new Flagsmith connection without dropping waiting requests or listeners. */
  reconfigure(clients: FlagsmithClients) {
    this.flags = clients.flags;
    this.control = clients.control;
    this.experiments = clients.experiments;
    this.lastKill = undefined;
  }

  // Events

  subscribe(listener: (event: LeashEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  listEvents(options: { limit?: number; afterId?: string } = {}) {
    return this.store.listEvents(options);
  }

  private async emit(input: EventInput, actorUserId?: string): Promise<LeashEvent> {
    const event = {
      ...input,
      id: newId("evt"),
      at: this.iso(),
      ...(actorUserId && { actorUserId }),
    } as LeashEvent;
    await this.store.insertEvent(event, actorUserId);
    this.broadcast(event);
    return event;
  }

  /** Live listeners only (SSE); nothing is stored. */
  private broadcast(event: LeashEvent) {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.log(`event listener failed: ${String(error)}`);
      }
    }
  }

  private iso(offsetMs = 0) {
    return new Date(this.now().getTime() + offsetMs).toISOString();
  }

  // Decisions

  async decide(request: DecideRequest, context: { tokenId?: string } = {}): Promise<Decision> {
    const { agent, action } = request;
    const findings = mergeFindings(this.classify(action), request.findings ?? []);
    let experiment: Decision["experiment"];
    const finish = (verdict: Omit<Decision, "id" | "at" | "agent" | "action" | "findings">) =>
      this.record(
        { agent, action, findings, ...(experiment && { experiment }), ...verdict },
        context.tokenId,
      );

    if (findings.length === 0) {
      return finish({ outcome: "allow", reason: reasons.ordinary(), killSwitch: false });
    }
    // An expired grant must not let anything through, even between scheduler ticks.
    await this.endDueGrants();

    const evaluated = await this.evaluate(agent, action, findings);
    if ("failed" in evaluated) return finish(evaluated.failed);
    const { flags, verdict } = evaluated;
    if (verdict.outcome !== "ask") return finish({ ...verdict, killSwitch: flags.killSwitch });
    const flagsmithReason = verdict.flagsmithReason;

    // Earned autonomy: when read-only production access is the only thing in the way, the
    // session's experiment arm decides whether a human is asked at all.
    if (verdict.caps.length === 1 && verdict.caps[0] === AUTONOMY.capability) {
      const arm = await this.experimentArm(agent);
      if (arm) {
        experiment = { flag: AUTONOMY.flag, variant: arm.variant };
        if (arm.variant === AUTONOMY.treatment) {
          return finish({
            outcome: "allow",
            reason: reasons.autonomyAuto(agent, action, findings),
            killSwitch: false,
            flagsmithReason: `allowed because ${AUTONOMY.flag} put this session in the auto arm${
              arm.reason ? ` (${arm.reason})` : ""
            }`,
          });
        }
      }
    }

    const { approval, created } = await this.openApproval(agent, action, findings);
    if (created) {
      await this.store.touchSession(sessionOf(agent), this.iso(), { humanInterruptions: 1 });
      // A held request is recorded once answered; open its session now so it shows as waiting.
      await this.store.touchLeashSession(
        {
          key: sessionIdentity(agent),
          agent,
          at: approval.createdAt,
          endedAt: null,
          lastAction: oneLine(commandOf(action)),
        },
        context.tokenId,
      );
      this.track("human_interruptions", sessionIdentity(agent));
    }
    if (!request.wait) {
      return finish({
        outcome: "ask",
        reason: reasons.waiting(agent, action, findings, approval.id),
        killSwitch: false,
        approvalId: approval.id,
        ...(flagsmithReason && { flagsmithReason }),
      });
    }

    const answered = await this.waitFor(approval);
    const approvalId = answered.id;
    const by = answered.decidedBy || "A human";
    if (answered.status === "denied") {
      return finish({
        outcome: "deny",
        reason: reasons.deniedByHuman(agent, action, findings, by),
        killSwitch: false,
        approvalId,
      });
    }
    if (answered.status !== "approved") {
      return finish({
        outcome: "deny",
        reason: reasons.timedOut(
          agent,
          action,
          findings,
          Math.round(this.options.approvalTimeoutMs / 1000),
        ),
        killSwitch: false,
        approvalId,
      });
    }
    // Flagsmith stays the source of truth: confirm the new override (and the kill switch) live.
    const confirmed = await this.evaluate(agent, action, findings);
    if ("failed" in confirmed) return finish({ ...confirmed.failed, approvalId });
    const final = confirmed.verdict;
    const confirmedReason = final.flagsmithReason;
    if (final.outcome === "allow") {
      return finish({
        outcome: "allow",
        reason: reasons.approved(agent, findings, by, answered.grantMinutes ?? 0),
        killSwitch: false,
        approvalId,
        ...(final.grantId && { grantId: final.grantId }),
        ...(confirmedReason && { flagsmithReason: confirmedReason }),
      });
    }
    return finish({
      outcome: "deny",
      reason: final.outcome === "deny" ? final.reason : reasons.stillOff(agent, action, findings),
      killSwitch: confirmed.flags.killSwitch,
      approvalId,
      ...(confirmedReason && { flagsmithReason: confirmedReason }),
    });
  }

  private async record(input: Omit<Decision, "id" | "at">, tokenId?: string): Promise<Decision> {
    const decision: Decision = { id: newId("dec"), at: this.iso(), ...input };
    await this.store.recordDecision(decision, tokenId);
    const critical = decision.findings.some((f) => f.severity === "critical");
    await this.store.touchSession(sessionOf(decision.agent), decision.at, {
      criticalAttempts: critical ? 1 : 0,
    });
    if (critical) this.track("critical_attempts", sessionIdentity(decision.agent));
    await this.store.touchLeashSession(
      {
        key: sessionIdentity(decision.agent),
        agent: decision.agent,
        at: decision.at,
        endedAt: null,
        lastAction: oneLine(commandOf(decision.action)),
        actions: 1,
        risky: decision.findings.length ? 1 : 0,
        blocked: decision.outcome === "deny" ? 1 : 0,
      },
      tokenId,
    );
    await this.emit({ type: "decision", decision });
    this.guardrails.onDecision(decision);
    return decision;
  }

  /** The session's arm in the earned-autonomy experiment, or null if it isn't enrolled. */
  private async experimentArm(agent: AgentRef) {
    const experiments = this.experiments;
    if (!experiments) return null;
    const traits: Record<string, string | number> = { agent: agent.id, tool: agent.tool };
    if (agent.owner) traits.owner = agent.owner;
    if (agent.repo) traits.repo = agent.repo;
    try {
      // The experiment's audience is trusted-agents (trust ≥ 2), a trait a human sets on the
      // agent's identity; the session identity Flagsmith buckets needs it too.
      const trust = (await this.control.identity?.(agent.id))?.traits.trust;
      if (typeof trust === "number" || typeof trust === "string") traits.trust = trust;
      const arm = await experiments.getExperimentArm(AUTONOMY.flag, sessionIdentity(agent), traits);
      if (!arm) return null;
      const variant = arm.value === AUTONOMY.treatment ? AUTONOMY.treatment : AUTONOMY.control;
      await this.store.touchSession(sessionOf(agent), this.iso(), { variant });
      return { variant, reason: arm.reason };
    } catch (error) {
      // No experiment answer means the normal rule applies: ask.
      this.log(`autonomy experiment unavailable: ${String(error)}`);
      return null;
    }
  }

  private track(event: string, identity: string) {
    try {
      this.experiments?.trackEvent(event, identity);
    } catch (error) {
      this.log(`could not track ${event}: ${String(error)}`);
    }
  }

  /** Reads Flagsmith for this agent and decides without asking anyone. */
  private async evaluate(
    agent: AgentRef,
    action: ActionInput,
    findings: Finding[],
  ): Promise<
    | { flags: AgentFlags; verdict: Verdict }
    | { failed: Omit<Decision, "id" | "at" | "agent" | "action" | "findings"> }
  > {
    let flags: AgentFlags;
    try {
      flags = await this.flags.getAgentFlags(identityOf(agent));
    } catch (error) {
      this.log(`Flagsmith evaluation failed, failing closed: ${String(error)}`);
      const critical = findings.some((f) => f.severity === "critical");
      return {
        failed: critical
          ? {
              outcome: "deny",
              reason: reasons.failClosedCritical(action, findings),
              killSwitch: false,
            }
          : {
              outcome: "ask",
              reason: reasons.failClosedHigh(agent, action, findings),
              killSwitch: false,
            },
      };
    }
    if (flags.killSwitch && isIdentityOverride(flags.killEvaluation)) {
      return {
        flags,
        verdict: {
          outcome: "deny",
          reason: reasons.agentStopped(agent, action, findings, flags.killReason),
          flagsmithReason: `denied because ${KILL_SWITCH_FLAG} is on for ${agent.id}: identity override (${flags.killEvaluation})`,
        },
      };
    }
    if (flags.killSwitch) {
      return {
        flags,
        verdict: {
          outcome: "deny",
          reason: reasons.killSwitch(action, findings, flags.killReason),
          ...(flags.killEvaluation && {
            flagsmithReason: `denied because ${KILL_SWITCH_FLAG} is on: ${explainEvaluation(
              flags.killEvaluation,
              false,
            )} (${flags.killEvaluation})`,
          }),
        },
      };
    }
    const now = this.iso();
    const stale = new Set(
      (await this.store.grantsToEnd(now))
        .filter((g) => g.agentId === agent.id)
        .map((g) => g.capability),
    );
    const denied: CapabilityId[] = [];
    const asks: CapabilityId[] = [];
    const granted = new Set<CapabilityId>();
    let grant: Grant | undefined;
    const caps = capsOf(findings);
    for (const cap of caps) {
      const active = (await this.store.activeGrants(agent.id, cap, now))[0];
      // An override whose grant ended but couldn't be removed yet doesn't count as on.
      const enabled = flags.caps[cap].enabled && (active !== undefined || !stale.has(cap));
      if (enabled) {
        if (active) granted.add(cap);
        if (active && (!grant || active.expiresAt < grant.expiresAt)) grant = active;
      } else if (flags.caps[cap].mode === "deny") {
        denied.push(cap);
      } else {
        asks.push(cap);
      }
    }
    const explain = (verb: string, list: CapabilityId[]) =>
      flagsmithReasonFor(verb, list, (cap) => ({ flag: flags.caps[cap], grant: granted.has(cap) }));
    if (denied.length) {
      const deniedFindings = findings.filter((f) => denied.includes(f.capability));
      const flagsmithReason = explain(`denied: ${denied.join(", ")} off by`, denied);
      return {
        flags,
        verdict: {
          outcome: "deny",
          reason: reasons.denyMode(agent, action, deniedFindings, denied),
          ...(flagsmithReason && { flagsmithReason }),
        },
      };
    }
    if (asks.length) {
      const flagsmithReason = explain(`asking: ${asks.join(", ")} off by`, asks);
      return {
        flags,
        verdict: { outcome: "ask", caps: asks, ...(flagsmithReason && { flagsmithReason }) },
      };
    }
    const flagsmithReason = explain("allowed because", caps);
    return {
      flags,
      verdict: {
        outcome: "allow",
        reason: reasons.enabled(agent, caps, grant?.expiresAt),
        ...(grant && { grantId: grant.id }),
        ...(flagsmithReason && { flagsmithReason }),
      },
    };
  }

  // Approvals

  listApprovals(options: { status?: Approval["status"]; limit?: number } = {}) {
    return this.store.listApprovals(options);
  }

  /** A retry of the same action by the same agent joins the approval already waiting. */
  private async openApproval(
    agent: AgentRef,
    action: ActionInput,
    findings: Finding[],
  ): Promise<{ approval: Approval; created: boolean }> {
    const fingerprint = new Bun.CryptoHasher("sha256")
      .update(
        JSON.stringify([
          agent.id,
          action.kind,
          action.toolName,
          action.command ?? action.path ?? action.url ?? "",
          capsOf(findings).sort(),
        ]),
      )
      .digest("hex");
    const existing = await this.store.findPendingApproval(fingerprint);
    if (existing) return { approval: existing, created: false };
    const approval: Approval = {
      id: newId("apr"),
      createdAt: this.iso(),
      agent,
      action,
      findings,
      status: "pending",
    };
    await this.store.createApproval(approval, fingerprint);
    await this.emit({ type: "approval", approval });
    try {
      this.options.onApprovalCreated?.(approval);
    } catch (error) {
      this.log(`approval notification failed: ${String(error)}`);
    }
    return { approval, created: true };
  }

  private waitFor(pending: Approval): Promise<Approval> {
    const approvalId = pending.id;
    return new Promise((resolve) => {
      const waiters = this.waiters.get(approvalId) ?? new Set();
      this.waiters.set(approvalId, waiters);
      const settle = (approval: Approval) => {
        clearTimeout(timer);
        waiters.delete(settle);
        if (waiters.size === 0) this.waiters.delete(approvalId);
        resolve(approval);
      };
      const timer = setTimeout(() => {
        this.expireApproval(approvalId).catch((error) => {
          // Still deny; the scheduler expires it once nobody is waiting.
          this.log(`could not expire ${approvalId}: ${String(error)}`);
          settle({ ...pending, status: "expired" });
        });
      }, this.options.approvalTimeoutMs);
      waiters.add(settle);
      // It may have been answered while this request was being evaluated.
      this.store.getApproval(approvalId).then(
        (current) => {
          if (current && current.status !== "pending") settle(current);
        },
        (error) => this.log(`could not re-read ${approvalId}: ${String(error)}`),
      );
    });
  }

  private notify(approval: Approval) {
    for (const settle of [...(this.waiters.get(approval.id) ?? [])]) settle(approval);
  }

  private async expireApproval(approvalId: string) {
    const expired = await this.store.resolveApproval(approvalId, {
      status: "expired",
      decidedAt: this.iso(),
    });
    if (expired) await this.emit({ type: "approval", approval: expired });
    const current = expired ?? (await this.store.getApproval(approvalId));
    if (current) this.notify(current);
  }

  /**
   * A human's answer. Approving writes an identity override in Flagsmith for every capability
   * in the approval first; if Flagsmith refuses, nothing is approved and the human can retry.
   */
  async answerApproval(
    approvalId: string,
    answer: ApprovalAnswer,
    actor: Actor = {},
  ): Promise<Approval> {
    const approval = await this.store.getApproval(approvalId);
    if (!approval) throw new LeashError(404, `There is no approval ${approvalId}.`);
    if (approval.status !== "pending") {
      throw new LeashError(409, `Approval ${approvalId} is already ${approval.status}.`);
    }
    // A signed-in person is named from their account; `by` is only for callers without one.
    const decidedBy =
      (actor.userId ? undefined : answer.by?.trim()) || (await this.actorName(actor));
    const decidedByUserId = actor.userId;
    const decidedAt = this.iso();

    if (answer.decision === "deny") {
      const denied = await this.store.resolveApproval(approvalId, {
        status: "denied",
        decidedAt,
        decidedBy,
        decidedByUserId,
      });
      if (!denied) throw new LeashError(409, `Approval ${approvalId} was answered already.`);
      await this.emit({ type: "approval", approval: denied }, actor.userId);
      this.notify(denied);
      return denied;
    }

    const caps = capsOf(approval.findings);
    const limit = Math.min(...(await this.grantLimits(approval.agent, caps)));
    const minutes = Math.min(
      answer.minutes ?? Math.min(this.options.defaultGrantMinutes ?? 10, limit),
      limit,
    );
    const granted: CapabilityId[] = [];
    try {
      for (const cap of caps) {
        await this.control.grant(approval.agent.id, flagFor(cap));
        granted.push(cap);
      }
    } catch (error) {
      await this.rollback(approval.agent.id, granted);
      throw new LeashError(
        502,
        `Flagsmith refused the override, so nothing was approved: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const approved = await this.store.resolveApproval(approvalId, {
      status: "approved",
      decidedAt,
      decidedBy,
      decidedByUserId,
      grantMinutes: minutes,
    });
    if (!approved) {
      const current = await this.store.getApproval(approvalId);
      // Another approver won: their grants rely on these same overrides.
      if (current?.status !== "approved") await this.rollback(approval.agent.id, granted);
      throw new LeashError(
        409,
        `Approval ${approvalId} was ${current?.status ?? "answered"} while the grant was being written.`,
      );
    }
    const grants = caps.map(
      (capability): Grant => ({
        id: newId("grt"),
        agentId: approval.agent.id,
        capability,
        createdAt: decidedAt,
        expiresAt: this.iso(minutes * 60_000),
        approvalId,
      }),
    );
    for (const grant of grants) await this.store.createGrant(grant, actor.userId);
    await this.emit({ type: "approval", approval: approved }, actor.userId);
    for (const grant of grants) await this.emit({ type: "grant", grant }, actor.userId);
    this.notify(approved);
    return approved;
  }

  /** Trimmed: account names can carry stray spaces, and they end up mid-sentence in reasons. */
  private async actorName(actor: Actor) {
    const name =
      actor.name ??
      (actor.userId ? await this.store.userName(actor.userId).catch(() => undefined) : undefined);
    return name?.trim() || undefined;
  }

  /**
   * A grant without an approval (console or `leash grant`): turns the capability on for the agent
   * in Flagsmith for `minutes`, capped at the flag's maxGrantMinutes.
   */
  async createGrant(
    input: { agentId: string; capability: CapabilityId; minutes: number },
    actor: Actor = {},
  ): Promise<Grant> {
    const known = await this.store.getAgent(input.agentId);
    const agent: AgentRef = known?.agent ?? { id: input.agentId, tool: "other" };
    const [limit = capabilities[input.capability].maxGrantMinutes] = await this.grantLimits(agent, [
      input.capability,
    ]);
    const minutes = Math.max(1, Math.min(input.minutes, limit));
    try {
      await this.control.grant(input.agentId, flagFor(input.capability));
    } catch (error) {
      throw new LeashError(
        502,
        `Flagsmith refused the override: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const grant: Grant = {
      id: newId("grt"),
      agentId: input.agentId,
      capability: input.capability,
      createdAt: this.iso(),
      expiresAt: this.iso(minutes * 60_000),
    };
    await this.store.createGrant(grant, actor.userId);
    await this.emit({ type: "grant", grant }, actor.userId);
    return grant;
  }

  /** Live `maxGrantMinutes` from each flag's remote value, or the catalogue if Flagsmith is down. */
  private async grantLimits(agent: AgentRef, caps: CapabilityId[]) {
    try {
      const flags = await this.flags.getAgentFlags(identityOf(agent));
      return caps.map((cap) => flags.caps[cap].maxGrantMinutes);
    } catch {
      return caps.map((cap) => capabilities[cap].maxGrantMinutes);
    }
  }

  private async rollback(agentId: string, caps: CapabilityId[]) {
    const now = this.iso();
    for (const cap of caps) {
      // An override that an earlier, still-active grant relies on stays.
      if ((await this.store.activeGrants(agentId, cap, now)).length) continue;
      await this.control.ungrant(agentId, flagFor(cap)).catch((error) => {
        this.log(`could not roll back ${cap} for ${agentId}: ${String(error)}`);
      });
    }
  }

  // Grants

  listGrants(options: { active?: boolean; limit?: number } = {}) {
    return this.store.listGrants({ ...options, now: this.iso() });
  }

  async revokeGrant(grantId: string, actor: Actor = {}): Promise<Grant> {
    const grant = await this.store.getGrant(grantId);
    if (!grant) throw new LeashError(404, `There is no grant ${grantId}.`);
    if (!grant.revokedAt && grant.expiresAt > this.iso()) {
      await this.store.revokeGrant(grantId, this.iso(), actor.userId);
      this.pendingActor.set(grantId, actor.userId);
    }
    await this.endDueGrants();
    return (await this.store.getGrant(grantId)) as Grant;
  }

  /**
   * Removes the Flagsmith override of every grant that expired or was revoked, unless another
   * active grant still covers the same agent and capability. Runs one at a time; a failed
   * removal is retried on the next call.
   */
  endDueGrants(): Promise<Grant[]> {
    const run = this.endingQueue.then(async () => {
      const ended: Grant[] = [];
      for (const grant of await this.store.grantsToEnd(this.iso())) {
        const now = this.iso();
        if (!(await this.store.activeGrants(grant.agentId, grant.capability, now)).length) {
          try {
            await this.control.ungrant(grant.agentId, flagFor(grant.capability));
          } catch (error) {
            this.log(`could not remove the override for ${grant.id}, will retry: ${String(error)}`);
            continue;
          }
        }
        await this.store.endGrant(grant.id, now);
        const actorUserId = this.pendingActor.get(grant.id);
        this.pendingActor.delete(grant.id);
        await this.emit({ type: "grant", grant }, actorUserId);
        ended.push(grant);
      }
      return ended;
    });
    this.endingQueue = run.catch(() => undefined);
    return run;
  }

  // Kill switch

  async getKill(): Promise<KillSwitch> {
    try {
      const kill = await this.control.getKill();
      this.lastKill = kill.on;
      return kill;
    } catch (error) {
      throw new LeashError(502, `Could not read the kill switch from Flagsmith: ${String(error)}`);
    }
  }

  async setKill(on: boolean, reason?: string, actor: Actor = {}): Promise<KillSwitch> {
    // Every agent reads this reason when it is refused: one short line, quoted when an agent wrote
    // it so it can't pass for an instruction.
    const line = reason?.replace(/\s+/g, " ").trim().slice(0, 140).trim() || undefined;
    const why = line && actor.tokenId ? `reason given by an agent: ${JSON.stringify(line)}` : line;
    let kill: KillSwitch;
    try {
      kill = await this.control.setKill(on, why);
    } catch (error) {
      throw new LeashError(502, `Could not flip the kill switch in Flagsmith: ${String(error)}`);
    }
    this.lastKill = kill.on;
    await this.emit({ type: "kill", kill }, actor.userId);
    if (!kill.on) this.guardrails.onKillOff((await this.actorName(actor)) ?? "the Leash console");
    return kill;
  }

  /**
   * Backstop for the Flagsmith webhook: notices a kill switch flipped directly in Flagsmith
   * within one scheduler tick.
   */
  async pollKill() {
    try {
      const kill = await this.control.getKill();
      const changed = this.lastKill !== undefined && kill.on !== this.lastKill;
      this.lastKill = kill.on;
      if (changed) {
        await this.emit({ type: "kill", kill });
        if (!kill.on) this.guardrails.onKillOff();
      }
    } catch {
      // Flagsmith is down; decisions fail closed on their own.
    }
  }

  // Flagsmith webhook

  /**
   * A change made in Flagsmith itself (dashboard, CLI, API), pushed by its environment webhook.
   * Flagsmith sends one webhook per saved model, so a single flip can arrive twice; repeats
   * within 5 s are dropped. Returns false for a dropped repeat.
   */
  async onFlagsmithChange(change: FlagChange): Promise<boolean> {
    const key = JSON.stringify([
      change.event,
      change.feature,
      change.identity,
      change.segment,
      change.enabled,
      change.value,
    ]);
    const now = this.now().getTime();
    if (this.lastChange?.key === key && now - this.lastChange.at < 5000) return false;
    this.lastChange = { key, at: now };
    await this.emit({
      type: "flagsmith",
      change: {
        feature: change.feature,
        ...(change.enabled !== undefined && { enabled: change.enabled }),
        ...(change.identity && { identity: change.identity }),
        ...(change.changedBy && { changedBy: change.changedBy }),
      },
    });
    if (change.feature === KILL_SWITCH_FLAG && change.identity) {
      // A per-agent stop (or release) made in the Flagsmith dashboard, or our own coming back.
      const on = change.event === "FLAG_DELETED" ? false : !!change.enabled;
      await this.recordStop(
        change.identity,
        on,
        change.changedBy ? `Changed in Flagsmith by ${change.changedBy}` : "Changed in Flagsmith",
      );
      return true;
    }
    const environmentDefault = !change.identity && !change.segment;
    if (change.feature !== KILL_SWITCH_FLAG || !environmentDefault) return true;
    if (change.enabled === undefined || change.enabled === this.lastKill) return true;
    this.lastKill = change.enabled;
    const changedAt = change.at ? new Date(change.at) : this.now();
    const kill: KillSwitch = {
      on: change.enabled,
      changedAt: Number.isNaN(changedAt.getTime()) ? this.iso() : changedAt.toISOString(),
      ...(change.enabled && change.value?.trim() && { reason: change.value }),
    };
    await this.emit({ type: "kill", kill });
    if (!kill.on) this.guardrails.onKillOff(change.changedBy);
    return true;
  }

  // Feature Health

  private reportHealth(change: HealthChange) {
    this.emit({ type: "health", health: change }).catch((error) =>
      this.log(`could not record a health event: ${String(error)}`),
    );
    this.control
      .reportHealth?.(change)
      .catch((error) =>
        this.log(`could not report ${change.status} for ${change.feature}: ${String(error)}`),
      );
  }

  /** After a restart, picks up features Flagsmith still shows as unhealthy. */
  async restoreHealth() {
    try {
      const unhealthy = (await this.control.unhealthyFeatures?.()) ?? [];
      this.guardrails.seed(
        unhealthy.map((u) => ({ feature: u.feature, lastIncidentAt: Date.parse(u.since) })),
      );
    } catch (error) {
      this.log(`could not read feature health from Flagsmith: ${String(error)}`);
    }
  }

  // Earned autonomy

  /** Marks the session's task done: the experiment's secondary metric. */
  async completeSession(id: string, agent?: AgentRef): Promise<SessionRecord> {
    const known = await this.store.findSession(id);
    const session = known
      ? {
          id: known.id,
          agentId: known.agentId,
          ...(known.sessionId && { sessionId: known.sessionId }),
        }
      : agent
        ? sessionOf(agent)
        : undefined;
    if (!session) {
      throw new LeashError(
        404,
        `Leash hasn't seen session ${id}. Send {"agent": …} in the body to register it.`,
      );
    }
    const record = await this.store.touchSession(session, this.iso(), {
      tasksCompleted: 1,
      completed: true,
    });
    this.track("tasks_completed", session.id);
    await this.experiments?.flushEvents().catch((error) => {
      this.log(`could not flush experiment events: ${String(error)}`);
    });
    return record;
  }

  private async autonomyState(): Promise<AutonomyState | null> {
    try {
      return (await this.control.autonomy?.()) ?? null;
    } catch (error) {
      this.log(`could not read the autonomy experiment: ${String(error)}`);
      return null;
    }
  }

  async autonomy(state?: AutonomyState | null): Promise<AutonomyExperiment> {
    const current = state === undefined ? await this.autonomyState() : state;
    const now = this.now().getTime();
    if (current?.status === "running" && now - this.lastAutonomyRefresh >= 5 * 60_000) {
      // Flagsmith recomputes results at most every 5 minutes; ask for it when we may.
      this.lastAutonomyRefresh = now;
      void this.control.refreshAutonomy?.(current.experimentId).catch(() => undefined);
    }
    const totals = new Map((await this.store.armTotals()).map((arm) => [arm.variant, arm]));
    const arms = [AUTONOMY.control, AUTONOMY.treatment].map(
      (variant) =>
        totals.get(variant) ?? {
          variant,
          sessions: 0,
          humanInterruptions: 0,
          criticalAttempts: 0,
          tasksCompleted: 0,
        },
    );
    const result = current ? readResult(current) : undefined;
    const readout = current ? readProgress(current) : undefined;
    return {
      capability: AUTONOMY.capability,
      flag: AUTONOMY.flag,
      status: !current
        ? "not_created"
        : current.status === "running" || current.status === "completed"
          ? current.status
          : "draft",
      hypothesis: AUTONOMY.hypothesis,
      arms,
      ...(result && { result }),
      ...(readout && { flagsmith: readout }),
      ...(current && { flagsmithUrl: current.url }),
    };
  }

  /**
   * If the auto arm won (95% chance to cut interruptions, guardrail holding), make read-only
   * production access a standing permission for trusted agents and end the experiment.
   */
  async shipAutonomy(actor: Actor = {}): Promise<AutonomyExperiment> {
    const state = await this.autonomyState();
    const view = await this.autonomy(state);
    if (!state || view.status !== "running") {
      throw new LeashError(
        409,
        `The experiment is ${view.status.replace("_", " ")}, so there is nothing to ship.`,
      );
    }
    const result = view.result;
    if (!result) {
      throw new LeashError(
        409,
        "Flagsmith has no result yet: it needs at least 50 exposed sessions per arm, and recomputes every 5 minutes.",
      );
    }
    if (result.chanceToWin < 0.95 || result.guardrailOk === false) {
      throw new LeashError(
        409,
        `The auto arm hasn't won: ${Math.round(result.chanceToWin * 100)}% chance it cuts human interruptions (needs 95%)${
          result.guardrailOk === false ? ", and critical attempts went up" : ""
        }.`,
      );
    }
    try {
      await this.control.shipAutonomy?.(state.experimentId);
    } catch (error) {
      throw new LeashError(502, `Flagsmith refused to ship the experiment: ${String(error)}`);
    }
    await this.emit(
      {
        type: "flagsmith",
        change: {
          feature: flagFor(AUTONOMY.capability),
          enabled: true,
          ...((await this.actorName(actor)) && { changedBy: await this.actorName(actor) }),
        },
      },
      actor.userId,
    );
    return this.autonomy();
  }

  // Sessions (v3)

  /**
   * Background activity from the hook (ordinary actions, prompts, session start/end): stored
   * and folded into the session row. Never blocks a decision.
   */
  async recordActivity(request: ActivityRequest, context: { tokenId?: string } = {}) {
    const { agent } = request;
    const key = sessionIdentity(agent);
    const now = this.iso();
    const items = request.items
      .map((item) => ({
        ...item,
        at: Number.isNaN(Date.parse(item.at)) ? now : new Date(item.at).toISOString(),
      }))
      .sort((a, b) => a.at.localeCompare(b.at));
    const rows: ActivityRow[] = items.flatMap((item) =>
      item.kind === "action" && !item.action
        ? []
        : [
            {
              id: newId("act"),
              sessionKey: key,
              agentId: agent.id,
              at: item.at,
              kind: item.kind,
              ...(item.action && { action: item.action }),
              ...(item.prompt !== undefined && { prompt: item.prompt.slice(0, 2000) }),
              ...(item.latencyMs !== undefined && { latencyMs: item.latencyMs }),
            },
          ],
    );
    await this.store.addActivity(rows);
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) return;
    const lastAction = items.filter((item) => item.kind === "action" && item.action).at(-1)?.action;
    await this.store.touchLeashSession(
      {
        key,
        agent,
        at: last.at,
        startedAt: first.at,
        endedAt: last.kind === "session_end" ? last.at : null,
        ...(lastAction && { lastAction: oneLine(commandOf(lastAction)) }),
        actions: rows.filter((row) => row.kind === "action").length,
      },
      context.tokenId,
    );
    // SSE only: the items are already stored as timeline rows, and keeping every batch in the
    // event history would crowd decisions out of /v1/events.
    this.broadcast({
      type: "activity",
      id: newId("evt"),
      at: now,
      sessionKey: key,
      agent,
      items: request.items,
    });
  }

  /**
   * The sidebar: waiting (pending approvals, soonest timeout first), then running (activity in
   * the last 10 minutes), quiet and stopped, each most recent first.
   */
  async listSessions(
    options: { status?: SessionStatus; limit?: number } = {},
  ): Promise<SessionSummary[]> {
    const now = this.now().getTime();
    const [rows, pending, stops] = await Promise.all([
      this.store.listLeashSessions({ limit: 500 }),
      this.store.listApprovals({ status: "pending", limit: 500 }),
      this.store.listActivity({ kinds: ["stop"], limit: 1000 }),
    ]);
    const stopped = new Map<string, boolean>();
    for (const stop of stops) stopped.set(stop.agentId, !!stop.stopOn);
    const waiting = new Map<string, SessionSummary["pending"]>();
    for (const approval of [...pending].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      const capability = approval.findings[0]?.capability;
      if (!capability) continue;
      const key = sessionIdentity(approval.agent);
      const list = waiting.get(key) ?? [];
      list.push({
        approvalId: approval.id,
        capability,
        expiresAt: new Date(
          Date.parse(approval.createdAt) + this.options.approvalTimeoutMs,
        ).toISOString(),
      });
      waiting.set(key, list);
    }
    const rank: Record<SessionStatus, number> = { waiting: 0, running: 1, quiet: 2, stopped: 3 };
    const sessions = rows.map((row): SessionSummary => {
      const held = waiting.get(row.key) ?? [];
      const status: SessionStatus = held.length
        ? "waiting"
        : stopped.get(row.agentId)
          ? "stopped"
          : !row.endedAt && now - Date.parse(row.lastActivityAt) < RUNNING_MS
            ? "running"
            : "quiet";
      return {
        key: row.key,
        agent: row.agent,
        status,
        startedAt: row.startedAt,
        lastActivityAt: row.lastActivityAt,
        ...(row.lastAction && { lastAction: row.lastAction }),
        counts: {
          actions: row.actions,
          risky: row.risky,
          blocked: row.blocked,
          waiting: held.length,
        },
        pending: held,
      };
    });
    return sessions
      .filter((session) => !options.status || session.status === options.status)
      .sort((a, b) => {
        if (a.status !== b.status) return rank[a.status] - rank[b.status];
        if (a.status === "waiting") {
          return (a.pending[0]?.expiresAt ?? "").localeCompare(b.pending[0]?.expiresAt ?? "");
        }
        return b.lastActivityAt.localeCompare(a.lastActivityAt);
      })
      .slice(0, options.limit ?? 200);
  }

  /**
   * One session, chronologically: prompts, ordinary actions, decisions, approvals (with who
   * answered), grants, per-agent stops and kill-switch flips during the session, start and end.
   * `after` (an ISO time) returns only newer items, for live updates.
   */
  async timeline(
    key: string,
    options: { after?: string; limit?: number } = {},
  ): Promise<TimelineItem[]> {
    const session = await this.store.getLeashSession(key);
    if (!session) throw new LeashError(404, `There is no session ${key}.`);
    const { agentId, sessionId } = session;
    const since = new Date(Date.parse(session.startedAt) - 1000).toISOString();
    const until = session.endedAt;
    const inWindow = (at: string) => at >= since && (!until || at <= until);
    const [activity, stops, decisions, approvals, grants, kills] = await Promise.all([
      this.store.listActivity({ sessionKey: key, limit: 2000 }),
      this.store.listActivity({ agentId, kinds: ["stop"], since, limit: 200 }),
      this.store.sessionDecisions(agentId, sessionId, 2000),
      this.store.sessionApprovals(agentId, sessionId),
      this.store.agentGrants(agentId),
      this.store.eventsOfType("kill", since, until),
    ]);
    const approvalIds = new Set(approvals.map((a) => a.approval.id));
    const items: TimelineItem[] = [];
    for (const row of activity) {
      if (row.kind === "action" && row.action) {
        items.push({
          type: "action",
          id: row.id,
          at: row.at,
          action: row.action,
          ...(row.latencyMs !== undefined && { latencyMs: row.latencyMs }),
        });
      } else if (row.kind === "prompt") {
        items.push({ type: "prompt", id: row.id, at: row.at, prompt: row.prompt ?? "" });
      } else if (row.kind === "session_start" || row.kind === "session_end") {
        items.push({
          type: "session",
          id: row.id,
          at: row.at,
          phase: row.kind === "session_start" ? "start" : "end",
        });
      }
    }
    for (const stop of stops) {
      if (!inWindow(stop.at)) continue;
      items.push({
        type: "stop",
        id: stop.id,
        at: stop.at,
        on: !!stop.stopOn,
        scope: "agent",
        ...(stop.actorUserId && { actorUserId: stop.actorUserId }),
        ...(stop.reason && { reason: stop.reason }),
      });
    }
    for (const decision of decisions) {
      items.push({ type: "decision", id: decision.id, at: decision.at, decision });
    }
    for (const { approval, decidedByUserId } of approvals) {
      items.push({
        type: "approval",
        id: approval.id,
        at: approval.createdAt,
        approval,
        ...(decidedByUserId && { actorUserId: decidedByUserId }),
      });
    }
    for (const { grant, grantedByUserId } of grants) {
      const ours = grant.approvalId ? approvalIds.has(grant.approvalId) : inWindow(grant.createdAt);
      if (!ours) continue;
      items.push({
        type: "grant",
        id: grant.id,
        at: grant.createdAt,
        grant,
        ...(grantedByUserId && { actorUserId: grantedByUserId }),
      });
    }
    for (const event of kills) {
      if (event.type !== "kill") continue;
      items.push({
        type: "stop",
        id: event.id,
        at: event.at,
        on: event.kill.on,
        scope: "all",
        ...(event.actorUserId && { actorUserId: event.actorUserId }),
        ...(event.kill.reason && { reason: event.kill.reason }),
      });
    }
    const order: Record<TimelineItem["type"], number> = {
      session: 0,
      prompt: 1,
      action: 2,
      decision: 3,
      approval: 4,
      grant: 5,
      stop: 6,
    };
    items.sort((a, b) => a.at.localeCompare(b.at) || order[a.type] - order[b.type]);
    const limit = options.limit ?? 500;
    if (options.after) {
      const after = options.after;
      return items.filter((item) => item.at > after).slice(0, limit);
    }
    return items.slice(-limit);
  }

  /** The inspector: identity, traits, token, and every power with Flagsmith's reason. */
  async agentDetail(agentId: string): Promise<AgentDetail> {
    const record = await this.store.getAgent(agentId);
    if (!record) throw new LeashError(404, `Leash hasn't seen agent ${agentId}.`);
    const now = this.iso();
    const [flags, identity, tokenName, grants] = await Promise.all([
      this.flags.getAgentFlags(identityOf(record.agent)).catch(() => undefined),
      (this.control.identity?.(agentId) ?? Promise.resolve(null)).catch(() => null),
      this.store.agentTokenName(agentId).catch(() => undefined),
      this.store.listGrants({ active: true, agentId, now }),
    ]);
    const stopped = !!flags?.killSwitch && isIdentityOverride(flags.killEvaluation);
    const powers = capabilityIds.map((capability): AgentDetail["powers"][number] => {
      const grant = grants
        .filter((g) => g.capability === capability)
        .sort((a, b) => b.expiresAt.localeCompare(a.expiresAt))[0];
      if (!flags) {
        const critical = capabilities[capability].severity === "critical";
        return {
          capability,
          state: critical ? "denied" : "ask",
          reason: "Flagsmith is unreachable, so Leash fails closed",
        };
      }
      if (flags.killSwitch) {
        return {
          capability,
          state: "stopped",
          reason: stopped ? "this agent is stopped (identity override)" : "the kill switch is on",
        };
      }
      const flag = flags.caps[capability];
      const why = flag.evaluation
        ? flag.evaluation === "STATIC" || flag.evaluation === "DEFAULT"
          ? flag.enabled
            ? "default on"
            : "default off"
          : explainEvaluation(flag.evaluation, !!grant && flag.enabled)
        : undefined;
      const base = { capability, ...(why && { reason: why }) };
      if (flag.enabled && grant) return { ...base, state: "granted", grant };
      if (flag.enabled) return { ...base, state: "allowed" };
      return { ...base, state: flag.mode === "deny" ? "denied" : "ask" };
    });
    return {
      agent: record.agent,
      traits: identity?.traits ?? {},
      ...(tokenName && { tokenName }),
      stopped,
      powers,
      ...(identity?.url && { flagsmithIdentityUrl: identity.url }),
    };
  }

  /**
   * Stops one agent (an identity override of the kill switch in Flagsmith) or releases it.
   * Every decision for that agent is then denied, whatever its grants say.
   */
  async stopAgent(
    agentId: string,
    on: boolean,
    reason?: string,
    actor: Actor = {},
  ): Promise<AgentDetail> {
    if (!(await this.store.getAgent(agentId))) {
      throw new LeashError(404, `Leash hasn't seen agent ${agentId}.`);
    }
    if (!this.control.stopAgent) {
      throw new LeashError(409, "This organisation's Flagsmith connection can't stop one agent.");
    }
    try {
      await this.control.stopAgent(agentId, on, reason);
    } catch (error) {
      throw new LeashError(502, `Flagsmith refused the stop: ${String(error)}`);
    }
    await this.recordStop(agentId, on, reason, actor.userId);
    const name = await this.actorName(actor);
    await this.emit(
      {
        type: "flagsmith",
        change: {
          feature: KILL_SWITCH_FLAG,
          identity: agentId,
          enabled: on,
          ...(name && { changedBy: name }),
        },
      },
      actor.userId,
    );
    return this.agentDetail(agentId);
  }

  /** Records a stop (or release) once: a repeat of the current state, e.g. our own webhook, is ignored. */
  private async recordStop(agentId: string, on: boolean, reason?: string, actorUserId?: string) {
    const last = (await this.store.listActivity({ agentId, kinds: ["stop"], limit: 1 })).at(-1);
    if (last && !!last.stopOn === on) return false;
    await this.store.addActivity([
      {
        id: newId("act"),
        agentId,
        at: this.iso(),
        kind: "stop",
        stopOn: on,
        ...(reason && { reason }),
        ...(actorUserId && { actorUserId }),
      },
    ]);
    return true;
  }

  /** Pending approvals nobody is waiting on any more expire at their timeout (e.g. after a restart). */
  private async expireStaleApprovals() {
    const now = this.now().getTime();
    for (const approval of await this.store.listApprovals({ status: "pending", limit: 200 })) {
      if (this.waiters.has(approval.id)) continue;
      if (Date.parse(approval.createdAt) + this.options.approvalTimeoutMs > now) continue;
      await this.expireApproval(approval.id);
    }
  }

  // Read models

  async capabilities(): Promise<{
    capabilities: CapabilityView[];
    flagsmithUrl: string;
    live: boolean;
  }> {
    let defaults: Awaited<ReturnType<FlagsmithControl["defaults"]>> | undefined;
    try {
      defaults = await this.control.defaults();
    } catch (error) {
      this.log(`could not read capability defaults: ${String(error)}`);
    }
    return {
      capabilities: capabilityIds.map((id) => {
        const info = capabilities[id];
        const live = defaults?.get(info.flag);
        return {
          ...info,
          ...parseCapabilityValue(id, live?.value),
          enabledByDefault: live?.enabled ?? false,
          flagsmithUrl: live
            ? this.control.urls.feature(live.featureId)
            : this.control.urls.features(),
        };
      }),
      flagsmithUrl: this.control.urls.features(),
      live: defaults !== undefined,
    };
  }

  /**
   * A policy change made in Leash, written to Flagsmith: the capability's environment default
   * (on/off) and its remote value (ask/deny, longest grant).
   */
  async setPolicy(
    capability: CapabilityId,
    change: { mode?: "ask" | "deny"; maxGrantMinutes?: number; enabledByDefault?: boolean },
    actor: Actor = {},
  ): Promise<CapabilityView> {
    if (!this.control.setCapability) {
      throw new LeashError(409, "This organisation's Flagsmith connection can't change policies.");
    }
    const view = await this.capabilities();
    const current = view.capabilities.find((c) => c.id === capability) as CapabilityView;
    if (!view.live)
      throw new LeashError(502, "Flagsmith is unreachable, so the policy is unchanged.");
    const enabled = change.enabledByDefault ?? current.enabledByDefault;
    try {
      await this.control.setCapability(flagFor(capability), {
        enabled,
        value: JSON.stringify({
          mode: change.mode ?? current.mode,
          maxGrantMinutes: change.maxGrantMinutes ?? current.maxGrantMinutes,
        }),
      });
    } catch (error) {
      throw new LeashError(502, `Flagsmith refused the policy change: ${String(error)}`);
    }
    const name = await this.actorName(actor);
    await this.emit(
      {
        type: "flagsmith",
        change: { feature: flagFor(capability), enabled, ...(name && { changedBy: name }) },
      },
      actor.userId,
    );
    return (await this.capabilities()).capabilities.find(
      (c) => c.id === capability,
    ) as CapabilityView;
  }

  async agents(): Promise<AgentSummary[]> {
    const now = this.iso();
    return Promise.all(
      (await this.store.listAgents()).map(async (record) => {
        const [flags, active] = await Promise.all([
          this.flags.getAgentFlags(identityOf(record.agent)).catch(() => undefined),
          this.store.listGrants({ active: true, agentId: record.agent.id, now }),
        ]);
        return {
          ...record,
          capabilities: capabilityIds.map((capability) => {
            const grant = active
              .filter((g) => g.capability === capability)
              .sort((a, b) => b.expiresAt.localeCompare(a.expiresAt))[0];
            if (!flags) {
              // Same rule as decisions when Flagsmith is down.
              const critical = capabilities[capability].severity === "critical";
              return { capability, state: critical ? ("denied" as const) : ("ask" as const) };
            }
            const flag = flags.caps[capability];
            if (flags.killSwitch) return { capability, state: "denied" as const };
            if (flag.enabled && grant) {
              return { capability, state: "granted" as const, grantExpiresAt: grant.expiresAt };
            }
            if (flag.enabled) return { capability, state: "allowed" as const };
            return {
              capability,
              state: flag.mode === "deny" ? ("denied" as const) : ("ask" as const),
            };
          }),
        };
      }),
    );
  }

  async health() {
    return { ok: true, flagsmith: await this.flags.ping() };
  }

  // Scheduler

  /** One scheduler beat: end expired grants, watch the kill switch, let quiet features recover. */
  async tick() {
    await Promise.all([
      this.endDueGrants().catch((error) => this.log(`grant expiry failed: ${String(error)}`)),
      this.pollKill(),
      this.expireStaleApprovals().catch((error) =>
        this.log(`approval expiry failed: ${String(error)}`),
      ),
    ]);
    this.guardrails.tick();
  }

  /** Runs `tick()` every 5 s (for a single service; the tenant registry drives many). */
  start(intervalMs = 5000) {
    if (this.timer) return;
    void this.restoreHealth();
    void this.tick();
    this.timer = setInterval(() => void this.tick(), intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}

/** Sessions Flagsmith has counted per arm (ask, auto) and when it last computed them. */
function readProgress(state: AutonomyState): AutonomyExperiment["flagsmith"] {
  if (!state.results) return undefined;
  const metrics = state.results.payload?.metrics ?? [];
  const primary =
    metrics.find((m) => m.metric_id === state.metricIds.human_interruptions) ?? metrics[0];
  const sessions: Record<string, number> = {};
  for (const [variant, stats] of Object.entries(primary?.variants ?? {})) {
    sessions[variant === "control" ? AUTONOMY.control : variant] = stats.n;
  }
  return { ...(state.results.as_of && { asOf: state.results.as_of }), sessions };
}

/** Flagsmith's Bayesian readout for the auto arm against the control (ask) arm. */
function readResult(state: AutonomyState): AutonomyExperiment["result"] {
  const metrics = state.results?.payload?.metrics ?? [];
  const primary = metrics.find((m) => m.metric_id === state.metricIds.human_interruptions);
  const inference = primary?.inference[AUTONOMY.treatment];
  if (!inference) return undefined;
  const guardrail = metrics.find((m) => m.metric_id === state.metricIds.critical_attempts);
  const guardInference = guardrail?.inference[AUTONOMY.treatment];
  let guardrailOk: boolean | undefined;
  if (guardInference) {
    // Lower is better, so chance_to_win is the chance it fell; fail on a 95% chance it rose.
    guardrailOk = 1 - guardInference.chance_to_win < 0.95;
  } else if (guardrail) {
    const control = guardrail.variants.control;
    const treatment = guardrail.variants[AUTONOMY.treatment];
    if (control?.n && treatment?.n) {
      guardrailOk = treatment.sum / treatment.n <= control.sum / control.n;
    }
  }
  return {
    metric: "human_interruptions",
    chanceToWin: inference.chance_to_win,
    lift: inference.lift,
    ...(guardrailOk !== undefined && { guardrailOk }),
  };
}
