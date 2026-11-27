"use client";

import { useSyncExternalStore } from "react";
import { cn } from "./cn";

// One shared 1 s clock for every relative time and countdown on the page.
let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const l of listeners) l();
    }, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/** Current time in ms, re-rendering once a second. */
export function useNow() {
  return useSyncExternalStore(
    subscribe,
    () => now,
    () => now,
  );
}

const toMs = (d: Date | string | number) =>
  d instanceof Date ? d.getTime() : new Date(d).getTime();

export function formatRelative(date: Date | string | number, at = Date.now()) {
  const s = Math.round((at - toMs(date)) / 1000);
  const future = s < 0;
  const a = Math.abs(s);
  let v: string;
  if (a < 5) return "just now";
  if (a < 60) v = `${a}s`;
  else if (a < 3600) v = `${Math.floor(a / 60)}m`;
  else if (a < 86_400) v = `${Math.floor(a / 3600)}h`;
  else if (a < 86_400 * 7) v = `${Math.floor(a / 86_400)}d`;
  else
    return new Date(toMs(date)).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return future ? `in ${v}` : `${v} ago`;
}

/** 24-hour wall clock, e.g. 14:32:05 (or 14:32 without seconds). */
export function formatClock(date: Date | string | number, seconds = true) {
  return new Date(toMs(date)).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
    hour12: false,
  });
}

/** m:ss (or h:mm:ss) for a positive duration in ms. */
export function formatCountdown(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export interface RelativeTimeProps {
  date: Date | string | number;
  className?: string;
}

/** "12s ago" that keeps itself current; the exact time is in the tooltip. */
export function RelativeTime({ date, className }: RelativeTimeProps) {
  useNow();
  const d = new Date(toMs(date));
  return (
    <time
      dateTime={d.toISOString()}
      title={d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" })}
      className={cn("tabular whitespace-nowrap", className)}
      suppressHydrationWarning
    >
      {formatRelative(d)}
    </time>
  );
}
