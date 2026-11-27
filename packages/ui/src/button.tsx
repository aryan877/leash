import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "./cn";
import { Spinner } from "./spinner";

export const buttonVariants = cva(
  "focus-ring relative inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-[background-color,color,box-shadow,opacity] duration-150 disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        /** White on black. One per view. */
        primary: "bg-gray-1000 text-background-200 hover:bg-gray-1000/85",
        secondary:
          "bg-background-100 text-gray-1000 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)] hover:bg-gray-100",
        tertiary: "text-gray-1000 hover:bg-gray-alpha-200",
        ghost: "text-gray-900 hover:bg-gray-alpha-100 hover:text-gray-1000",
        /** Reserved for the kill switch. Nothing else on screen is red. */
        danger: "bg-red-800 text-white hover:bg-red-700",
      },
      size: {
        xs: "h-6 rounded-sm px-2 text-12 [&_svg]:size-3.5",
        sm: "h-8 px-3 text-13 [&_svg]:size-4",
        md: "h-9 px-3.5 text-14 [&_svg]:size-4",
        lg: "h-11 px-4 text-14 [&_svg]:size-4",
        icon: "size-8 [&_svg]:size-4",
        "icon-xs": "size-6 rounded-sm [&_svg]:size-3.5",
      },
    },
    defaultVariants: { variant: "secondary", size: "sm" },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  if (asChild) {
    return (
      <Slot className={cn(buttonVariants({ variant, size }), className)} {...props}>
        {children}
      </Slot>
    );
  }
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Spinner className="size-3.5" /> : null}
      {children}
    </button>
  );
}
