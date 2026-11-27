import {
  type ActionInput,
  type AgentRef,
  type AgentSummary,
  type Approval,
  type ApprovalAnswer,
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
  type KillSwitch,
  type LeashEvent,
} from "@leash/core";
import type { LeashDb } from "@leash/db";
import {
  type AgentFlags,
  type AgentIdentity,
  type FlagsProvider,
  parseCapabilityValue,
} from "@leash/flagsmith";
import type { FlagsmithControl } from "./flagsmith";
import { reasons } from "./reasons";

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

export interface ServiceOptions {
  db: LeashDb;
  flags: FlagsProvider;
  control: FlagsmithControl;
  /** Defaults to core's `classify()`. */
  classify?: (action: ActionInput) => Finding[];
  now?: () => Date;
  /** How long `/v1/decide` with `wait` holds a request for a human. */
  approvalTimeoutMs: number;
  /** Grant length when the human doesn't pick one (still capped per capability). */
  defaultGrantMinutes?: number;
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
  | { type: "kill"; kill: KillSwitch };

type Verdict =
  | { outcome: "allow"; reason: string; grantId?: string }
  | { outcome: "deny"; reason: string }
  | { outcome: "ask" };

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

const identityOf = (agent: AgentRef): AgentIdentity => ({
  id: agent.id,
  tool: agent.tool,
  ...(agent.owner && { owner: agent.owner }),
  ...(agent.repo && { repo: agent.repo }),
});

export class LeashService {
  private readonly db: LeashDb;
  private readonly flags: FlagsProvider;
  private readonly control: FlagsmithControl;
  private readonly classify: (action: ActionInput) => Finding[];
  private readonly now: () => Date;
  private readonly log: (message: string) => void;
  private readonly waiters = new Map<string, Set<(approval: Approval) => void>>();
  private readonly listeners = new Set<(event: LeashEvent) => void>();
  private endingQueue: Promise<unknown> = Promise.resolve();
  private lastKill: boolean | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly options: ServiceOptions) {
    this.db = options.db;
    this.flags = options.flags;
    this.control = options.control;
    this.classify = options.classify ?? ((action) => coreClassify(action));
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? ((message) => console.warn(`[leash] ${message}`));
  }

  // Events

  subscribe(listener: (event: LeashEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  listEvents(options: { limit?: number; afterId?: string } = {}) {
    return this.db.listEvents(options);
  }

  private emit(input: EventInput): LeashEvent {
    const event = { ...input, id: newId("evt"), at: this.iso() } as LeashEvent;
    this.db.insertEvent(event);
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.log(`event listener failed: ${String(error)}`);
      }
    }
    return event;
  }

  private iso(offsetMs = 0) {
    return new Date(this.now().getTime() + offsetMs).toISOString();
  }

  // Decisions

  async decide(request: DecideRequest): Promise<Decision> {
    const { agent, action } = request;
    const findings = mergeFindings(this.classify(action), request.findings ?? []);
    const finish = (verdict: Omit<Decision, "id" | "at" | "agent" | "action" | "findings">) =>
      this.record({ agent, action, findings, ...verdict });

    if (findings.length === 0) {
      return finish({ outcome: "allow", reason: reasons.ordinary(), killSwitch: false });
    }
    // An expired grant must not let anything through, even between scheduler ticks.
    await this.endDueGrants();

    const evaluated = await this.evaluate(agent, action, findings);
    if ("failed" in evaluated) return finish(evaluated.failed);
    const { flags, verdict } = evaluated;
    if (verdict.outcome !== "ask") return finish({ ...verdict, killSwitch: flags.killSwitch });

    const approval = this.openApproval(agent, action, findings);
    if (!request.wait) {
      return finish({
        outcome: "ask",
        reason: reasons.waiting(agent, action, findings, approval.id),
        killSwitch: false,
        approvalId: approval.id,
      });
    }

    const answered = await this.waitFor(approval.id);
    const approvalId = answered.id;
    const by = answered.decidedBy ?? "A human";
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
    if (final.outcome === "allow") {
      return finish({
        outcome: "allow",
        reason: reasons.approved(agent, findings, by, answered.grantMinutes ?? 0),
        killSwitch: false,
        approvalId,
        ...(final.grantId && { grantId: final.grantId }),
      });
    }
    return finish({
      outcome: "deny",
      reason: final.outcome === "deny" ? final.reason : reasons.stillOff(agent, action, findings),
      killSwitch: confirmed.flags.killSwitch,
      approvalId,
    });
  }

  private record(input: Omit<Decision, "id" | "at">): Decision {
    const decision: Decision = { id: newId("dec"), at: this.iso(), ...input };
    this.db.recordDecision(decision);
    this.emit({ type: "decision", decision });
    return decision;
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
    if (flags.killSwitch) {
      return {
        flags,
        verdict: {
          outcome: "deny",
          reason: reasons.killSwitch(action, findings, flags.killReason),
        },
      };
    }
    const now = this.iso();
    const stale = new Set(
      this.db
        .grantsToEnd(now)
        .filter((g) => g.agentId === agent.id)
        .map((g) => g.capability),
    );
    const denied: CapabilityId[] = [];
    let asks = false;
    let grant: Grant | undefined;
    const caps = capsOf(findings);
    for (const cap of caps) {
      const active = this.db.activeGrants(agent.id, cap, now)[0];
      // An override whose grant ended but couldn't be removed yet doesn't count as on.
      const enabled = flags.caps[cap].enabled && (active !== undefined || !stale.has(cap));
      if (enabled) {
        if (active && (!grant || active.expiresAt < grant.expiresAt)) grant = active;
      } else if (flags.caps[cap].mode === "deny") {
        denied.push(cap);
      } else {
        asks = true;
      }
    }
    if (denied.length) {
      const deniedFindings = findings.filter((f) => denied.includes(f.capability));
      return {
        flags,
        verdict: {
          outcome: "deny",
          reason: reasons.denyMode(agent, action, deniedFindings, denied),
        },
      };
    }
    if (asks) return { flags, verdict: { outcome: "ask" } };
    return {
      flags,
      verdict: {
        outcome: "allow",
        reason: reasons.enabled(agent, caps, grant?.expiresAt),
        ...(grant && { grantId: grant.id }),
      },
    };
  }

  // Approvals

  listApprovals(options: { status?: Approval["status"]; limit?: number } = {}) {
    return this.db.listApprovals(options);
  }

  /** A retry of the same action by the same agent joins the approval already waiting. */
  private openApproval(agent: AgentRef, action: ActionInput, findings: Finding[]): Approval {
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
    const existing = this.db.findPendingApproval(fingerprint);
    if (existing) return existing;
    const approval: Approval = {
      id: newId("apr"),
      createdAt: this.iso(),
      agent,
      action,
      findings,
      status: "pending",
    };
    this.db.createApproval(approval, fingerprint);
    this.emit({ type: "approval", approval });
    return approval;
  }

  private waitFor(approvalId: string): Promise<Approval> {
    return new Promise((resolve) => {
      const waiters = this.waiters.get(approvalId) ?? new Set();
      this.waiters.set(approvalId, waiters);
      const settle = (approval: Approval) => {
        clearTimeout(timer);
        waiters.delete(settle);
        if (waiters.size === 0) this.waiters.delete(approvalId);
        resolve(approval);
      };
      const timer = setTimeout(
        () => this.expireApproval(approvalId),
        this.options.approvalTimeoutMs,
      );
      waiters.add(settle);
      // It may have been answered while this request was being evaluated.
      const current = this.db.getApproval(approvalId);
      if (current && current.status !== "pending") settle(current);
    });
  }

  private notify(approval: Approval) {
    for (const settle of [...(this.waiters.get(approval.id) ?? [])]) settle(approval);
  }

  private expireApproval(approvalId: string) {
    const expired = this.db.resolveApproval(approvalId, {
      status: "expired",
      decidedAt: this.iso(),
    });
    if (expired) this.emit({ type: "approval", approval: expired });
    const current = expired ?? this.db.getApproval(approvalId);
    if (current) this.notify(current);
  }

  /**
   * A human's answer. Approving writes an identity override in Flagsmith for every capability
   * in the approval first; if Flagsmith refuses, nothing is approved and the human can retry.
   */
  async answerApproval(approvalId: string, answer: ApprovalAnswer): Promise<Approval> {
    const approval = this.db.getApproval(approvalId);
    if (!approval) throw new LeashError(404, `There is no approval ${approvalId}.`);
    if (approval.status !== "pending") {
      throw new LeashError(409, `Approval ${approvalId} is already ${approval.status}.`);
    }
    const decidedBy = answer.by?.trim() || undefined;
    const decidedAt = this.iso();

    if (answer.decision === "deny") {
      const denied = this.db.resolveApproval(approvalId, {
        status: "denied",
        decidedAt,
        decidedBy,
      });
      if (!denied) throw new LeashError(409, `Approval ${approvalId} was answered already.`);
      this.emit({ type: "approval", approval: denied });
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
    const approved = this.db.resolveApproval(approvalId, {
      status: "approved",
      decidedAt,
      decidedBy,
      grantMinutes: minutes,
    });
    if (!approved) {
      await this.rollback(approval.agent.id, granted);
      throw new LeashError(
        409,
        `Approval ${approvalId} expired while the grant was being written.`,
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
    for (const grant of grants) this.db.createGrant(grant);
    this.emit({ type: "approval", approval: approved });
    for (const grant of grants) this.emit({ type: "grant", grant });
    this.notify(approved);
    return approved;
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
      if (this.db.activeGrants(agentId, cap, now).length) continue;
      await this.control.ungrant(agentId, flagFor(cap)).catch((error) => {
        this.log(`could not roll back ${cap} for ${agentId}: ${String(error)}`);
      });
    }
  }

  // Grants

  listGrants(options: { active?: boolean; limit?: number } = {}) {
    return this.db.listGrants({ ...options, now: this.iso() });
  }

  async revokeGrant(grantId: string): Promise<Grant> {
    const grant = this.db.getGrant(grantId);
    if (!grant) throw new LeashError(404, `There is no grant ${grantId}.`);
    if (!grant.revokedAt && grant.expiresAt > this.iso()) this.db.revokeGrant(grantId, this.iso());
    await this.endDueGrants();
    return this.db.getGrant(grantId) as Grant;
  }

  /**
   * Removes the Flagsmith override of every grant that expired or was revoked, unless another
   * active grant still covers the same agent and capability. Runs one at a time; a failed
   * removal is retried on the next call.
   */
  endDueGrants(): Promise<Grant[]> {
    const run = this.endingQueue.then(async () => {
      const ended: Grant[] = [];
      for (const grant of this.db.grantsToEnd(this.iso())) {
        const now = this.iso();
        if (!this.db.activeGrants(grant.agentId, grant.capability, now).length) {
          try {
            await this.control.ungrant(grant.agentId, flagFor(grant.capability));
          } catch (error) {
            this.log(`could not remove the override for ${grant.id}, will retry: ${String(error)}`);
            continue;
          }
        }
        this.db.endGrant(grant.id, now);
        this.emit({ type: "grant", grant });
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

  async setKill(on: boolean, reason?: string): Promise<KillSwitch> {
    let kill: KillSwitch;
    try {
      kill = await this.control.setKill(on, reason);
    } catch (error) {
      throw new LeashError(502, `Could not flip the kill switch in Flagsmith: ${String(error)}`);
    }
    this.lastKill = kill.on;
    this.emit({ type: "kill", kill });
    return kill;
  }

  /** Notices a kill switch flipped directly in Flagsmith, so the console hears about it too. */
  async pollKill() {
    try {
      const kill = await this.control.getKill();
      if (this.lastKill !== undefined && kill.on !== this.lastKill)
        this.emit({ type: "kill", kill });
      this.lastKill = kill.on;
    } catch {
      // Flagsmith is down; decisions fail closed on their own.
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

  async agents(): Promise<AgentSummary[]> {
    const now = this.iso();
    return Promise.all(
      this.db.listAgents().map(async (record) => {
        const flags = await this.flags
          .getAgentFlags(identityOf(record.agent))
          .catch(() => undefined);
        return {
          ...record,
          capabilities: capabilityIds.map((capability) => {
            const grant = this.db.activeGrants(record.agent.id, capability, now)[0];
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

  /** Every 5 s: end expired grants and watch the kill switch. */
  start(intervalMs = 5000) {
    if (this.timer) return;
    const tick = () => {
      this.endDueGrants().catch((error) => this.log(`grant expiry failed: ${String(error)}`));
      void this.pollKill();
    };
    tick();
    this.timer = setInterval(tick, intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
