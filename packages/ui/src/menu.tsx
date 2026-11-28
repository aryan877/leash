"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { cn } from "./cn";

export interface MenuProps {
  /** Renders the trigger; spread `props` onto a <button>. */
  trigger: (props: {
    "aria-expanded": boolean;
    "aria-controls": string;
    "aria-haspopup": "menu";
    onClick: () => void;
  }) => ReactNode;
  align?: "start" | "end";
  className?: string;
  children: (close: () => void) => ReactNode;
}

/** A small popover menu: click to open, Esc or click outside to close. */
export function Menu({ trigger, align = "start", className, children }: MenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      {trigger({
        "aria-expanded": open,
        "aria-controls": id,
        "aria-haspopup": "menu",
        onClick: () => setOpen((o) => !o),
      })}
      {open ? (
        <div
          id={id}
          role="menu"
          className={cn(
            "absolute top-full z-50 mt-1.5 min-w-[220px] animate-fade-in rounded-lg bg-background-100 p-1 shadow-menu",
            align === "end" ? "right-0" : "left-0",
            className,
          )}
        >
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2 pt-1.5 pb-1 text-12 text-gray-800">{children}</div>;
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-gray-alpha-300" />;
}

export const menuItemClass =
  "focus-ring flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-14 text-gray-1000 transition-colors hover:bg-gray-alpha-200 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-gray-900";
