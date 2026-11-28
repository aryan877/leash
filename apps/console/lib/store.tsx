"use client";

import {
  type AgentSummary,
  type Approval,
  type ApprovalAnswer,
  type CapabilityId,
  type Grant,
  KILL_SWITCH_FLAG,
  type KillSwitch,
  type SessionSummary,
} from "@leash/core";
import { usePathname, useRouter } from "next/navigation";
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
import { toast } from "sonner";
import {
  type CapabilityRow,
  type ConsoleEvent,
  createApi,
  type Health,
  type LeashApi,
  parseEvent,
} from "./api";
import {
  agentName,
  capabilityLabels,
  capabilityPhrase,
  flagsmithChangeText,
  healthText,
} from "./format";

export type StreamState = "connecting" | "live" | "offline";

interface Data {
  /** Newest first. */
  events: ConsoleEvent[];
  /** Ids that arrived over the stream after the page loaded (they get an entrance highlight). */
  fresh: ReadonlySet<string>;
  approvals: Approval[];
  grants: Grant[];
  agents: AgentSummary[];
  kill: KillSwitch | null;
}

type Action =
  | { type: "load"; data: Partial<Omit<Data, "fresh">> }
  | { type: "event"; event: ConsoleEvent }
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

function mergeEvents(current: ConsoleEvent[], incoming: ConsoleEvent[]) {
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
      // Flipped in the Flagsmith dashboard: react now, the next /v1/kill poll confirms it.
      if (
        e.type === "flagsmith" &&
        e.change.feature === KILL_SWITCH_FLAG &&
        !e.change.identity &&
        e.change.enabled !== undefined &&
        time(e.at) >= time(state.kill?.changedAt ?? "")
      ) {
        next.kill = {
          on: e.change.enabled,
          changedAt: e.at,
          reason: e.change.enabled ? state.kill?.reason : undefined,
        };
      }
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
  title: string;
  description?: string;
  tone: "default" | "success" | "error" | "warning";
  /** Org-relative path, e.g. "/activity". */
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
  notify: (toast: Toast) => void;
  /** Gateway client for this organisation (through the console's BFF). */
  api: LeashApi;
  /** Turn a capability on for one agent for a while (a person's grant). */
  grantAccess: (agentId: string, capability: CapabilityId, minutes: number) => Promise<boolean>;
  /** Replace one capability row after a policy change, without refetching the catalogue. */
  patchCapability: (row: CapabilityRow) => void;
  refreshCatalogue: () => void;
  /** Live agent sessions (sidebar). null until the first load. */
  sessions: SessionSummary[] | null;
  sessionsError: string | null;
  refreshSessions: () => void;
  /** Per-agent kill switch. */
  stopAgent: (agentId: string, on: boolean, reason?: string) => Promise<boolean>;
  /** The session that last reported activity (activity events aren't kept in `events`). */
  lastActivity: { sessionKey: string; id: string } | null;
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

export function LeashProvider({ org, children }: { org: string; children: ReactNode }) {
  const api = useMemo(() => createApi(org), [org]);
  const router = useRouter();
  const [data, dispatch] = useReducer(reducer, initial);
  const [ready, setReady] = useState(false);
  const [health, setHealth] = useState<Leash["health"]>(null);
  const [stream, setStream] = useState<StreamState>("connecting");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalogue, setCatalogue] = useState<CapabilityRow[]>([]);
  const [flagsmithUrl, setFlagsmithUrl] = useState<string | null>(null);
  const agentsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const notify = useCallback(
    (t: Toast) => {
      const options = {
        description: t.description,
        duration: t.tone === "error" ? 7000 : 4500,
        action: t.href
          ? { label: "Review", onClick: () => router.push(`/${org}${t.href}`) }
          : undefined,
      };
      if (t.tone === "success") toast.success(t.title, options);
      else if (t.tone === "error") toast.error(t.title, options);
      else if (t.tone === "warning") toast.warning(t.title, options);
      else toast(t.title, options);
    },
    [router, org],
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
  }, [api]);

  const [lastActivity, setLastActivity] = useState<Leash["lastActivity"]>(null);
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const sessionsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const loadSessions = useCallback(async () => {
    try {
      setSessions(await api.sessions());
      setSessionsError(null);
    } catch (err) {
      setSessionsError(message(err));
      setSessions((current) => current ?? []);
    }
  }, [api]);
  const refreshSessions = useCallback(() => {
    clearTimeout(sessionsTimer.current);
    sessionsTimer.current = setTimeout(() => void loadSessions(), 250);
  }, [loadSessions]);
  useEffect(() => {
    void loadSessions();
    const t = setInterval(() => void loadSessions(), 5000);
    return () => clearInterval(t);
  }, [loadSessions]);

  const refreshAgents = useCallback(() => {
    clearTimeout(agentsTimer.current);
    agentsTimer.current = setTimeout(() => {
      api
        .agents()
        .then((agents) => dispatch({ type: "load", data: { agents } }))
        .catch(() => {});
    }, 500);
  }, [api]);

  const catalogueTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const refreshCatalogue = useCallback(() => {
    clearTimeout(catalogueTimer.current);
    catalogueTimer.current = setTimeout(() => {
      api
        .capabilities()
        .then((c) => {
          setCatalogue(c.capabilities);
          setFlagsmithUrl(c.flagsmithUrl);
        })
        .catch(() => {});
    }, 800);
  }, [api]);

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
    // Safety net: a pending request must never stay invisible, even if a stream drops an event.
    const a = setInterval(() => {
      refreshAgents();
      api
        .approvals()
        .then((approvals) => dispatch({ type: "load", data: { approvals } }))
        .catch(() => {});
    }, 15_000);
    return () => {
      clearInterval(t);
      clearInterval(a);
    };
  }, [api, reload, refreshAgents]);

  // Live stream. Accepts unnamed `data:` messages and named ones (`event: decision`, …).
  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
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
      // Ordinary activity is frequent: it updates the sidebar and the open timeline, not the log.
      if (event.type === "activity") {
        setLastActivity({ sessionKey: event.sessionKey, id: event.id });
        refreshSessions();
        return;
      }
      dispatch({ type: "event", event });
      refreshSessions();
      if (event.type !== "approval") refreshAgents();
      if (event.type === "flagsmith") {
        refreshCatalogue();
        if (event.change.feature === KILL_SWITCH_FLAG && !event.change.identity) {
          notify({
            tone: event.change.enabled ? "error" : "success",
            title: flagsmithChangeText(event.change),
            description: event.change.enabled
              ? "Every risky action from every agent is refused."
              : "Agents are back on their normal rules.",
          });
        }
      }
      if (event.type === "health" && event.health.status === "unhealthy") {
        notify({
          tone: "warning",
          title: `${event.health.feature} marked unhealthy`,
          description: healthText(event.health),
          href: "/activity",
        });
      }
      if (event.type === "approval" && event.approval.status === "pending") {
        notify({
          tone: "warning",
          title: `${agentName(event.approval.agent.id).name} is asking`,
          description: capabilityLabels(event.approval.findings),
          href: `?approval=${encodeURIComponent(event.approval.id)}`,
        });
      }
    };

    const connect = () => {
      if (stopped) return;
      setStream("connecting");
      es = new EventSource(api.eventsUrl);
      // Re-read on every open, the first included: anything that happened between the initial
      // fetch and this subscription (e.g. a request created a second ago) is in the snapshot.
      es.onopen = () => {
        setStream("live");
        void reload();
      };
      es.onerror = () => {
        if (!es || es.readyState === EventSource.CLOSED) {
          setStream("offline");
          es?.close();
          retry = setTimeout(connect, 4000);
        } else setStream("connecting");
      };
      es.onmessage = onMessage;
      for (const name of [
        "decision",
        "approval",
        "grant",
        "kill",
        "flagsmith",
        "health",
        "activity",
      ]) {
        es.addEventListener(name, onMessage as EventListener);
      }
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      es?.close();
    };
  }, [api, notify, refreshAgents, refreshCatalogue, refreshSessions, reload]);

  const answer = useCallback<Leash["answer"]>(
    async (approval, a) => {
      try {
        const updated = await api.answer(approval.id, a);
        dispatch({ type: "approval", approval: updated });
        const who = agentName(approval.agent.id).name;
        notify(
          updated.status === "approved"
            ? {
                tone: "success",
                title: `Approved for ${updated.grantMinutes ?? a.minutes} min`,
                description: `${who} can ${capabilityPhrase(approval.findings)} until it expires.`,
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
    [api, notify, refreshAgents],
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
    [api, notify, refreshAgents],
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
    [api, notify, refreshAgents],
  );

  const grantAccess = useCallback<Leash["grantAccess"]>(
    async (agentId, capability, minutes) => {
      try {
        dispatch({ type: "grant", grant: await api.grant(agentId, capability, minutes) });
        notify({
          tone: "success",
          title: `Granted for ${minutes} min`,
          description: `${capability} is on for ${agentId} in Flagsmith until it expires.`,
        });
        refreshAgents();
        return true;
      } catch (err) {
        notify({ tone: "error", title: "Couldn't grant access", description: message(err) });
        return false;
      }
    },
    [api, notify, refreshAgents],
  );

  const patchCapability = useCallback((row: CapabilityRow) => {
    setCatalogue((rows) => rows.map((r) => (r.id === row.id ? { ...r, ...row } : r)));
  }, []);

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

  const stopAgent = useCallback<Leash["stopAgent"]>(
    async (agentId, on, reason) => {
      try {
        await api.stopAgent(agentId, on, reason);
        notify(
          on
            ? {
                tone: "warning",
                title: `${agentName(agentId).name} stopped`,
                description: `Every risky action from ${agentId} is refused until someone resumes it.`,
              }
            : { tone: "success", title: `${agentName(agentId).name} resumed` },
        );
        refreshSessions();
        refreshAgents();
        return true;
      } catch (err) {
        notify({ tone: "error", title: "Couldn't change the agent", description: message(err) });
        return false;
      }
    },
    [api, notify, refreshAgents, refreshSessions],
  );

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
    notify,
    api,
    grantAccess,
    patchCapability,
    refreshCatalogue,
    sessions,
    sessionsError,
    refreshSessions,
    stopAgent,
    lastActivity,
  };

  return <LeashContext.Provider value={value}>{children}</LeashContext.Provider>;
}
