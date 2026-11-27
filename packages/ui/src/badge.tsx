import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "./cn";

export const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full font-medium [&_svg]:size-3 [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        gray: "bg-gray-alpha-200 text-gray-1000",
        green: "bg-green-200 text-green-900",
        amber: "bg-amber-200 text-amber-900",
        red: "bg-red-200 text-red-900",
        blue: "bg-blue-200 text-blue-900",
        outline: "text-gray-900 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-400)]",
      },
      size: {
        sm: "h-5 px-1.5 text-11",
        md: "h-6 px-2 text-12",
      },
    },
    defaultVariants: { tone: "gray", size: "md" },
  },
);

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, size, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone, size }), className)} {...props} />;
}

/** A mono, square-ish tag for identifiers like `prod_db_write` or `cap_secrets_read`. */
export function Tag({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-sm bg-gray-alpha-100 px-1.5 font-mono text-11 text-gray-1000 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-300)]",
        className,
      )}
      {...props}
    />
  );
}
