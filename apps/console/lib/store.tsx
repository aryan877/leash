"use client";

import type {
  AgentSummary,
  Approval,
  ApprovalAnswer,
  Grant,
  KillSwitch,
  LeashEvent,
} from "@leash/core";
import { usePathname } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { api, type CapabilityRow, type Health, parseEvent } from "./api";
import { OPERATOR } from "./config";
import { agentName, capabilityLabels } from "./format";

export type StreamState = "connecting" | "live" | "offline";

interface Data {
  /** Newest first. */
  events: LeashEvent[];
  /** Ids that arrived over the stream after the page loaded (they get an entrance highlight). */
  fresh: ReadonlySet<string>;
  approvals: Approval[];
  grants: Grant[];
  agents: AgentSummary[];
  kill: KillSwitch | null;
}

type Action =
  | { type: "load"; data: Partial<Omit<Data, "fresh">> }
  | { type: "event"; event: LeashEvent }
  | { type: "approval"; approval: Approval }
  | { type: "grant"; grant: Grant }
  | { type: "kill"; kill: KillSwitch };

const time = (s: string) => Date.parse(s) || 0;
const byAt = (a: { at: string }, b: { at: string }) => time(b.at) - time(a.at);
const byCreated = (a: { createdAt: string }, b: { createdAt: string }) =>
  time(b.createdAt) - time(a.createdAt);

/** Replays can deliver an older snapshot after a newer one; never move a record backwards. */
function upsert<T extends { id: string; createdAt: string }>(
  items: T[],
  item: T,
  isNewer: (current: T, incoming: T) => boolean,
) {
  const i = items.findIndex((x) => x.id === item.id);
  if (i < 0) return [item, ...items].sort(byCreated);
  const current = items[i] as T;
  return isNewer(current, item) ? items.with(i, item) : items;
}

const approvalNewer = (cur: Approval, next: Approval) =>
  !(cur.status !== "pending" && next.status === "pending");
const grantNewer = (cur: Grant, next: Grant) => !(cur.revokedAt && !next.revokedAt);

const MAX_EVENTS = 1000;

function mergeEvents(current: LeashEvent[], incoming: LeashEvent[]) {
  const seen = new Map(current.map((e) => [e.id, e]));
  for (const e of incoming) seen.set(e.id, e);
  return [...seen.values()].sort(byAt).slice(0, MAX_EVENTS);
}

function reducer(state: Data, action: Action): Data {
  switch (action.type) {
    case "load": {
      const { events, ...rest } = action.data;
      return {
        ...state,
        ...rest,
        events: events ? mergeEvents(state.events, events) : state.events,
      };
    }
    case "event": {
      const e = action.event;
      if (state.events.some((x) => x.id === e.id)) return state;
      const head = state.events[0];
      const events =
        !head || time(e.at) >= time(head.at)
          ? [e, ...state.events].slice(0, MAX_EVENTS)
          : mergeEvents(state.events, [e]);
      const next: Data = { ...state, events, fresh: new Set(state.fresh).add(e.id) };
      if (e.type === "approval")
        next.approvals = upsert(state.approvals, e.approval, approvalNewer);
      if (e.type === "grant") next.grants = upsert(state.grants, e.grant, grantNewer);
      if (e.type === "kill") next.kill = e.kill;
      return next;
    }
    case "approval":
      return { ...state, approvals: upsert(state.approvals, action.approval, approvalNewer) };
    case "grant":
      return { ...state, grants: upsert(state.grants, action.grant, grantNewer) };
    case "kill":
      return { ...state, kill: action.kill };
  }
}

export interface Toast {
  id: number;
  title: string;
  description?: string;
  tone: "default" | "success" | "error" | "warning";
  href?: string;
}

interface Leash extends Data {
  ready: boolean;
  /** Gateway reachable at the last poll, plus Flagsmith as the gateway sees it. */
  health: (Health & { gateway: boolean }) | null;
  stream: StreamState;
  loadError: string | null;
  catalogue: CapabilityRow[];
  flagsmithUrl: string | null;
  pending: Approval[];
  answer: (approval: Approval, answer: Omit<ApprovalAnswer, "by">) => Promise<boolean>;
  revoke: (grant: Grant) => Promise<boolean>;
  setKill: (on: boolean, reason?: string) => Promise<boolean>;
  reload: () => Promise<void>;
  toasts: Toast[];
  notify: (toast: Omit<Toast, "id">) => void;
  dismiss: (id: number) => void;
}

const LeashContext = createContext<Leash | null>(null);

export function useLeash() {
  const ctx = useContext(LeashContext);
  if (!ctx) throw new Error("useLeash must be used inside <LeashProvider>");
  return ctx;
}

const initial: Data = {
  events: [],
  fresh: new Set(),
  approvals: [],
  grants: [],
  agents: [],
  kill: null,
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function LeashProvider({ children }: { children: ReactNode }) {
  const [data, dispatch] = useReducer(reducer, initial);
  const [ready, setReady] = useState(false);
  const [health, setHealth] = useState<Leash["health"]>(null);
  const [stream, setStream] = useState<StreamState>("connecting");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalogue, setCatalogue] = useState<CapabilityRow[]>([]);
  const [flagsmithUrl, setFlagsmithUrl] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const agentsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const notify = useCallback(
    (toast: Omit<Toast, "id">) => {
      const id = ++toastId.current;
      setToasts((t) => [...t.slice(-3), { ...toast, id }]);
      setTimeout(() => dismiss(id), toast.tone === "error" ? 7000 : 4500);
    },
    [dismiss],
  );

  const reload = useCallback(async () => {
    const [events, approvals, grants, agents, kill, caps] = await Promise.allSettled([
      api.events(),
      api.approvals(),
      api.grants(),
      api.agents(),
      api.kill(),
      api.capabilities(),
    ]);
    const value = <T,>(r: PromiseSettledResult<T>) =>
      r.status === "fulfilled" ? r.value : undefined;
    dispatch({
      type: "load",
      data: {
        events: value(events),
        approvals: value(approvals)?.sort(byCreated),
        grants: value(grants)?.sort(byCreated),
        agents: value(agents),
        kill: value(kill),
      },
    });
    const c = value(caps);
    if (c) {
      setCatalogue(c.capabilities);
      setFlagsmithUrl(c.flagsmithUrl);
    }
    const failed = [events, approvals, grants, agents, kill, caps].find(
      (r) => r.status === "rejected",
    );
    setLoadError(failed?.status === "rejected" ? message(failed.reason) : null);
    setReady(true);
  }, []);

  const refreshAgents = useCallback(() => {
    clearTimeout(agentsTimer.current);
    agentsTimer.current = setTimeout(() => {
      api
        .agents()
        .then((agents) => dispatch({ type: "load", data: { agents } }))
        .catch(() => {});
    }, 500);
  }, []);

  // Initial load, then health + kill switch every 5 s (the switch can be flipped in Flagsmith).
  useEffect(() => {
    void reload();
    const poll = async () => {
      try {
        const h = await api.health();
        setHealth({ ...h, gateway: true });
        const kill = await api.kill();
        dispatch({ type: "kill", kill });
      } catch {
        setHealth({ ok: false, flagsmith: false, gateway: false });
      }
    };
    void poll();
    const t = setInterval(poll, 5000);
    const a = setInterval(refreshAgents, 15_000);
    return () => {
      clearInterval(t);
      clearInterval(a);
    };
  }, [reload, refreshAgents]);

  // Live stream. Accepts unnamed `data:` messages and named ones (`event: decision`, …).
  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let opened = false;
    let stopped = false;

    const onMessage = (m: MessageEvent<string>) => {
      let raw: unknown;
      try {
        raw = JSON.parse(m.data);
      } catch {
        return;
      }
      const event = parseEvent(raw);
      if (!event) return;
      dispatch({ type: "event", event });
      if (event.type !== "approval") refreshAgents();
      if (event.type === "approval" && event.approval.status === "pending") {
        notify({
          tone: "warning",
          title: `${agentName(event.approval.agent.id).name} is asking`,
          description: capabilityLabels(event.approval.findings),
          href: "/approvals",
        });
      }
    };

    const connect = () => {
      if (stopped) return;
      setStream("connecting");
      es = new EventSource(api.eventsUrl);
      es.onopen = () => {
        setStream("live");
        if (opened) void reload();
        opened = true;
      };
      es.onerror = () => {
        if (!es || es.readyState === EventSource.CLOSED) {
          setStream("offline");
          es?.close();
          retry = setTimeout(connect, 4000);
        } else setStream("connecting");
      };
      es.onmessage = onMessage;
      for (const name of ["decision", "approval", "grant", "kill"]) {
        es.addEventListener(name, onMessage as EventListener);
      }
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      es?.close();
    };
  }, [notify, refreshAgents, reload]);

  const answer = useCallback<Leash["answer"]>(
    async (approval, a) => {
      try {
        const updated = await api.answer(approval.id, { ...a, by: OPERATOR });
        dispatch({ type: "approval", approval: updated });
        const who = agentName(approval.agent.id).name;
        notify(
          updated.status === "approved"
            ? {
                tone: "success",
                title: `Approved for ${updated.grantMinutes ?? a.minutes} min`,
                description: `${who} can ${capabilityLabels(approval.findings).toLowerCase()} until it expires.`,
              }
            : { tone: "default", title: "Denied", description: `${who} was told no.` },
        );
        refreshAgents();
        return true;
      } catch (err) {
        notify({ tone: "error", title: "Couldn't answer the request", description: message(err) });
        return false;
      }
    },
    [notify, refreshAgents],
  );

  const revoke = useCallback<Leash["revoke"]>(
    async (grant) => {
      try {
        dispatch({ type: "grant", grant: await api.revoke(grant.id) });
        notify({
          tone: "default",
          title: "Grant revoked",
          description: `${grant.capability} is off again for ${grant.agentId}.`,
        });
        refreshAgents();
        return true;
      } catch (err) {
        notify({ tone: "error", title: "Couldn't revoke the grant", description: message(err) });
        return false;
      }
    },
    [notify, refreshAgents],
  );

  const setKill = useCallback<Leash["setKill"]>(
    async (on, reason) => {
      try {
        dispatch({ type: "kill", kill: await api.setKill(on, reason) });
        refreshAgents();
        return true;
      } catch (err) {
        notify({
          tone: "error",
          title: "Couldn't change the kill switch",
          description: message(err),
        });
        return false;
      }
    },
    [notify, refreshAgents],
  );

  const pending = useMemo(
    () => data.approvals.filter((a) => a.status === "pending"),
    [data.approvals],
  );

  // "(2) Approvals · Leash" while anyone is waiting.
  const pathname = usePathname();
  // biome-ignore lint/correctness/useExhaustiveDependencies: Next resets the title on navigation, so re-prefix it.
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, "");
    document.title = pending.length > 0 ? `(${pending.length}) ${base}` : base;
  }, [pending.length, pathname]);

  const value: Leash = {
    ...data,
    ready,
    health,
    stream,
    loadError,
    catalogue,
    flagsmithUrl,
    pending,
    answer,
    revoke,
    setKill,
    reload,
    toasts,
    notify,
    dismiss,
  };

  return <LeashContext.Provider value={value}>{children}</LeashContext.Provider>;
}
