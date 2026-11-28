"use client";

import { type Approval, flagFor, KILL_SWITCH_FLAG, type LeashEvent } from "@leash/core";
import {
  ArrowUpRightIcon,
  CheckIcon,
  HandIcon,
  HistoryIcon,
  type IconProps,
  KeyIcon,
  PlayIcon,
  PowerIcon,
  ResetIcon,
  TimerIcon,
  XIcon,
} from "@leash/icons";
import {
  Avatar,
  Button,
  Card,
  cn,
  EmptyState,
  formatClock,
  HighlightedText,
  RelativeTime,
  SegmentedControl,
  Skeleton,
} from "@leash/ui";
import type { ComponentType } from "react";
import { type ReactNode, useMemo, useState } from "react";
import { type Actor, useActors } from "@/lib/actors";
import {
  capabilityLabels,
  describeAction,
  evidenceOf,
  flagsmithLinks,
  uniqueCapabilities,
} from "@/lib/format";
import { useLeash } from "@/lib/store";
import { CapabilityChips } from "./capability";
import { systemView } from "./flagsmith";
import { Page, PageHeader } from "./page";

type AuditEvent = Exclude<LeashEvent, { type: "decision" | "activity" }>;
type Filter = "all" | "approval" | "grant" | "kill" | "flagsmith";

/** Kill-switch flips made in Flagsmith count as kill-switch history too. */
const matches = (e: AuditEvent, filter: Filter) => {
  if (filter === "all") return true;
  if (filter === "kill") {
    return e.type === "kill" || (e.type === "flagsmith" && e.change.feature === KILL_SWITCH_FLAG);
  }
  if (filter === "flagsmith") return e.type === "flagsmith" || e.type === "health";
  return e.type === filter;
};

type Tone = "green" | "amber" | "red" | "blue" | "gray";
const toneClass: Record<Tone, string> = {
  green: "bg-green-200 text-green-900",
  amber: "bg-amber-200 text-amber-900",
  red: "bg-red-200 text-red-900",
  blue: "bg-blue-200 text-blue-900",
  gray: "bg-gray-200 text-gray-900",
};

interface Entry {
  icon: ComponentType<IconProps>;
  tone: Tone;
  title: ReactNode;
  detail?: ReactNode;
}

const Strong = ({ children }: { children: ReactNode }) => (
  <span className="font-medium text-gray-1000">{children}</span>
);
const Mono = ({ children }: { children: ReactNode }) => (
  <code className="font-mono text-12 text-gray-1000">{children}</code>
);

/** Avatar + name of the person behind an action, inline in a sentence. */
function ActorName({ actor, fallback }: { actor: Actor | null; fallback?: string }) {
  if (!actor) return <Strong>{fallback ?? "Someone"}</Strong>;
  return (
    <span className="inline-flex translate-y-[3px] items-center gap-1.5 font-medium text-gray-1000">
      <Avatar name={actor.name} image={actor.image} size="sm" />
      {actor.name}
    </span>
  );
}

function approvalEntry(a: Approval, actor: Actor | null): Entry {
  const who = <Mono>{a.agent.id}</Mono>;
  const what = capabilityLabels(a.findings).toLowerCase();
  const caps = uniqueCapabilities(a.findings).join(", ");
  const command = (
    <HighlightedText
      text={describeAction(a.action).text}
      highlights={evidenceOf(a.findings)}
      tone="amber"
      focusWithin={48}
      className="block truncate font-mono text-12 text-gray-900"
    />
  );
  switch (a.status) {
    case "pending":
      return {
        icon: HandIcon,
        tone: "amber",
        title: (
          <>
            {who} asked to {what}
          </>
        ),
        detail: (
          <>
            {command}
            <CapabilityChips findings={a.findings} className="mt-1.5" />
          </>
        ),
      };
    case "approved":
      return {
        icon: CheckIcon,
        tone: "green",
        title: (
          <>
            <ActorName actor={actor} fallback={a.decidedBy} /> approved <Mono>{caps}</Mono> for{" "}
            {who}
            {a.grantMinutes ? <> · {a.grantMinutes} min</> : null}
          </>
        ),
        detail: command,
      };
    case "denied":
      return {
        icon: XIcon,
        tone: "red",
        title: (
          <>
            <ActorName actor={actor} fallback={a.decidedBy} /> denied <Mono>{caps}</Mono> for {who}
          </>
        ),
        detail: command,
      };
    case "expired":
      return {
        icon: TimerIcon,
        tone: "gray",
        title: (
          <>
            Nobody answered {who} in time; <Mono>{caps}</Mono> was refused
          </>
        ),
        detail: command,
      };
  }
}

function describe(e: AuditEvent, actor: Actor | null): Entry {
  switch (e.type) {
    case "approval":
      return approvalEntry(e.approval, actor);
    case "grant": {
      const g = e.grant;
      const flag = <Mono>{flagFor(g.capability)}</Mono>;
      const who = <Mono>{g.agentId}</Mono>;
      if (g.revokedAt) {
        return {
          icon: ResetIcon,
          tone: "gray",
          title: (
            <>
              {actor ? (
                <>
                  <ActorName actor={actor} /> revoked the grant:{" "}
                </>
              ) : (
                "Grant revoked: "
              )}
              {flag} is off again for {who}
            </>
          ),
          detail: `Was due to expire at ${formatClock(g.expiresAt, false)}. Identity override removed.`,
        };
      }
      if (Date.parse(e.at) >= Date.parse(g.expiresAt)) {
        return {
          icon: TimerIcon,
          tone: "gray",
          title: (
            <>
              Grant expired: {flag} is off again for {who}
            </>
          ),
          detail: "Leash removed the Flagsmith identity override on time.",
        };
      }
      return {
        icon: KeyIcon,
        tone: "blue",
        title: (
          <>
            {flag} turned on for {who} until {formatClock(g.expiresAt, false)}
          </>
        ),
        detail: "Flagsmith identity override, removed automatically at expiry.",
      };
    }
    case "kill":
      return e.kill.on
        ? {
            icon: PowerIcon,
            tone: "red",
            title: (
              <>
                {actor ? (
                  <>
                    <ActorName actor={actor} /> turned the kill switch{" "}
                  </>
                ) : (
                  "Kill switch turned "
                )}
                <span className="font-medium text-red-900">on</span>. Every agent stopped.
              </>
            ),
            detail: e.kill.reason ? `“${e.kill.reason}”` : undefined,
          }
        : {
            icon: PlayIcon,
            tone: "green",
            title: actor ? (
              <>
                <ActorName actor={actor} /> turned the kill switch off. Agents resumed.
              </>
            ) : (
              <>Kill switch turned off. Agents resumed.</>
            ),
            detail: e.kill.reason ? `“${e.kill.reason}”` : undefined,
          };
    case "flagsmith":
    case "health": {
      const view = systemView(e);
      return {
        icon: view.icon,
        tone: view.tone,
        title: <span className="text-gray-1000">{view.text}</span>,
        detail:
          e.type === "flagsmith"
            ? "Changed in Flagsmith itself and received by webhook."
            : `Reported to Flagsmith Feature Health${e.health.agentId ? ` for ${e.health.agentId}` : ""}.`,
      };
    }
  }
}

function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

export function AuditPage() {
  const { events, flagsmithUrl, ready } = useLeash();
  const actors = useActors();
  const [filter, setFilter] = useState<Filter>("all");
  const links = flagsmithLinks(flagsmithUrl);

  const audit = useMemo(
    () => events.filter((e): e is AuditEvent => e.type !== "decision" && e.type !== "activity"),
    [events],
  );
  const counts = useMemo(() => {
    const c = { all: audit.length, approval: 0, grant: 0, kill: 0, flagsmith: 0 };
    for (const e of audit) {
      for (const f of ["approval", "grant", "kill", "flagsmith"] as const) {
        if (matches(e, f)) c[f]++;
      }
    }
    return c;
  }, [audit]);
  const shown = audit.filter((e) => matches(e, filter));

  const groups: { day: string; items: AuditEvent[] }[] = [];
  for (const e of shown) {
    const day = dayLabel(e.at);
    const last = groups.at(-1);
    if (last?.day === day) last.items.push(e);
    else groups.push({ day, items: [e] });
  }

  return (
    <Page className="max-w-[960px]">
      <PageHeader
        title="Audit"
        description="Approvals, grants, kill-switch flips, changes made directly in Flagsmith and Feature Health reports, newest first. Flagsmith's own audit log is the record of who changed what."
        actions={
          links ? (
            <Button asChild variant="secondary">
              <a href={links.audit} target="_blank" rel="noreferrer">
                Flagsmith audit log
                <ArrowUpRightIcon aria-hidden />
              </a>
            </Button>
          ) : null
        }
      />

      <SegmentedControl<Filter>
        className="mb-6 max-w-full overflow-x-auto [scrollbar-width:none]"
        label="Filter events"
        value={filter}
        onValueChange={setFilter}
        options={[
          { value: "all", label: "All", count: counts.all },
          { value: "approval", label: "Approvals", count: counts.approval },
          { value: "grant", label: "Grants", count: counts.grant },
          { value: "kill", label: "Kill switch", count: counts.kill },
          { value: "flagsmith", label: "Flagsmith", count: counts.flagsmith },
        ]}
      />

      {!ready ? (
        <div className="flex flex-col gap-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <Card>
          <EmptyState
            icon={<HistoryIcon />}
            title="Nothing to audit yet"
            description="Approvals, grants and kill-switch changes will show up here."
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-8">
          {groups.map((g) => (
            <section key={g.day}>
              <h2 className="mb-3 font-medium text-13 text-gray-900">{g.day}</h2>
              <ol className="relative">
                <span
                  className="absolute top-3 bottom-3 left-[13px] w-px bg-gray-alpha-400"
                  aria-hidden
                />
                {g.items.map((e) => {
                  const entry = describe(e, actors.event(e));
                  const Icon = entry.icon;
                  return (
                    <li key={e.id} className="relative flex gap-4 py-2.5">
                      <span
                        className={cn(
                          "relative z-10 inline-flex size-7 shrink-0 items-center justify-center rounded-full ring-4 ring-background-200",
                          toneClass[entry.tone],
                        )}
                      >
                        <Icon className="size-3.5" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1 pt-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                          <p className="min-w-0 text-14 text-gray-900">{entry.title}</p>
                          <span className="tabular shrink-0 text-12 text-gray-800">
                            <span className="font-mono text-gray-900">{formatClock(e.at)}</span>
                            {" · "}
                            <RelativeTime date={e.at} />
                          </span>
                        </div>
                        {entry.detail ? (
                          <div className="mt-1 min-w-0 text-13 text-gray-800">{entry.detail}</div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
      <p className="mt-10 text-12 text-gray-800">
        Showing the {audit.length} most recent events the gateway kept. Agents are Flagsmith
        identities, so Flagsmith's audit log can be filtered by the same names.
      </p>
    </Page>
  );
}
