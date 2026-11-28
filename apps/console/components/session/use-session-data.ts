"use client";

import type { AgentDetail, TimelineItem } from "@leash/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLeash } from "@/lib/store";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * One session's timeline: a full read on open (and every 30 s, which also refreshes approval
 * statuses), then only what's new (`?after=`) on activity events, other live events and a 3 s poll.
 */
export function useTimeline(key: string) {
  const { api, events, lastActivity } = useLeash();
  const [items, setItems] = useState<TimelineItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef<string | undefined>(undefined);

  const full = useCallback(async () => {
    try {
      const all = await api.timeline(key);
      latest.current = all.at(-1)?.at;
      setItems(all);
      setError(null);
    } catch (err) {
      setError(message(err));
    }
  }, [api, key]);

  const more = useCallback(async () => {
    if (!latest.current) return full();
    try {
      const fresh = await api.timeline(key, latest.current);
      if (!fresh.length) return;
      setItems((current) => {
        const byId = new Map((current ?? []).map((i) => [i.id, i]));
        for (const i of fresh) byId.set(i.id, i);
        const merged = [...byId.values()].sort((a, b) => a.at.localeCompare(b.at));
        latest.current = merged.at(-1)?.at;
        return merged;
      });
    } catch (err) {
      setError(message(err));
    }
  }, [api, key, full]);

  useEffect(() => {
    setItems(null);
    latest.current = undefined;
    void full();
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void more();
    }, 3000);
    const sweep = setInterval(() => void full(), 30_000);
    return () => {
      clearInterval(poll);
      clearInterval(sweep);
    };
  }, [full, more]);

  const head = events[0]?.id;
  useEffect(() => {
    if (!head) return;
    const t = setTimeout(() => void more(), 150);
    return () => clearTimeout(t);
  }, [head, more]);

  useEffect(() => {
    if (lastActivity?.sessionKey === key) void more();
  }, [lastActivity, key, more]);

  return { items, error, reload: full };
}

/** The inspector's agent: re-read on live events and every 10 s. */
export function useAgentDetail(agentId: string) {
  const { api, events } = useLeash();
  const [data, setData] = useState<AgentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async () => {
    try {
      setData(await api.agent(agentId));
      setError(null);
    } catch (err) {
      setError(message(err));
    }
  }, [api, agentId]);
  useEffect(() => {
    setData(null);
    void run();
    const t = setInterval(() => void run(), 10_000);
    return () => clearInterval(t);
  }, [run]);
  const head = events[0]?.id;
  useEffect(() => {
    if (!head) return;
    const t = setTimeout(() => void run(), 250);
    return () => clearTimeout(t);
  }, [head, run]);
  return { data, error, reload: run };
}
