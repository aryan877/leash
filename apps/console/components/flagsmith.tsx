import { type Decision, KILL_SWITCH_FLAG, type LeashEvent } from "@leash/core";
import { FlagIcon, FlaskIcon, HeartPulseIcon, type IconProps, PowerIcon } from "@leash/icons";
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

/** The earned-autonomy arm that decided this action. */
export function ExperimentChip({
  experiment,
  className,
}: {
  experiment: NonNullable<Decision["experiment"]>;
  className?: string;
}) {
  const auto = experiment.variant === "auto";
  return (
    <span
      title={`Experiment ${experiment.flag}, variant ${experiment.variant}`}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-sm px-1.5 font-medium text-11",
        auto ? "bg-blue-200 text-blue-900" : "bg-gray-alpha-200 text-gray-1000",
        className,
      )}
    >
      <FlaskIcon className="size-3" aria-hidden />
      {experiment.variant} arm
    </span>
  );
}

export type SystemEvent = Extract<LeashEvent, { type: "flagsmith" | "health" }>;

export const isSystemEvent = (e: LeashEvent): e is SystemEvent =>
  e.type === "flagsmith" || e.type === "health";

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

export const systemToneClass: Record<SystemTone, string> = {
  red: "bg-red-200 text-red-900",
  green: "bg-green-200 text-green-900",
  blue: "bg-blue-200 text-blue-900",
  gray: "bg-gray-200 text-gray-900",
};
