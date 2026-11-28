import type { HTMLAttributes } from "react";
import { cn } from "./cn";

export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-sm bg-gray-100 px-1 font-medium font-sans text-11 text-gray-900 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-400),inset_0_-1px_0_var(--ds-gray-alpha-400)]",
        className,
      )}
      {...props}
    />
  );
}
