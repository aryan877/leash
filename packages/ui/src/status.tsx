import { cn } from "./cn";

export type Status =
  | "allowed"
  | "asked"
  | "denied"
  | "pending"
  | "approved"
  | "expired"
  | "granted"
  | "revoked";

type Tone = "green" | "amber" | "red" | "blue" | "gray";

const statuses: Record<Status, { tone: Tone; label: string }> = {
  allowed: { tone: "green", label: "Allowed" },
  asked: { tone: "amber", label: "Asked" },
  denied: { tone: "red", label: "Denied" },
  pending: { tone: "amber", label: "Waiting" },
  approved: { tone: "green", label: "Approved" },
  expired: { tone: "gray", label: "Expired" },
  granted: { tone: "blue", label: "Granted" },
  revoked: { tone: "gray", label: "Revoked" },
};

const pill: Record<Tone, string> = {
  green: "bg-green-200 text-green-900",
  amber: "bg-amber-200 text-amber-900",
  red: "bg-red-200 text-red-900",
  blue: "bg-blue-200 text-blue-900",
  gray: "bg-gray-alpha-200 text-gray-900",
};

const dot: Record<Tone, string> = {
  green: "bg-green-700",
  amber: "bg-amber-700",
  red: "bg-red-700",
  blue: "bg-blue-700",
  gray: "bg-gray-600",
};

export interface StatusDotProps {
  tone: Tone;
  /** A slow ring that says "this is live". */
  pulse?: boolean;
  className?: string;
}

export function StatusDot({ tone, pulse, className }: StatusDotProps) {
  return (
    <span className={cn("relative inline-flex size-2 shrink-0", className)} aria-hidden>
      {pulse ? (
        <span
          className={cn("absolute inset-0 animate-ping-slow rounded-full opacity-60", dot[tone])}
        />
      ) : null}
      <span className={cn("relative inline-flex size-full rounded-full", dot[tone])} />
    </span>
  );
}

export interface StatusPillProps {
  status: Status;
  /** Override the default label, e.g. "Approved · 15 min". */
  label?: string;
  size?: "sm" | "md";
  className?: string;
}

/** Outcome of a decision or approval: allowed green, asked amber, denied red. */
export function StatusPill({ status, label, size = "md", className }: StatusPillProps) {
  const s = statuses[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full font-medium",
        size === "sm" ? "h-5 px-1.5 text-11" : "h-6 pr-2.5 pl-2 text-12",
        pill[s.tone],
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full", dot[s.tone])} aria-hidden />
      {label ?? s.label}
    </span>
  );
}
