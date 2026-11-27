"use client";

import { type Approval, capabilities, flagFor } from "@leash/core";
import {
  Button,
  Card,
  CodeBlock,
  cn,
  EmptyState,
  formatCountdown,
  HighlightedText,
  RelativeTime,
  Skeleton,
  type Status,
  StatusPill,
  useNow,
} from "@leash/ui";
import { CheckCheck, Hourglass, Power, X } from "lucide-react";
import { useState } from "react";
import { APPROVAL_TIMEOUT_MS } from "@/lib/config";
import {
  agentName,
  capabilityLabels,
  describeAction,
  evidenceOf,
  grantOptions,
  maxGrantMinutes,
  uniqueCapabilities,
} from "@/lib/format";
import { useLeash } from "@/lib/store";
import { AgentLabel } from "./agent";
import { CapabilityChip, SeverityBadge } from "./capability";
import { Page, PageHeader, SectionTitle } from "./page";

function Countdown({ createdAt }: { createdAt: string }) {
  const now = useNow();
  const remaining = Date.parse(createdAt) + APPROVAL_TIMEOUT_MS - now;
  const urgent = remaining < 30_000;
  return (
    <span
      className={cn(
        "tabular inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2 font-medium text-12",
        urgent ? "bg-red-200 text-red-900" : "bg-amber-200 text-amber-900",
      )}
      title="When the timer runs out the agent is told no."
    >
      <Hourglass className="size-3" aria-hidden />
      {remaining > 0 ? (
        <>
          <span className="max-sm:hidden">Times out in</span> {formatCountdown(remaining)}
        </>
      ) : (
        "Timing out…"
      )}
    </span>
  );
}

function TimeoutBar({ createdAt }: { createdAt: string }) {
  const now = useNow();
  const left = Math.max(0, Date.parse(createdAt) + APPROVAL_TIMEOUT_MS - now) / APPROVAL_TIMEOUT_MS;
  return (
    <div className="h-0.5 w-full overflow-hidden rounded-t-lg bg-gray-alpha-200" aria-hidden>
      <div
        className={cn(
          "h-full transition-[width] duration-1000 ease-linear",
          left < 0.25 ? "bg-red-700" : "bg-amber-700",
        )}
        style={{ width: `${left * 100}%` }}
      />
    </div>
  );
}

function ApprovalCard({ approval: a }: { approval: Approval }) {
  const { answer, kill } = useLeash();
  const [busy, setBusy] = useState<number | "deny" | null>(null);
  const options = grantOptions(a.findings);
  const action = describeAction(a.action);
  const caps = uniqueCapabilities(a.findings);
  const flags = caps.map(flagFor).join(", ");

  const respond = async (decision: "approve" | "deny", minutes?: number) => {
    setBusy(decision === "deny" ? "deny" : (minutes ?? null));
    const ok = await answer(a, { decision, minutes });
    if (!ok) setBusy(null);
  };

  return (
    <Card className="animate-fade-in overflow-hidden">
      <TimeoutBar createdAt={a.createdAt} />
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <AgentLabel agent={a.agent} meta />
          <Countdown createdAt={a.createdAt} />
        </div>

        <h3 className="mt-4 text-balance font-semibold text-20 text-gray-1000">
          {capabilityLabels(a.findings)}
        </h3>
        <ul className="mt-1.5 flex flex-col gap-1">
          {a.findings.map((f) => (
            <li key={`${f.rule}:${f.evidence}`} className="text-pretty text-14 text-gray-900">
              {f.summary}
            </li>
          ))}
        </ul>

        <CodeBlock
          className="mt-4"
          code={action.text}
          highlights={evidenceOf(a.findings)}
          tone="amber"
          prompt={a.action.kind === "shell" ? "$" : false}
          caption={[a.action.toolName, a.action.cwd].filter(Boolean).join(" · ")}
        />

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-12 text-gray-900">
          {caps.map((c) => (
            <span key={c} className="inline-flex items-center gap-1.5">
              <CapabilityChip id={c} />
              <SeverityBadge severity={capabilities[c].severity} />
            </span>
          ))}
          <span className="text-gray-800">
            Asked <RelativeTime date={a.createdAt} /> · grant up to {maxGrantMinutes(a.findings)}{" "}
            min
          </span>
        </div>
      </div>

      <div className="border-t bg-gray-alpha-100 px-4 py-3.5 sm:px-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <span className="font-medium text-13 text-gray-900 sm:mr-1">Approve for</span>
          <div
            className="grid gap-2 sm:flex"
            style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
          >
            {options.map((m, i) => (
              <Button
                key={m}
                variant={i === 0 ? "primary" : "secondary"}
                className="max-sm:h-11"
                loading={busy === m}
                disabled={busy !== null}
                onClick={() => respond("approve", m)}
              >
                {m} min
              </Button>
            ))}
          </div>
          <Button
            variant="secondary"
            className="max-sm:mt-1 max-sm:h-11 sm:ml-auto"
            loading={busy === "deny"}
            disabled={busy !== null}
            onClick={() => respond("deny")}
          >
            <X aria-hidden />
            Deny
          </Button>
        </div>
        <p className="mt-3 text-12 text-gray-800">
          Approving turns <code className="text-gray-900">{flags}</code> on for{" "}
          <code className="text-gray-900">{agentName(a.agent.id).name}</code> in Flagsmith. Leash
          turns it off again when the time is up.
          {kill?.on
            ? " The kill switch is on, so nothing gets through until agents are resumed."
            : ""}
        </p>
      </div>
    </Card>
  );
}

const decidedStatus: Record<Exclude<Approval["status"], "pending">, Status> = {
  approved: "approved",
  denied: "denied",
  expired: "expired",
};

function DecidedRow({ approval: a }: { approval: Approval }) {
  const status = a.status === "pending" ? "pending" : decidedStatus[a.status];
  const action = describeAction(a.action);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 border-gray-alpha-200 border-b px-4 py-3 last:border-0 md:grid-cols-[148px_196px_minmax(0,1fr)_128px] md:items-center md:gap-x-5">
      <span className="order-2 justify-self-end md:order-none md:justify-self-start">
        <StatusPill
          status={status}
          label={
            a.status === "approved" && a.grantMinutes
              ? `Approved · ${a.grantMinutes} min`
              : undefined
          }
        />
      </span>
      <span className="order-1 min-w-0 md:order-none">
        <AgentLabel agent={a.agent} />
      </span>
      <HighlightedText
        text={action.text}
        highlights={evidenceOf(a.findings)}
        tone={a.status === "approved" ? "green" : a.status === "denied" ? "red" : "amber"}
        focusWithin={36}
        className="order-3 col-span-2 min-w-0 truncate font-mono text-12 text-gray-1000 md:order-none md:col-span-1"
      />
      <span className="order-4 col-span-2 self-center text-12 md:col-span-1 md:justify-self-end md:text-right text-12 text-gray-800 md:order-none">
        {a.status === "expired" ? "No answer" : (a.decidedBy ?? "–")}
        {a.decidedAt ? (
          <>
            {" · "}
            <RelativeTime date={a.decidedAt} />
          </>
        ) : null}
      </span>
    </li>
  );
}

export function ApprovalsPage() {
  const { approvals, pending, ready, kill } = useLeash();
  const decided = approvals.filter((a) => a.status !== "pending");
  const oldestFirst = [...pending].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  return (
    <Page className="max-w-[880px]">
      <PageHeader
        title="Approvals"
        description="Agents waiting on you. Approving turns a capability on for one agent in Flagsmith, and it turns itself off when the time runs out."
      />

      {kill?.on ? (
        <div className="mb-4 flex items-center gap-3 rounded-lg bg-red-100 px-4 py-3 text-13 text-red-1000 shadow-[0_0_0_1px_var(--ds-red-400)]">
          <Power className="size-4 shrink-0 text-red-900" aria-hidden />
          The kill switch is on. Approvals still get recorded, but every risky action is refused
          until agents are resumed.
        </div>
      ) : null}

      <SectionTitle
        aside={
          pending.length ? <span className="text-13 text-gray-900">oldest first</span> : undefined
        }
      >
        Waiting{" "}
        {pending.length ? <span className="tabular text-gray-900">{pending.length}</span> : null}
      </SectionTitle>
      {!ready ? (
        <Skeleton className="h-72 w-full rounded-lg" />
      ) : oldestFirst.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CheckCheck />}
            title="Nobody is waiting on you"
            description="When an agent needs a capability that's off, its request shows up here with the exact command and a timer."
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {oldestFirst.map((a) => (
            <ApprovalCard key={a.id} approval={a} />
          ))}
        </div>
      )}

      <SectionTitle className="mt-12">Decided</SectionTitle>
      <Card className="overflow-hidden">
        {decided.length === 0 ? (
          <EmptyState title="No decisions yet" className="py-10" />
        ) : (
          <ul>
            {decided.slice(0, 50).map((a) => (
              <DecidedRow key={a.id} approval={a} />
            ))}
          </ul>
        )}
      </Card>
    </Page>
  );
}
