import type { ComponentProps, HTMLAttributes } from "react";
import { cn } from "./cn";

type DivProps = ComponentProps<"div">;

export function Card({ className, ...props }: DivProps) {
  return (
    <div
      className={cn(
        "rounded-lg bg-background-100 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)]",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: DivProps) {
  return (
    <div
      className={cn("flex items-center justify-between gap-4 border-b px-4 py-3", className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("font-semibold text-14 text-gray-1000", className)} {...props} />;
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-13 text-gray-900", className)} {...props} />;
}

export function CardContent({ className, ...props }: DivProps) {
  return <div className={cn("p-4", className)} {...props} />;
}

export function CardFooter({ className, ...props }: DivProps) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-b-lg border-t bg-gray-alpha-100 px-4 py-3",
        className,
      )}
      {...props}
    />
  );
}

/** Small caps section label, e.g. FINDINGS or RAW INPUT. */
export function Eyebrow({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("font-medium text-11 text-gray-900 uppercase tracking-[0.06em]", className)}
      {...props}
    />
  );
}
