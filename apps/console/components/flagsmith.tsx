import { type Decision, KILL_SWITCH_FLAG, type LeashEvent } from "@leash/core";
import { FlagIcon, HeartPulseIcon, type IconProps, PowerIcon } from "@leash/icons";
import { cn } from "@leash/ui";
import type { ComponentType } from "react";
import { flagsmithChangeText, flagsmithReasonText, healthText } from "@/lib/format";

type ReasonSource = Pick<
  Decision,
  "flagsmithReason" | "grantId" | "killSwitch" | "outcome" | "experiment"
>;

/** "Flagsmith: segment trusted-agents matched", with the raw evaluation reason on hover. */
export function FlagsmithReasonChip({
  decision,
  className,
}: {
  decision: ReasonSource;
  className?: string;
}) {
  const text = flagsmithReasonText(decision);
  if (!text) return null;
  return (
    <span
      title={`Flagsmith evaluation reason: ${decision.flagsmithReason}`}
      className={cn(
        "inline-flex h-5 max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-sm bg-gray-alpha-100 px-1.5 text-11 text-gray-900 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-300)]",
        className,
      )}
    >
      <FlagIcon className="size-3 shrink-0" aria-hidden />
      <span className="truncate">
        <span className="text-gray-800">Flagsmith:</span> {text}
      </span>
    </span>
  );
}

export type SystemEvent = Extract<LeashEvent, { type: "flagsmith" | "health" }>;

export type SystemTone = "red" | "green" | "blue" | "gray";

export interface SystemView {
  icon: ComponentType<IconProps>;
  tone: SystemTone;
  text: string;
  /** Short tag shown where a decision would show its outcome. */
  tag: string;
}

/** Changes made in Flagsmith itself (webhook) and Leash's Feature Health reports. */
export function systemView(e: SystemEvent): SystemView {
  if (e.type === "health") {
    const bad = e.health.status === "unhealthy";
    return {
      icon: HeartPulseIcon,
      tone: bad ? "red" : "green",
      text: healthText(e.health),
      tag: bad ? "Unhealthy" : "Healthy",
    };
  }
  const kill = e.change.feature === KILL_SWITCH_FLAG && !e.change.identity;
  return {
    icon: kill ? PowerIcon : FlagIcon,
    tone: kill ? (e.change.enabled ? "red" : "green") : "blue",
    text: flagsmithChangeText(e.change),
    tag: "Flagsmith",
  };
}
