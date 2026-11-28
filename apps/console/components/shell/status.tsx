"use client";

import type { SessionStatus } from "@leash/core";
import { StopIcon } from "@leash/icons";
import { cn, formatCountdown, useNow } from "@leash/ui";

const dot: Record<Exclude<SessionStatus, "stopped">, string> = {
  waiting: "bg-waiting animate-pulse-dot",
  running: "bg-running",
  quiet: "bg-fg-3/60",
};

/** Live status: a dot (pulsing only while waiting) or the stop glyph. */
export function SessionDot({ status, className }: { status: SessionStatus; className?: string }) {
  if (status === "stopped") return <StopIcon size={12} className={cn("text-blocked", className)} />;
  return (
    <span
      aria-hidden
      className={cn("inline-block size-[7px] shrink-0 rounded-full", dot[status], className)}
    />
  );
}

/** "0:42" until the request times out; turns red in the last 30 seconds. */
export function Countdown({ to, className }: { to: string; className?: string }) {
  const now = useNow();
  const left = Date.parse(to) - now;
  return (
    <span
      className={cn(
        "tabular font-mono text-12",
        left < 30_000 ? "text-blocked" : "text-waiting",
        className,
      )}
      suppressHydrationWarning
    >
      {left > 0 ? formatCountdown(left) : "0:00"}
    </span>
  );
}
