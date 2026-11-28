"use client";

import type { Decision } from "@leash/core";
import {
  CodeBlock,
  Dialog,
  DialogHeader,
  Eyebrow,
  formatClock,
  type HighlightTone,
  Person,
  RelativeTime,
  StatusPill,
} from "@leash/ui";
import { ArrowUpRight, Power } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useActors } from "@/lib/actors";
import {
  capabilityLabels,
  describeAction,
  evidenceOf,
  outcomeStatus,
  toolLabels,
} from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { AgentLabel } from "./agent";
import { CapabilityChip, SeverityBadge } from "./capability";
import { ExperimentChip, FlagsmithReasonChip } from "./flagsmith";

export const outcomeTone: Record<Decision["outcome"], HighlightTone> = {
  allow: "green",
  ask: "amber",
  deny: "red",
};

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="border-t px-5 py-4">
      <Eyebrow className="mb-2.5">{label}</Eyebrow>
      {children}
    </section>
  );
}

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-12 text-gray-800">{label}</dt>
      <dd className="mt-0.5 truncate text-13 text-gray-1000">{children}</dd>
    </div>
  );
}

export function DecisionSheet({
  decision,
  onClose,
}: {
  decision: Decision | null;
  onClose: () => void;
}) {
  const d = decision;
  const { href } = usePlatform();
  const { approvals } = useLeash();
  const actors = useActors();
  const approval = d?.approvalId ? approvals.find((a) => a.id === d.approvalId) : undefined;
  const answeredBy = approval ? actors.approval(approval) : null;
  return (
    <Dialog
      open={d !== null}
      onOpenChange={(open) => !open && onClose()}
      variant="sheet"
      label="Decision details"
    >
      {d ? (
        <>
          <DialogHeader onClose={onClose} className="pb-4">
            <div className="flex items-center gap-2">
              <StatusPill status={outcomeStatus[d.outcome]} />
              <span className="tabular font-mono text-12 text-gray-900">
                {formatClock(d.at)} · <RelativeTime date={d.at} />
              </span>
            </div>
            <h2 className="mt-3 text-balance font-semibold text-20 text-gray-1000">
              {d.findings.length ? capabilityLabels(d.findings) : "Ordinary work"}
            </h2>
            <p className="mt-1.5 text-14 text-gray-900">{d.reason}</p>
            {approval && answeredBy && approval.status !== "pending" ? (
              <p className="mt-3 flex items-center gap-1.5 text-13 text-gray-900">
                {approval.status === "approved" ? "Approved" : "Denied"} by
                <Person name={answeredBy.name} image={answeredBy.image} size="sm" />
                {approval.grantMinutes ? <span>· {approval.grantMinutes} min</span> : null}
                {approval.decidedAt ? (
                  <span>
                    · <RelativeTime date={approval.decidedAt} />
                  </span>
                ) : null}
              </p>
            ) : null}
            {d.flagsmithReason || d.experiment ? (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <FlagsmithReasonChip decision={d} />
                {d.experiment ? <ExperimentChip experiment={d.experiment} /> : null}
              </div>
            ) : null}
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <Section label="Action">
              <CodeBlock
                code={describeAction(d.action).text}
                highlights={evidenceOf(d.findings)}
                tone={outcomeTone[d.outcome]}
                prompt={d.action.kind === "shell" ? "$" : false}
                caption={[d.action.toolName, d.action.cwd].filter(Boolean).join(" · ")}
              />
            </Section>

            <Section label={`Findings · ${d.findings.length}`}>
              {d.findings.length === 0 ? (
                <p className="text-13 text-gray-900">
                  No risky capability. The hook let this through without asking the gateway.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {d.findings.map((f) => (
                    <li
                      key={`${f.rule}:${f.evidence}`}
                      className="rounded-md bg-background-200 p-3 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)]"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <CapabilityChip id={f.capability} />
                        <SeverityBadge severity={f.severity} />
                        <span className="ml-auto font-mono text-11 text-gray-800">{f.rule}</span>
                      </div>
                      <p className="mt-2 text-14 text-gray-1000">{f.summary}</p>
                      <p className="mt-1.5 break-all font-mono text-12 text-gray-900">
                        <span className="text-gray-700">evidence </span>
                        {f.evidence}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section label="Agent">
              <AgentLabel agent={d.agent} meta />
              <dl className="mt-3 grid grid-cols-2 gap-3">
                <Meta label="Tool">{toolLabels[d.agent.tool]}</Meta>
                <Meta label="Session">
                  <span className="font-mono text-12">{d.agent.sessionId ?? "–"}</span>
                </Meta>
              </dl>
            </Section>

            <Section label="Decision">
              <dl className="grid grid-cols-2 gap-3">
                <Meta label="Decision ID">
                  <span className="font-mono text-12">{d.id}</span>
                </Meta>
                <Meta label="Kill switch">
                  {d.killSwitch ? (
                    <span className="inline-flex items-center gap-1 text-red-900">
                      <Power className="size-3.5" aria-hidden /> On
                    </span>
                  ) : (
                    "Off"
                  )}
                </Meta>
                <Meta label="Flagsmith reason">
                  {d.flagsmithReason ? (
                    <span className="font-mono text-12" title={d.flagsmithReason}>
                      {d.flagsmithReason}
                    </span>
                  ) : (
                    "–"
                  )}
                </Meta>
                <Meta label="Experiment">
                  {d.experiment ? (
                    <span className="font-mono text-12">
                      {d.experiment.flag} → {d.experiment.variant}
                    </span>
                  ) : (
                    "–"
                  )}
                </Meta>
                <Meta label="Approval">
                  {d.approvalId ? (
                    <Link
                      href={href(`/approvals?approval=${d.approvalId}`)}
                      className="inline-flex items-center gap-0.5 font-mono text-12 hover:underline"
                    >
                      {d.approvalId}
                      <ArrowUpRight className="size-3" aria-hidden />
                    </Link>
                  ) : (
                    "–"
                  )}
                </Meta>
                <Meta label="Grant">
                  {d.grantId ? (
                    <Link
                      href={href("/agents")}
                      className="inline-flex items-center gap-0.5 font-mono text-12 hover:underline"
                    >
                      {d.grantId}
                      <ArrowUpRight className="size-3" aria-hidden />
                    </Link>
                  ) : (
                    "–"
                  )}
                </Meta>
              </dl>
            </Section>

            <Section label="Raw input">
              <CodeBlock
                code={JSON.stringify(d.action.input ?? d.action, null, 2)}
                prompt={false}
                className="[&_pre]:break-normal"
              />
            </Section>
          </div>
        </>
      ) : null}
    </Dialog>
  );
}
