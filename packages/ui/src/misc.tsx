import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}
    >
      {icon ? (
        <div className="mb-4 flex size-10 items-center justify-center rounded-lg bg-background-100 text-gray-900 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)] [&_svg]:size-5">
          {icon}
        </div>
      ) : null}
      <p className="font-medium text-14 text-gray-1000">{title}</p>
      {description ? (
        <p className="mt-1 max-w-sm text-balance text-13 text-gray-900">{description}</p>
      ) : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export interface StatProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "default" | "green" | "amber" | "red";
  className?: string;
}

const statTone = {
  default: "text-gray-1000",
  green: "text-green-900",
  amber: "text-amber-900",
  red: "text-red-900",
};

export function Stat({ label, value, hint, tone = "default", className }: StatProps) {
  return (
    <div className={cn("min-w-0 px-4 py-3.5", className)}>
      <div className="truncate text-13 text-gray-900">{label}</div>
      <div className={cn("tabular mt-1 font-semibold text-24", statTone[tone])}>{value}</div>
      {hint ? <div className="mt-0.5 truncate text-12 text-gray-800">{hint}</div> : null}
    </div>
  );
}

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("animate-pulse rounded-md bg-gray-alpha-200", className)} {...props} />;
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  count?: number;
  /** Tints the segment while selected, for options that mean a status. */
  tone?: "green" | "amber" | "red";
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  label: string;
  disabled?: boolean;
  /** Tooltip for the whole control, e.g. why it's disabled. */
  title?: string;
  className?: string;
}

const segmentTone = {
  green: "bg-green-200 text-green-900 shadow-[inset_0_0_0_1px_var(--ds-green-400)]",
  amber: "bg-amber-200 text-amber-900 shadow-[inset_0_0_0_1px_var(--ds-amber-400)]",
  red: "bg-red-200 text-red-900 shadow-[inset_0_0_0_1px_var(--ds-red-400)]",
};

/** Geist-style filter tabs. */
export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  label,
  disabled,
  title,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      title={title}
      className={cn(
        "inline-flex h-8 items-center gap-0.5 rounded-md bg-background-100 p-0.5 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)]",
        disabled && "cursor-not-allowed opacity-70",
        className,
      )}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a styled radio button group
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onValueChange(o.value)}
            className={cn(
              // Disabled segments let the hover through, so the group's tooltip still shows.
              "focus-ring inline-flex h-full items-center justify-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 font-medium text-13 transition-colors disabled:pointer-events-none",
              active
                ? o.tone
                  ? segmentTone[o.tone]
                  : "bg-gray-alpha-300 text-gray-1000"
                : "text-gray-900 hover:text-gray-1000",
            )}
          >
            {o.label}
            {o.count !== undefined ? (
              <span className={cn("tabular text-12", active ? "text-gray-1000" : "text-gray-700")}>
                {o.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
