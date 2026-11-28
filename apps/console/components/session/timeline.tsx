"use client";

import { type Approval, type Decision, flagFor, type TimelineItem } from "@leash/core";
import {
  ArrowDownIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FileReadIcon,
  FileWriteIcon,
  GlobeIcon,
  KeyIcon,
  MessageIcon,
  PlayIcon,
  PlugIcon,
  PowerIcon,
  StopIcon,
  TerminalIcon,
  TimerIcon,
} from "@leash/icons";
import { cn, formatClock, Person, Skeleton } from "@leash/ui";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { describeAction } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { ApprovalCard } from "../approval-card";
import { IncidentBlock } from "../incident";

type Action = Extract<TimelineItem, { type: "action" }>;
type Entry =
  | Exclude<TimelineItem, { type: "decision" }>
  | { type: "decision"; id: string; at: string; decision: Decision }
  | { type: "actions"; id: string; items: Action[] };

const actionIcon = (kind: Action["action"]["kind"]) =>
  ({
    shell: TerminalIcon,
    file_read: FileReadIcon,
    file_write: FileWriteIcon,
    http: GlobeIcon,
    mcp: PlugIcon,
  })[kind] ?? TerminalIcon;

/**
 * Consecutive ordinary actions fold into one row. A request is one entry from ask to answer: its
 * "ask" decision and the decision after the answer are shown by the request itself.
 */
function group(items: TimelineItem[]): Entry[] {
  const requests = new Set(items.flatMap((i) => (i.type === "approval" ? [i.approval.id] : [])));
  const out: Entry[] = [];
  let run: Action[] = [];
  const flush = () => {
    if (run.length >= 3) out.push({ type: "actions", id: `g_${run[0]?.id}`, items: run });
    else out.push(...run);
    run = [];
  };
  for (const item of items) {
    if (item.type === "action") {
      run.push(item);
      continue;
    }
    if (item.type === "decision") {
      const d = item.decision;
      if (d.outcome === "ask" || (d.approvalId && requests.has(d.approvalId))) continue;
      if (d.findings.length === 0) {
        run.push({ type: "action", id: item.id, at: item.at, action: d.action });
        continue;
      }
    }
    flush();
    out.push(item);
  }
  flush();
  return out;
}

/** The decision the agent got back after a request was answered. */
const finalDecisions = (items: TimelineItem[]) =>
  new Map(
    items.flatMap((i) =>
      i.type === "decision" && i.decision.approvalId && i.decision.outcome !== "ask"
        ? [[i.decision.approvalId, i.decision] as const]
        : [],
    ),
  );

function Row({
  icon,
  at,
  children,
  className,
}: {
  icon: ReactNode;
  at?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "group flex animate-rise gap-3 rounded-lg px-2 py-1.5 hover:bg-panel",
        className,
      )}
    >
      <span className="flex h-5 w-4 shrink-0 items-center justify-center">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
      {at ? (
        <time
          dateTime={at}
          className="tabular h-5 shrink-0 pt-px font-mono text-12 text-fg-3 opacity-70 group-hover:opacity-100"
        >
          {formatClock(at, false)}
        </time>
      ) : null}
    </div>
  );
}

function ActionRow({ item }: { item: Action }) {
  const Icon = actionIcon(item.action.kind);
  const view = describeAction(item.action);
  return (
    <Row icon={<Icon size={14} className="text-fg-3" />} at={item.at}>
      <div className="flex min-w-0 items-center gap-2">
        {view.verb ? <span className="shrink-0 text-12 text-fg-3">{view.verb}</span> : null}
        <span className="min-w-0 truncate font-mono text-mono text-fg-2">{view.text}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1 font-mono text-12 text-fg-3">
          <CheckIcon size={12} className="text-allowed/80" />
          {item.latencyMs !== undefined ? `${Math.round(item.latencyMs)}ms` : null}
        </span>
      </div>
    </Row>
  );
}

function ActionsGroup({ items }: { items: Action[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="focus-ring flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-13 text-fg-3 transition-colors duration-150 hover:bg-panel hover:text-fg-2"
      >
        <span className="flex h-5 w-4 items-center justify-center">
          {open ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
        </span>
        <span className="shrink-0 whitespace-nowrap">{items.length} ordinary actions</span>
        <span className="hidden min-w-0 truncate font-mono text-12 sm:block">
          {items
            .slice(-3)
            .map((i) => describeAction(i.action).text.split(" ").slice(0, 2).join(" "))
            .join(" · ")}
        </span>
        <span className="tabular ml-auto shrink-0 font-mono text-12">
          <span className="max-sm:hidden">{formatClock(items[0]?.at ?? "", false)}–</span>
          {formatClock(items.at(-1)?.at ?? "", false)}
        </span>
      </button>
      {open ? (
        <div className="ml-2 border-line border-l pl-1">
          {items.map((i) => (
            <ActionRow key={i.id} item={i} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Divider({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-2 py-3 text-12 text-fg-3">
      <span className="h-px flex-1 bg-line" />
      {children}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

function Item({
  entry,
  approvals,
  decisions,
}: {
  entry: Entry;
  approvals: Map<string, Approval>;
  decisions: Map<string, Decision>;
}) {
  const { members } = usePlatform();
  const byUser = (id?: string) => {
    const m = id ? members.find((x) => x.userId === id) : undefined;
    return m ? { name: m.name, image: m.image } : null;
  };
  switch (entry.type) {
    case "actions":
      return <ActionsGroup items={entry.items} />;
    case "action":
      return <ActionRow item={entry} />;
    case "session":
      return (
        <Divider>
          Session {entry.phase === "start" ? "started" : "ended"} · {formatClock(entry.at, false)}
        </Divider>
      );
    case "prompt":
      return (
        <Row icon={<MessageIcon size={14} className="text-fg-2" />} at={entry.at}>
          <p className="text-13 text-fg">
            <span className="mr-2 text-12 text-fg-3">you</span>“{entry.prompt}”
          </p>
        </Row>
      );
    case "decision": {
      const d = entry.decision;
      return (
        <IncidentBlock
          incident={{
            id: d.id,
            at: d.at,
            agent: d.agent,
            action: d.action,
            findings: d.findings,
            outcome: d.outcome === "allow" ? "allowed" : "blocked",
            decision: d,
          }}
        />
      );
    }
    case "approval": {
      const a = approvals.get(entry.approval.id) ?? entry.approval;
      if (a.status === "pending") {
        return (
          <div className="animate-rise py-1.5 pl-9">
            <ApprovalCard approval={a} variant="inline" />
          </div>
        );
      }
      return (
        <IncidentBlock
          incident={{
            id: a.id,
            at: a.decidedAt ?? entry.at,
            agent: a.agent,
            action: a.action,
            findings: a.findings,
            outcome: a.status,
            approval: a,
            decision: decisions.get(a.id),
          }}
        />
      );
    }
    case "grant": {
      const g = entry.grant;
      const who = byUser(entry.actorUserId);
      const ended = Date.parse(entry.at) >= Date.parse(g.expiresAt);
      return (
        <Row
          icon={
            g.revokedAt || ended ? (
              <TimerIcon size={14} className="text-fg-3" />
            ) : (
              <KeyIcon size={14} className="text-running" />
            )
          }
          at={entry.at}
        >
          <p className="flex min-w-0 items-center gap-1.5 text-13 text-fg-2">
            {who ? <Person name={who.name} image={who.image} size="xs" /> : null}
            <span className="truncate">
              {g.revokedAt ? "revoked " : ended ? "" : "turned "}
              <code className="font-mono text-mono text-fg">{flagFor(g.capability)}</code>{" "}
              {g.revokedAt
                ? "for this agent"
                : ended
                  ? "expired: Leash removed the Flagsmith override"
                  : `on for this agent until ${formatClock(g.expiresAt, false)} (Flagsmith identity override)`}
            </span>
          </p>
        </Row>
      );
    }
    case "stop": {
      const who = byUser(entry.actorUserId);
      const everyone = entry.scope === "all";
      return (
        <Row
          icon={
            entry.on ? (
              everyone ? (
                <PowerIcon size={14} className="text-blocked" />
              ) : (
                <StopIcon size={14} className="text-blocked" />
              )
            ) : (
              <PlayIcon size={14} className="text-allowed" />
            )
          }
          at={entry.at}
        >
          <p className="flex min-w-0 items-center gap-1.5 text-13 text-fg-2">
            {who ? <Person name={who.name} image={who.image} size="xs" /> : null}
            <span className="truncate">
              {everyone
                ? entry.on
                  ? "Kill switch on: every agent stopped"
                  : "Kill switch off: agents resumed"
                : entry.on
                  ? "This agent was stopped"
                  : "This agent was resumed"}
              {entry.reason ? <span className="text-fg-3"> · “{entry.reason}”</span> : null}
            </span>
          </p>
        </Row>
      );
    }
  }
}

/** The session timeline: newest at the bottom, pinned while you're at the end. */
export function Timeline({ items }: { items: TimelineItem[] | null }) {
  const { approvals } = useLeash();
  const scroller = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const count = useRef(0);

  const byId = useMemo(() => new Map(approvals.map((a) => [a.id, a])), [approvals]);
  const entries = useMemo(() => group(items ?? []), [items]);
  const decisions = useMemo(() => finalDecisions(items ?? []), [items]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !items) return;
    const grew = items.length > count.current;
    const first = count.current === 0;
    count.current = items.length;
    if (first || (grew && pinned)) el.scrollTop = el.scrollHeight;
    else if (grew) setUnseen((n) => n + 1);
  }, [items, pinned]);

  useEffect(() => {
    if (pinned) setUnseen(0);
  }, [pinned]);

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
        }}
        className="h-full overflow-y-auto"
      >
        <div className="mx-auto flex w-full max-w-[860px] flex-col px-3 py-4 md:px-6">
          {items === null ? (
            <div className="flex flex-col gap-3">
              {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                <Skeleton
                  key={i}
                  className="h-7 w-full rounded-lg"
                  style={{ opacity: 1 - i * 0.12 }}
                />
              ))}
            </div>
          ) : (
            entries.map((e) => <Item key={e.id} entry={e} approvals={byId} decisions={decisions} />)
          )}
        </div>
      </div>
      {unseen > 0 && !pinned ? (
        <button
          type="button"
          onClick={() => {
            const el = scroller.current;
            if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
          }}
          className="focus-ring absolute bottom-4 left-1/2 flex h-8 -translate-x-1/2 animate-pop items-center gap-1.5 rounded-full bg-raised px-3 text-12 text-fg shadow-menu"
        >
          <ArrowDownIcon size={14} />
          New activity
        </button>
      ) : null}
    </div>
  );
}
