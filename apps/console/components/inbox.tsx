"use client";

import type { Approval, AutonomyExperiment, Decision } from "@leash/core";
import { ArrowUpRightIcon, FlaskIcon } from "@leash/icons";
import { InboxZeroIllustration } from "@leash/icons/illustrations";
import { cn, Kbd, Skeleton } from "@leash/ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { agentName, capabilityLabels, describeAction, isToday } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { AgentTile } from "./agent";
import { ApprovalCard, expiresAt, quickMinutes, TimeLeft } from "./approval-card";
import { MainHeader } from "./shell/main-header";
import { usePageShortcuts } from "./shell/shell-context";

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className={cn("tabular font-semibold text-20 text-fg", tone)}>{value}</div>
      <div className="truncate text-12 text-fg-3">{label}</div>
    </div>
  );
}

function QuietStats() {
  const { pending, events, sessions } = useLeash();
  const today = events.filter((e) => e.type === "decision" && isToday(e.at));
  const blocked = today.filter(
    (e) => e.type === "decision" && e.decision.outcome === "deny",
  ).length;
  const actions = (sessions ?? [])
    .filter((s) => isToday(s.lastActivityAt))
    .reduce((n, s) => n + s.counts.actions, 0);
  const agents = new Set(
    (sessions ?? [])
      .filter((s) => s.status === "running" || s.status === "waiting")
      .map((s) => s.agent.id),
  ).size;
  return (
    <div className="grid grid-cols-2 gap-4 rounded-xl bg-panel px-5 py-4 shadow-[inset_0_0_0_1px_var(--ds-gray-400)] sm:grid-cols-4">
      <Stat
        label="waiting on you"
        value={pending.length}
        tone={pending.length ? "text-waiting" : undefined}
      />
      <Stat label="blocked today" value={blocked} tone={blocked ? "text-blocked" : undefined} />
      <Stat label="actions today" value={actions} />
      <Stat label="agents active" value={agents} />
    </div>
  );
}

const pct = (v: number) => `${Math.round((v > 1 ? v / 100 : v) * 100)}%`;

function AutonomySummary() {
  const { api } = useLeash();
  const { href } = usePlatform();
  const [exp, setExp] = useState<AutonomyExperiment | null | undefined>(undefined);
  useEffect(() => {
    const load = () =>
      api
        .autonomy()
        .then(setExp)
        .catch(() => setExp(null));
    void load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [api]);
  if (exp === undefined) return <Skeleton className="h-[76px] w-full rounded-xl" />;
  const r = exp?.result;
  const lift = r?.lift === undefined ? null : Math.abs(r.lift) > 5 ? r.lift / 100 : r.lift;
  return (
    <Link
      href={href("/settings/autonomy")}
      className="focus-ring group flex items-center gap-4 rounded-xl bg-panel px-5 py-4 shadow-[inset_0_0_0_1px_var(--ds-gray-400)] transition-colors duration-150 hover:bg-hover"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-blue-200 text-running">
        <FlaskIcon size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 font-medium text-13 text-fg">
          Earned autonomy
          <span className="rounded-md bg-raised px-1.5 text-11 text-fg-2 shadow-[inset_0_0_0_1px_var(--ds-gray-400)]">
            {exp && exp.status !== "not_created" ? exp.status : "not started"}
          </span>
        </span>
        <span className="block truncate text-12 text-fg-3">
          {r
            ? `Auto beats Ask ${pct(r.chanceToWin)} · ${lift === null ? "" : `${Math.round(lift * 100)}% interruptions · `}guardrail ${r.guardrailOk === false ? "tripped" : "holding"}`
            : "Should trusted agents read production without asking? Flagsmith splits them into two arms."}
        </span>
      </span>
      <ArrowUpRightIcon size={16} className="text-fg-3 transition-colors group-hover:text-fg" />
    </Link>
  );
}

function Row({
  approval: a,
  focused,
  onFocus,
}: {
  approval: Approval;
  focused: boolean;
  onFocus: () => void;
}) {
  const { name, host } = agentName(a.agent.id);
  return (
    <button
      type="button"
      onClick={onFocus}
      aria-current={focused ? "true" : undefined}
      className={cn(
        "focus-ring flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150",
        focused ? "bg-selected" : "hover:bg-hover",
      )}
    >
      <span className="pt-0.5">
        <AgentTile agent={a.agent} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-mono text-mono">
            <span className="text-fg">{name}</span>
            <span className="text-fg-3">{host}</span>
          </span>
          <TimeLeft approval={a} className="h-5 px-1.5" />
        </span>
        <span className="block truncate text-13 text-fg-2">
          wants to {capabilityLabels(a.findings).toLowerCase()}
        </span>
        <span className="block truncate font-mono text-12 text-fg-3">
          {describeAction(a.action).text}
        </span>
      </span>
    </button>
  );
}

/** `/[org]`: everything waiting on you, Linear-style. */
export function Inbox() {
  const { pending, ready, answer, events, stopAgent } = useLeash();
  const { can } = usePlatform();
  const params = useSearchParams();
  const ordered = useMemo(
    () => [...pending].sort((a, b) => expiresAt(a) - expiresAt(b)),
    [pending],
  );
  const [focusId, setFocusId] = useState<string | null>(params.get("approval"));
  const focused = ordered.find((a) => a.id === focusId) ?? ordered[0];
  const index = focused ? ordered.indexOf(focused) : -1;

  const decisionFor = useMemo(() => {
    const map = new Map<string, Decision>();
    for (const e of events) {
      if (e.type === "decision" && e.decision.approvalId && !map.has(e.decision.approvalId)) {
        map.set(e.decision.approvalId, e.decision);
      }
    }
    return map;
  }, [events]);

  const move = (delta: number) => {
    const next = ordered[Math.min(Math.max(index + delta, 0), ordered.length - 1)];
    if (next) setFocusId(next.id);
  };
  const respond = (decision: "approve" | "deny", which?: 0 | 1) => {
    if (!focused || !can("approve")) return;
    const minutes = which === undefined ? undefined : quickMinutes(focused)[which];
    if (decision === "approve" && !minutes) return;
    const after = ordered[index + 1] ?? ordered[index - 1];
    void answer(focused, { decision, minutes }).then((ok) => {
      if (ok && after) setFocusId(after.id);
    });
  };
  usePageShortcuts({
    next: () => move(1),
    prev: () => move(-1),
    approve5: () => respond("approve", 0),
    approve15: () => respond("approve", 1),
    deny: () => respond("deny"),
    stop: () => {
      if (focused && can("kill")) void stopAgent(focused.agent.id, true);
    },
  });

  return (
    <>
      <MainHeader
        actions={
          <span className="hidden items-center gap-1.5 text-12 text-fg-3 lg:flex">
            <Kbd>J</Kbd>
            <Kbd>K</Kbd> move · <Kbd>A</Kbd> approve · <Kbd>D</Kbd> deny
          </span>
        }
      >
        <h1 className="font-semibold text-15 text-fg">Inbox</h1>
        {ordered.length ? (
          <span className="tabular text-13 text-fg-3">{ordered.length}</span>
        ) : null}
      </MainHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-5 px-4 py-6 md:px-6">
          <QuietStats />
          {!ready ? (
            <Skeleton className="h-80 w-full rounded-xl" />
          ) : ordered.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl px-6 py-14 text-center shadow-[inset_0_0_0_1px_var(--ds-gray-400)]">
              <InboxZeroIllustration className="text-fg-3" />
              <p className="mt-4 font-medium text-15 text-fg">Nobody is waiting on you</p>
              <p className="mt-1 max-w-sm text-13 text-fg-3">
                When an agent reaches for a power that's off, the request lands here with the exact
                command and a timer.
              </p>
            </div>
          ) : (
            <>
              {/* Desktop: the list beside the focused card. */}
              <div className="hidden gap-5 md:grid md:grid-cols-[340px_minmax(0,1fr)]">
                <div className="flex flex-col gap-0.5 self-start rounded-xl bg-panel p-1.5 shadow-[inset_0_0_0_1px_var(--ds-gray-400)]">
                  {ordered.map((a) => (
                    <Row
                      key={a.id}
                      approval={a}
                      focused={a.id === focused?.id}
                      onFocus={() => setFocusId(a.id)}
                    />
                  ))}
                </div>
                {focused ? (
                  <div key={focused.id} className="min-w-0 animate-rise">
                    <ApprovalCard
                      approval={focused}
                      decision={decisionFor.get(focused.id)}
                      focused
                    />
                  </div>
                ) : null}
              </div>
              {/* Phone: every request as a full card, thumb-sized buttons. */}
              <div className="flex flex-col gap-4 md:hidden">
                {ordered.map((a) => (
                  <ApprovalCard key={a.id} approval={a} decision={decisionFor.get(a.id)} />
                ))}
              </div>
            </>
          )}
          <AutonomySummary />
        </div>
      </div>
    </>
  );
}
