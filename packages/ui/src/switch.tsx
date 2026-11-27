"use client";

import type { InputHTMLAttributes } from "react";
import { cn } from "./cn";

export interface SwitchProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange" | "size"> {
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  size?: "sm" | "md";
}

/** A real checkbox with role="switch", drawn as a Geist toggle. */
export function Switch({
  checked,
  onCheckedChange,
  size = "md",
  className,
  disabled,
  ...props
}: SwitchProps) {
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center",
        size === "sm" ? "h-4 w-7" : "h-5 w-9",
        disabled && "opacity-50",
        className,
      )}
    >
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onCheckedChange?.(e.currentTarget.checked)}
        className="peer absolute inset-0 z-10 m-0 cursor-pointer appearance-none rounded-full disabled:cursor-not-allowed"
        {...props}
      />
      <span
        aria-hidden
        className="absolute inset-0 rounded-full bg-gray-alpha-300 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-400)] transition-colors duration-150 peer-checked:bg-gray-1000 peer-focus-visible:shadow-[var(--ds-focus-ring)]"
      />
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-0.5 left-0.5 rounded-full bg-gray-1000 shadow-sm transition-transform duration-150 ease-snappy peer-checked:bg-background-200",
          size === "sm" ? "size-3 peer-checked:translate-x-3" : "size-4 peer-checked:translate-x-4",
        )}
      />
    </span>
  );
}
