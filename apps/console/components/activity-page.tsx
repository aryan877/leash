"use client";

import { flagFor, type LeashEvent } from "@leash/core";
import {
  ArrowUpRightIcon,
  HistoryIcon,
  type IconProps,
  KeyIcon,
  PlayIcon,
  PowerIcon,
  ResetIcon,
  TimerIcon,
} from "@leash/icons";
import {
  Avatar,
  Button,
  Card,
  cn,
  EmptyState,
  formatClock,
  SegmentedControl,
  Skeleton,
} from "@leash/ui";
import type { ComponentType } from "react";
import { type ReactNode, useMemo, useState } from "react";
import { type Actor, useActors } from "@/lib/actors";
import { flagsmithLinks } from "@/lib/format";
import { useLeash } from "@/lib/store";
import { systemView } from "./flagsmith";
import { type Incident, IncidentRow, incidentsFrom } from "./incident";
import { Page, PageHeader } from "./page";

type RuleEvent = Extract<LeashEvent, { type: "grant" | "kill" | "flagsmith" | "health" }>;
type Filter = "all" | "agents" | "people" | "flagsmith";

type Item =
  | { kind: "incident"; id: string; at: string; incident: Incident }
  | { kind: "event"; id: string; at: string; event: RuleEvent };

const category = (item: Item): Exclude<Filter, "all"> => {
  if (item.kind === "incident") return "agents";
  const e = item.event;
  return e.type === "flagsmith" || e.type === "health" ? "flagsmith" : "people";
};

/** A grant an approval created is already told by that request; its expiry is still news. */
const isRuleEvent = (e: LeashEvent): e is RuleEvent => {
  if (e.type === "grant") {
    return (
      !e.grant.approvalId ||
      !!e.grant.revokedAt ||
      Date.parse(e.at) >= Date.parse(e.grant.expiresAt)
    );
  }
  return e.type === "kill" || e.type === "flagsmith" || e.type === "health";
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

function describe(e: RuleEvent, actor: Actor | null): Entry {
  switch (e.type) {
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

export function ActivityPage() {
  const { events, approvals, flagsmithUrl, ready } = useLeash();
  const actors = useActors();
  const [filter, setFilter] = useState<Filter>("all");
  const links = flagsmithLinks(flagsmithUrl);

  const items = useMemo<Item[]>(() => {
    const incidents = incidentsFrom(events, approvals).map(
      (incident): Item => ({ kind: "incident", id: incident.id, at: incident.at, incident }),
    );
    const rules = events
      .filter(isRuleEvent)
      .map((event): Item => ({ kind: "event", id: event.id, at: event.at, event }));
    return [...incidents, ...rules].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [events, approvals]);
  const counts = useMemo(() => {
    const c = { all: items.length, agents: 0, people: 0, flagsmith: 0 };
    for (const item of items) c[category(item)]++;
    return c;
  }, [items]);
  const shown = filter === "all" ? items : items.filter((i) => category(i) === filter);

  const groups: { day: string; items: Item[] }[] = [];
  for (const item of shown) {
    const day = dayLabel(item.at);
    const last = groups.at(-1);
    if (last?.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }

  return (
    <Page className="max-w-[960px]" crumb="Activity">
      <PageHeader
        title="Activity"
        description="Every risky thing an agent tried and how it ended, plus every change to who may do what, made here or in Flagsmith."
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
        label="Filter activity"
        value={filter}
        onValueChange={setFilter}
        options={[
          { value: "all", label: "All", count: counts.all },
          { value: "agents", label: "Agents", count: counts.agents },
          { value: "people", label: "Grants & kill switch", count: counts.people },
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
            title="Nothing yet"
            description="When an agent tries something risky, or someone changes a rule, it shows up here."
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-8">
          {groups.map((g) => (
            <section key={g.day}>
              <h2 className="mb-2 font-medium text-13 text-fg-2">{g.day}</h2>
              <ol className="flex flex-col gap-px">
                {g.items.map((item) =>
                  item.kind === "incident" ? (
                    <li key={item.id}>
                      <IncidentRow incident={item.incident} />
                    </li>
                  ) : (
                    <RuleRow key={item.id} event={item.event} actor={actors.event(item.event)} />
                  ),
                )}
              </ol>
            </section>
          ))}
        </div>
      )}
      <p className="mt-10 text-12 text-fg-3">
        The {events.length} most recent events the gateway kept. Agents are Flagsmith identities, so
        Flagsmith's audit log can be filtered by the same names.
      </p>
    </Page>
  );
}

function RuleRow({ event: e, actor }: { event: RuleEvent; actor: Actor | null }) {
  const entry = describe(e, actor);
  const Icon = entry.icon;
  return (
    <li className="flex gap-3 rounded-lg px-3 py-3">
      <span
        className={cn(
          "inline-flex size-7 shrink-0 items-center justify-center rounded-lg",
          toneClass[entry.tone],
        )}
      >
        <Icon className="size-3.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-pretty text-13 text-fg-2">{entry.title}</p>
          <time
            dateTime={e.at}
            className="tabular hidden h-6 shrink-0 items-center font-mono text-12 text-fg-3 sm:flex"
          >
            {formatClock(e.at, false)}
          </time>
        </div>
        {entry.detail ? <div className="mt-0.5 text-12 text-fg-3">{entry.detail}</div> : null}
      </div>
    </li>
  );
}
