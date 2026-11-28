"use client";

import { type Approval, capabilities, type Decision, flagFor } from "@leash/core";
import { CheckIcon, HandIcon, HourglassIcon, LockIcon, TimerIcon, XIcon } from "@leash/icons";
import {
  Button,
  CodeBlock,
  cn,
  formatClock,
  formatCountdown,
  Kbd,
  Person,
  RelativeTime,
  useNow,
} from "@leash/ui";
import { type ReactNode, useState } from "react";
import { useActors } from "@/lib/actors";
import { APPROVAL_TIMEOUT_MS } from "@/lib/config";
import {
  agentName,
  capabilityLabels,
  describeAction,
  evidenceOf,
  grantOptions,
  uniqueCapabilities,
} from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { AgentLabel } from "./agent";
import { SeverityBadge } from "./capability";
import { FlagsmithReasonChip } from "./flagsmith";

export const expiresAt = (a: Approval) => Date.parse(a.createdAt) + APPROVAL_TIMEOUT_MS;

/** The two durations A and ⇧A grant: the shortest allowed, then the next (capped by policy). */
export function quickMinutes(a: Approval): [number, number | undefined] {
  const options = grantOptions(a.findings);
  return [options[0] ?? 5, options[1]];
}

export function TimeLeft({ approval, className }: { approval: Approval; className?: string }) {
  const now = useNow();
  const left = expiresAt(approval) - now;
  return (
    <span
      className={cn(
        "tabular inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 font-mono text-12",
        left < 30_000 ? "bg-red-200 text-blocked" : "bg-amber-200 text-waiting",
        className,
      )}
      title="When the timer runs out, Leash tells the agent no."
      suppressHydrationWarning
    >
      <HourglassIcon size={12} />
      {left > 0 ? formatCountdown(left) : "timing out"}
    </span>
  );
}

/** Approve / deny with keyboard hints, gated by role. */
function Actions({ approval: a, compact }: { approval: Approval; compact?: boolean }) {
  const { answer } = useLeash();
  const { can, whyNot } = usePlatform();
  const allowed = can("approve");
  const [busy, setBusy] = useState<string | null>(null);
  const [first, second] = quickMinutes(a);
  const respond = async (decision: "approve" | "deny", minutes?: number) => {
    setBusy(decision === "deny" ? "deny" : String(minutes));
    const ok = await answer(a, { decision, minutes });
    if (!ok) setBusy(null);
  };
  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex flex-wrap items-center gap-2"
        title={allowed ? undefined : (whyNot("approve") ?? undefined)}
      >
        <Button
          variant="primary"
          size={compact ? "sm" : "md"}
          loading={busy === String(first)}
          disabled={busy !== null || !allowed}
          onClick={() => respond("approve", first)}
          className="max-sm:h-11 max-sm:flex-1"
        >
          Approve {first}m
          <Kbd className="ml-1 bg-black/10 text-black/60 shadow-none max-sm:hidden">A</Kbd>
        </Button>
        {second ? (
          <Button
            variant="secondary"
            size={compact ? "sm" : "md"}
            loading={busy === String(second)}
            disabled={busy !== null || !allowed}
            onClick={() => respond("approve", second)}
            className="max-sm:h-11 max-sm:flex-1"
          >
            {second}m<Kbd className="ml-1 max-sm:hidden">⇧A</Kbd>
          </Button>
        ) : null}
        <Button
          variant="secondary"
          size={compact ? "sm" : "md"}
          loading={busy === "deny"}
          disabled={busy !== null || !allowed}
          onClick={() => respond("deny")}
          className="max-sm:h-11 max-sm:w-full sm:ml-auto"
        >
          <XIcon size={14} />
          Deny
          <Kbd className="ml-1 max-sm:hidden">D</Kbd>
        </Button>
      </div>
      {!allowed ? (
        <p className="flex items-center gap-1.5 text-12 text-waiting">
          <LockIcon size={12} />
          {whyNot("approve")} Agent tokens can't either: approvals need a person.
        </p>
      ) : null}
    </div>
  );
}

/** "Leash held this": a pending request, in the Inbox (full) or inline in a session timeline. */
export function ApprovalCard({
  approval: a,
  decision,
  variant = "full",
  focused = false,
  header,
}: {
  approval: Approval;
  decision?: Decision;
  variant?: "full" | "inline";
  focused?: boolean;
  header?: ReactNode;
}) {
  const action = describeAction(a.action);
  const caps = uniqueCapabilities(a.findings);
  const inline = variant === "inline";
  return (
    <article
      className={cn(
        "relative overflow-hidden rounded-xl bg-panel shadow-[inset_0_0_0_1px_var(--ds-gray-400)] transition-shadow duration-150",
        focused && "shadow-[inset_0_0_0_1px_var(--ds-amber-500)]",
      )}
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-waiting" />
      <div className={cn("flex flex-col gap-3", inline ? "p-3.5 pl-4" : "p-5 pl-6")}>
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 font-medium text-12 text-waiting">
            <HandIcon size={14} />
            Leash held this
          </span>
          {header}
          <TimeLeft approval={a} className="ml-auto" />
        </div>
        {!inline ? <AgentLabel agent={a.agent} meta /> : null}
        <div>
          <h3 className={cn("text-balance font-semibold text-fg", inline ? "text-14" : "text-15")}>
            {inline ? "Wants to " : `${agentName(a.agent.id).name} wants to `}
            {capabilityLabels(a.findings).toLowerCase()}
          </h3>
          <ul className="mt-1 flex flex-col gap-0.5">
            {a.findings.map((f) => (
              <li key={`${f.rule}:${f.evidence}`} className="text-pretty text-13 text-fg-2">
                {f.summary}
              </li>
            ))}
          </ul>
        </div>
        <CodeBlock
          code={action.text}
          highlights={evidenceOf(a.findings)}
          tone="amber"
          prompt={a.action.kind === "shell" ? "$" : false}
          caption={
            inline ? undefined : [a.action.toolName, a.action.cwd].filter(Boolean).join(" · ")
          }
        />
        <div className="flex flex-wrap items-center gap-1.5 text-12 text-fg-3">
          {caps.map((c) => (
            <span key={c} className="inline-flex items-center gap-1">
              <code className="rounded-md bg-raised px-1.5 py-0.5 font-mono text-12 text-fg shadow-[inset_0_0_0_1px_var(--ds-gray-400)]">
                {c}
              </code>
              <SeverityBadge severity={capabilities[c].severity} />
            </span>
          ))}
          {decision ? <FlagsmithReasonChip decision={decision} /> : null}
          <span className="ml-auto">
            asked <RelativeTime date={a.createdAt} />
          </span>
        </div>
        <Actions approval={a} compact={inline} />
        {!inline ? (
          <p className="text-12 text-fg-3">
            Approving turns{" "}
            <code className="font-mono text-fg-2">{caps.map(flagFor).join(", ")}</code> on for{" "}
            <code className="font-mono text-fg-2">{agentName(a.agent.id).name}</code> in Flagsmith;
            Leash turns it off again when the time is up.
          </p>
        ) : null}
      </div>
    </article>
  );
}

export function outcomeIcon(a: Approval) {
  return a.status === "approved" ? (
    <CheckIcon size={14} className="text-allowed" />
  ) : a.status === "denied" ? (
    <XIcon size={14} className="text-blocked" />
  ) : (
    <TimerIcon size={14} className="text-fg-3" />
  );
}

/**
 * A decided request, collapsed: "Aryan approved for 5m" with their avatar. `bare` leaves out the
 * icon and time for rows that draw their own gutter (the timeline).
 */
export function ApprovalOutcome({
  approval: a,
  bare = false,
}: {
  approval: Approval;
  bare?: boolean;
}) {
  const actors = useActors();
  const who = actors.approval(a);
  const caps = uniqueCapabilities(a.findings).join(", ");
  return (
    <div className="flex min-w-0 items-center gap-2 text-13 text-fg-2">
      {bare ? null : outcomeIcon(a)}
      {a.status === "expired" ? (
        <span className="truncate">
          Nobody answered in time; <code className="font-mono text-mono">{caps}</code> was refused
        </span>
      ) : (
        <span className="flex min-w-0 items-center gap-1.5">
          {who ? <Person name={who.name} image={who.image} size="xs" /> : <span>Someone</span>}
          <span className="truncate">
            {a.status === "approved" ? "approved" : "denied"}{" "}
            <code className="font-mono text-mono">{caps}</code>
            {a.status === "approved" && a.grantMinutes ? ` for ${a.grantMinutes}m` : ""}
            {a.status === "denied" ? " · agent told why" : ""}
          </span>
        </span>
      )}
      {a.decidedAt && !bare ? (
        <span className="tabular ml-auto shrink-0 font-mono text-12 text-fg-3">
          {formatClock(a.decidedAt, false)}
        </span>
      ) : null}
    </div>
  );
}
