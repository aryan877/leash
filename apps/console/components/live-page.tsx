"use client";

import type { Decision } from "@leash/core";
import {
  Card,
  cn,
  EmptyState,
  formatClock,
  formatCountdown,
  HighlightedText,
  RelativeTime,
  SegmentedControl,
  Skeleton,
  Stat,
  StatusDot,
  StatusPill,
  Switch,
  useNow,
} from "@leash/ui";
import { Radio } from "lucide-react";
import { useMemo, useState } from "react";
import { APPROVAL_TIMEOUT_MS } from "@/lib/config";
import { describeAction, evidenceOf, isToday, outcomeStatus } from "@/lib/format";
import { useLeash } from "@/lib/store";
import { AgentLabel } from "./agent";
import { CapabilityChips } from "./capability";
import { DecisionSheet, outcomeTone } from "./decision-sheet";
import {
  ExperimentChip,
  FlagsmithReasonChip,
  isSystemEvent,
  type SystemEvent,
  systemToneClass,
  systemView,
} from "./flagsmith";
import { Page, PageHeader } from "./page";

type Filter = "all" | "deny" | "ask" | "allow" | "flagsmith";

type DecisionItem = Decision & { kind: "decision"; eventId: string };
type SystemItem = { kind: "system"; eventId: string; at: string; event: SystemEvent };
type FeedItem = DecisionItem | SystemItem;

const ACTIVE_MS = 15 * 60_000;

function StreamBadge() {
  const { stream } = useLeash();
  const label = stream === "live" ? "Live" : stream === "connecting" ? "Connecting" : "Offline";
  return (
    <span className="inline-flex h-8 items-center gap-2 rounded-full px-3 text-13 text-gray-900 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)]">
      <StatusDot
        tone={stream === "live" ? "green" : stream === "connecting" ? "amber" : "red"}
        pulse={stream === "live"}
      />
      {label}
    </span>
  );
}

function Stats({ decisions }: { decisions: Decision[] }) {
  const { pending, agents, ready } = useLeash();
  const now = useNow();
  const today = decisions.filter((d) => isToday(d.at));
  const blocked = today.filter((d) => d.outcome === "deny").length;
  const allowed = today.filter((d) => d.outcome === "allow").length;
  const active = agents.filter((a) => now - Date.parse(a.lastSeenAt) < ACTIVE_MS).length;
  const nextTimeout = pending.length
    ? Math.min(...pending.map((a) => Date.parse(a.createdAt) + APPROVAL_TIMEOUT_MS)) - now
    : null;
  const v = (n: number | string) => (ready ? n : <Skeleton className="mt-1 h-7 w-12" />);

  return (
    <Card className="mt-6 grid grid-cols-2 md:grid-cols-4 [&>*]:border-gray-alpha-400 max-md:[&>*:nth-child(-n+2)]:border-b max-md:[&>*:nth-child(odd)]:border-r md:[&>*+*]:border-l">
      <Stat label="Actions today" value={v(today.length)} hint={`${allowed} allowed`} />
      <Stat
        label="Blocked"
        value={v(blocked)}
        tone={blocked > 0 ? "red" : "default"}
        hint="refused or denied today"
      />
      <Stat
        label="Waiting on you"
        value={v(pending.length)}
        tone={pending.length > 0 ? "amber" : "default"}
        hint={
          nextTimeout !== null
            ? `next times out in ${formatCountdown(nextTimeout)}`
            : "nobody is waiting"
        }
      />
      <Stat label="Agents active" value={v(active)} hint={`of ${agents.length}, seen in 15 min`} />
    </Card>
  );
}

const columns =
  "grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 gap-y-1.5 md:grid-cols-[76px_200px_minmax(0,1fr)_176px_84px] md:gap-x-5";

function DecisionRow({
  decision: d,
  fresh,
  onOpen,
}: {
  decision: Decision;
  fresh: boolean;
  onOpen: () => void;
}) {
  const action = describeAction(d.action);
  return (
    <li className={cn("border-gray-alpha-200 border-b last:border-0", fresh && "animate-row-in")}>
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          columns,
          "focus-ring w-full items-center px-4 py-3 text-left transition-colors hover:bg-gray-alpha-100 focus-visible:bg-gray-alpha-100",
        )}
      >
        <span className="order-2 self-center text-12 text-gray-800 md:order-none">
          <span className="tabular block font-mono text-gray-1000 max-md:hidden">
            {formatClock(d.at)}
          </span>
          <RelativeTime date={d.at} />
        </span>
        <span className="order-1 min-w-0 md:order-none">
          <AgentLabel agent={d.agent} />
        </span>
        <span className="order-4 col-span-3 min-w-0 md:order-none md:col-span-1">
          <span className="flex min-w-0 items-center gap-2">
            {action.verb ? (
              <span className="shrink-0 rounded-sm bg-gray-alpha-200 px-1 font-medium text-11 text-gray-900">
                {action.verb}
              </span>
            ) : null}
            <HighlightedText
              text={action.text}
              highlights={evidenceOf(d.findings)}
              tone={outcomeTone[d.outcome]}
              focusWithin={36}
              className="min-w-0 truncate font-mono text-12 text-gray-1000"
            />
          </span>
          {d.findings.length > 0 || d.outcome !== "allow" || d.experiment ? (
            <span className="mt-1 flex min-w-0 items-center gap-1.5">
              {d.experiment ? <ExperimentChip experiment={d.experiment} /> : null}
              <FlagsmithReasonChip decision={d} className="max-w-[55%]" />
              <span className="min-w-0 truncate text-13 text-gray-900">{d.reason}</span>
            </span>
          ) : null}
        </span>
        <span
          className={cn(
            "order-5 col-span-3 min-w-0 self-center md:order-none md:col-span-1",
            d.findings.length === 0 && "max-md:hidden",
          )}
        >
          <CapabilityChips findings={d.findings} />
        </span>
        <span className="order-3 justify-self-end md:order-none">
          <StatusPill status={outcomeStatus[d.outcome]} />
        </span>
      </button>
    </li>
  );
}

/** A change made in Flagsmith (webhook) or a Feature Health report, inline with decisions. */
function SystemRow({ item, fresh }: { item: SystemItem; fresh: boolean }) {
  const view = systemView(item.event);
  const Icon = view.icon;
  return (
    <li className={cn("border-gray-alpha-200 border-b last:border-0", fresh && "animate-row-in")}>
      <div className={cn(columns, "items-center bg-gray-alpha-100 px-4 py-3")}>
        <span className="order-2 self-center text-12 text-gray-800 md:order-none">
          <span className="tabular block font-mono text-gray-1000 max-md:hidden">
            {formatClock(item.at)}
          </span>
          <RelativeTime date={item.at} />
        </span>
        <span className="order-1 flex min-w-0 items-center gap-2.5 md:order-none md:col-span-3">
          <span
            className={cn(
              "inline-flex size-6 shrink-0 items-center justify-center rounded-md",
              systemToneClass[view.tone],
            )}
          >
            <Icon className="size-3.5" aria-hidden />
          </span>
          <span className="min-w-0 text-13 text-gray-1000">{view.text}</span>
        </span>
        <span
          className={cn(
            "order-3 inline-flex h-6 items-center justify-self-end rounded-full px-2 font-medium text-12 md:order-none",
            systemToneClass[view.tone],
          )}
        >
          {view.tag}
        </span>
      </div>
    </li>
  );
}

export function LivePage() {
  const { events, fresh, ready } = useLeash();
  const [filter, setFilter] = useState<Filter>("all");
  const [riskyOnly, setRiskyOnly] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const items = useMemo(
    () =>
      events.flatMap((e): FeedItem[] => {
        if (e.type === "decision") return [{ ...e.decision, kind: "decision", eventId: e.id }];
        if (isSystemEvent(e)) return [{ kind: "system", eventId: e.id, at: e.at, event: e }];
        return [];
      }),
    [events],
  );
  const decisions = useMemo(
    () => items.filter((i): i is DecisionItem => i.kind === "decision"),
    [items],
  );
  const counts = useMemo(() => {
    const c = { all: items.length, deny: 0, ask: 0, allow: 0, flagsmith: 0 };
    for (const i of items) {
      if (i.kind === "decision") c[i.outcome]++;
      else c.flagsmith++;
    }
    return c;
  }, [items]);
  const shown = items.filter((i) => {
    if (i.kind === "system") return filter === "all" || filter === "flagsmith";
    if (riskyOnly && i.findings.length === 0) return false;
    return filter === "all" || i.outcome === filter;
  });
  const open = decisions.find((d) => d.eventId === openId) ?? null;

  return (
    <Page>
      <PageHeader
        title="Live"
        description="Every action your agents attempt, as it happens. Risky ones are checked against Flagsmith; the rest go straight through."
        actions={<StreamBadge />}
      >
        <Stats decisions={decisions} />
      </PageHeader>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<Filter>
          className="max-w-full overflow-x-auto [scrollbar-width:none]"
          label="Filter by outcome"
          value={filter}
          onValueChange={setFilter}
          options={[
            { value: "all", label: "All", count: counts.all },
            { value: "deny", label: "Blocked", count: counts.deny },
            { value: "ask", label: "Asked", count: counts.ask },
            { value: "allow", label: "Allowed", count: counts.allow },
            { value: "flagsmith", label: "Flagsmith", count: counts.flagsmith },
          ]}
        />
        <span className="flex items-center gap-2">
          <Switch id="risky-only" checked={riskyOnly} onCheckedChange={setRiskyOnly} size="sm" />
          <label htmlFor="risky-only" className="cursor-pointer text-13 text-gray-900">
            Only risky actions
          </label>
        </span>
      </div>

      <Card className="overflow-hidden">
        <div
          className={cn(
            columns,
            "h-9 items-center border-b bg-gray-alpha-100 px-4 text-12 text-gray-900 max-md:hidden",
          )}
        >
          <span>Time</span>
          <span>Agent</span>
          <span>Action</span>
          <span>Capabilities</span>
          <span className="justify-self-end">Outcome</span>
        </div>
        {!ready ? (
          <div className="flex flex-col gap-3 p-4">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <EmptyState
            icon={<Radio />}
            title={items.length ? "Nothing matches this filter" : "No agent activity yet"}
            description={
              items.length ? (
                "Try another outcome, or turn off “Only risky actions”."
              ) : (
                <>
                  Install the hook with{" "}
                  <code className="text-12 text-gray-1000">leash install claude-code</code> and
                  actions will stream in here.
                </>
              )
            }
          />
        ) : (
          <ul>
            {shown.map((i) =>
              i.kind === "system" ? (
                <SystemRow key={i.eventId} item={i} fresh={fresh.has(i.eventId)} />
              ) : (
                <DecisionRow
                  key={i.eventId}
                  decision={i}
                  fresh={fresh.has(i.eventId)}
                  onOpen={() => setOpenId(i.eventId)}
                />
              ),
            )}
          </ul>
        )}
      </Card>

      <DecisionSheet decision={open} onClose={() => setOpenId(null)} />
    </Page>
  );
}
