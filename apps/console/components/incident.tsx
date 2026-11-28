"use client";

import type { ActionInput, AgentRef, Approval, Decision, Finding } from "@leash/core";
import { CheckIcon, HandIcon, type IconProps, ShieldIcon, TimerIcon, XIcon } from "@leash/icons";
import { CodeBlock, cn, formatClock, HighlightedText, Person } from "@leash/ui";
import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import type { Actor } from "@/lib/actors";
import { useActors } from "@/lib/actors";
import type { ConsoleEvent } from "@/lib/api";
import { agentName, capabilityLabels, describeAction, evidenceOf } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { AgentTile, toolLabel } from "./agent";
import { TimeLeft } from "./approval-card";
import { FlagsmithReasonChip } from "./flagsmith";

export type IncidentOutcome = "waiting" | "approved" | "denied" | "expired" | "blocked" | "allowed";

/** One risky thing an agent tried, start to finish: the ask, the answer and the final decision. */
export interface Incident {
  id: string;
  at: string;
  agent: AgentRef;
  action: ActionInput;
  findings: Finding[];
  outcome: IncidentOutcome;
  approval?: Approval;
  /** The decision the agent got back (for a request: the one after the answer). */
  decision?: Decision;
}

export const sessionKeyOf = (agent: AgentRef) => `${agent.id}#${agent.sessionId ?? "default"}`;

const fromApproval = (a: Approval): Incident => ({
  id: a.id,
  at: a.decidedAt ?? a.createdAt,
  agent: a.agent,
  action: a.action,
  findings: a.findings,
  outcome: a.status === "pending" ? "waiting" : a.status,
  approval: a,
});

/**
 * Folds the event log into incidents, newest first. A request and the decision that followed it
 * are one incident; "ask" decisions are represented by their request.
 */
export function incidentsFrom(events: readonly ConsoleEvent[], approvals: readonly Approval[]) {
  const byId = new Map<string, Incident>();
  for (const e of events) {
    if (e.type === "approval" && !byId.has(e.approval.id)) {
      byId.set(e.approval.id, fromApproval(e.approval));
    }
  }
  for (const a of approvals) byId.set(a.id, fromApproval(a));
  for (const e of events) {
    if (e.type !== "decision") continue;
    const d = e.decision;
    if (d.findings.length === 0 || d.outcome === "ask") continue;
    const request = d.approvalId ? byId.get(d.approvalId) : undefined;
    if (request) {
      if (!request.decision) request.decision = d;
      continue;
    }
    byId.set(d.id, {
      id: d.id,
      at: d.at,
      agent: d.agent,
      action: d.action,
      findings: d.findings,
      outcome: d.outcome === "allow" ? "allowed" : "blocked",
      decision: d,
    });
  }
  return [...byId.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

const verb: Record<IncidentOutcome, string> = {
  waiting: "wants to",
  approved: "asked to",
  denied: "asked to",
  expired: "asked to",
  blocked: "tried to",
  allowed: "was allowed to",
};

const tones = {
  amber: "bg-amber-200 text-amber-900",
  green: "bg-green-200 text-green-900",
  red: "bg-red-200 text-red-900",
  gray: "bg-gray-alpha-200 text-gray-900",
};

const outcomeLook: Record<
  IncidentOutcome,
  { icon: ComponentType<IconProps>; tone: keyof typeof tones; label: string }
> = {
  waiting: { icon: HandIcon, tone: "amber", label: "Waiting" },
  approved: { icon: CheckIcon, tone: "green", label: "Approved" },
  denied: { icon: XIcon, tone: "red", label: "Denied" },
  expired: { icon: TimerIcon, tone: "gray", label: "Timed out" },
  blocked: { icon: ShieldIcon, tone: "red", label: "Blocked" },
  allowed: { icon: CheckIcon, tone: "green", label: "Allowed" },
};

export function OutcomeIcon({ outcome, size = 14 }: { outcome: IncidentOutcome; size?: number }) {
  const { icon: Icon, tone } = outcomeLook[outcome];
  return (
    <Icon
      size={size}
      className={
        { amber: "text-waiting", green: "text-allowed", red: "text-blocked", gray: "text-fg-3" }[
          tone
        ]
      }
    />
  );
}

/** "Denied", "Approved · 15m", "Waiting 0:42". */
export function OutcomePill({ incident: i }: { incident: Incident }) {
  if (i.outcome === "waiting" && i.approval) return <TimeLeft approval={i.approval} />;
  const { icon: Icon, tone, label } = outcomeLook[i.outcome];
  const minutes = i.approval?.grantMinutes;
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 font-medium text-12",
        tones[tone],
      )}
    >
      <Icon size={12} />
      {label}
      {i.outcome === "approved" && minutes ? ` · ${minutes}m` : null}
    </span>
  );
}

/** What happened after the agent tried, in one plain sentence. */
function Resolution({ incident: i, actor }: { incident: Incident; actor: Actor | null }) {
  const who = actor ? (
    <Person name={actor.name} image={actor.image} size="xs" />
  ) : (
    <span className="text-fg-2">Someone</span>
  );
  switch (i.outcome) {
    case "waiting":
      return <>Waiting for a teammate to approve or deny.</>;
    case "approved":
      return (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          {who} approved it
          {i.approval?.grantMinutes ? ` for ${i.approval.grantMinutes} min` : ""}; the agent went
          ahead.
        </span>
      );
    case "denied":
      return (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          {who} denied it; the agent was told why.
        </span>
      );
    case "expired":
      return <>Nobody answered in time, so Leash refused it.</>;
    case "blocked":
      return <>{i.decision?.reason ?? "Leash refused it."}</>;
    case "allowed":
      return <>{i.decision?.reason ?? "Allowed by the rules in Flagsmith."}</>;
  }
}

function Footer({ incident: i }: { incident: Incident }) {
  const actors = useActors();
  const actor = i.approval ? actors.approval(i.approval) : null;
  const summary = [...new Set(i.findings.map((f) => f.summary))].join(" ");
  return (
    <div className="mt-1.5 flex flex-col gap-1 text-12 text-fg-3">
      {summary ? <p className="text-pretty text-fg-2">{summary}</p> : null}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 text-pretty">
          <Resolution incident={i} actor={actor} />
        </span>
        {i.decision ? <FlagsmithReasonChip decision={i.decision} /> : null}
      </div>
    </div>
  );
}

/** A row in the Inbox and Activity: who tried what, the command, and how it ended. */
export function IncidentRow({ incident: i, extra }: { incident: Incident; extra?: ReactNode }) {
  const { href } = usePlatform();
  const { host } = agentName(i.agent.id);
  const where = [host.slice(1), i.agent.repo?.split("/").at(-1), i.agent.branch]
    .filter(Boolean)
    .join(" · ");
  const view = describeAction(i.action);
  return (
    <article className="group relative flex gap-3 rounded-lg px-3 py-3 transition-colors duration-150 hover:bg-hover">
      <span className="pt-0.5">
        <AgentTile agent={i.agent} size={28} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-pretty text-13 text-fg-2">
            <Link
              href={href(`/s/${encodeURIComponent(sessionKeyOf(i.agent))}`)}
              className="focus-ring rounded-sm font-medium text-fg after:absolute after:inset-0"
            >
              {toolLabel(i.agent)}
            </Link>{" "}
            {verb[i.outcome]} {capabilityLabels(i.findings).toLowerCase()}
          </p>
          <OutcomePill incident={i} />
          <time
            dateTime={i.at}
            className="tabular hidden h-6 shrink-0 items-center font-mono text-12 text-fg-3 sm:flex"
          >
            {formatClock(i.at, false)}
          </time>
        </div>
        {where ? <p className="truncate text-12 text-fg-3">{where}</p> : null}
        <p className="mt-1.5 line-clamp-2 font-mono text-12 text-fg leading-5 [overflow-wrap:anywhere]">
          {view.verb ? <span className="mr-1.5 text-fg-3">{view.verb}</span> : null}
          <HighlightedText
            text={view.text}
            highlights={evidenceOf(i.findings)}
            tone={i.outcome === "allowed" || i.outcome === "approved" ? "green" : "red"}
          />
        </p>
        <Footer incident={i} />
        {extra ? <div className="relative mt-2">{extra}</div> : null}
      </div>
    </article>
  );
}

/** The same incident inside a session timeline: no agent header, the full command. */
export function IncidentBlock({ incident: i }: { incident: Incident }) {
  const view = describeAction(i.action);
  const severity = i.findings.some((f) => f.severity === "critical") ? "critical" : "high";
  return (
    <div className="flex gap-3 rounded-lg px-2 py-2">
      <span className="flex h-5 w-4 shrink-0 items-center justify-center">
        <OutcomeIcon outcome={i.outcome} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-13 text-fg">
            <span className="text-fg-2">
              {verb[i.outcome].replace(/^./, (c) => c.toUpperCase())}
            </span>{" "}
            {capabilityLabels(i.findings).toLowerCase()}
            <span
              className={cn(
                "ml-2 text-12",
                severity === "critical" ? "text-blocked" : "text-waiting",
              )}
            >
              {severity}
            </span>
          </p>
          <OutcomePill incident={i} />
          <time dateTime={i.at} className="tabular shrink-0 font-mono text-12 text-fg-3">
            {formatClock(i.at, false)}
          </time>
        </div>
        <CodeBlock
          className="mt-2"
          code={view.text}
          highlights={evidenceOf(i.findings)}
          tone={i.outcome === "allowed" || i.outcome === "approved" ? "green" : "red"}
          prompt={i.action.kind === "shell" ? "$" : (view.verb ?? false)}
        />
        <Footer incident={i} />
      </div>
    </div>
  );
}
