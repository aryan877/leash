"use client";

import { XIcon } from "@leash/icons";
import { type HTMLAttributes, type ReactNode, useEffect, useRef } from "react";
import { cn } from "./cn";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `modal` centres a card; `sheet` slides a full-height panel in from the right. */
  variant?: "modal" | "sheet";
  /** Accessible name when there is no visible DialogTitle. */
  label?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Native <dialog> with showModal(): focus trapping, Esc to close and a top-layer backdrop come
 * from the browser. Clicking the backdrop closes it.
 */
export function Dialog({
  open,
  onOpenChange,
  variant = "modal",
  label,
  className,
  children,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      // Keyboard focus starts on the dialog, not its first button, unless a field asks for it.
      if (!el.querySelector("[autofocus]")) el.focus();
    }
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      tabIndex={-1}
      onClose={() => onOpenChange(false)}
      onClick={(e) => {
        if (e.target === e.currentTarget) onOpenChange(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onOpenChange(false);
      }}
      className={cn(
        "m-0 max-h-none max-w-none overflow-visible bg-transparent p-0 text-gray-1000 outline-none backdrop:bg-black/70",
        variant === "modal" &&
          "fixed inset-0 m-auto h-fit w-[calc(100%-2rem)] max-w-[440px] open:animate-dialog-in",
        variant === "sheet" &&
          "fixed inset-y-0 right-0 left-auto h-dvh w-full max-w-[560px] open:animate-sheet-in",
        className,
      )}
    >
      {open ? (
        <div
          className={cn(
            "flex flex-col bg-background-100",
            variant === "modal" && "rounded-xl shadow-modal",
            variant === "sheet" && "h-full border-l",
          )}
        >
          {children}
        </div>
      ) : null}
    </dialog>
  );
}

export function DialogHeader({
  className,
  children,
  onClose,
  ...props
}: HTMLAttributes<HTMLDivElement> & { onClose?: () => void }) {
  return (
    <div
      className={cn("flex items-start justify-between gap-4 px-5 pt-5 pb-3", className)}
      {...props}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {onClose ? (
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="focus-ring -mt-1 -mr-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-gray-900 transition-colors hover:bg-gray-alpha-200 hover:text-gray-1000"
        >
          <XIcon size={16} />
        </button>
      ) : null}
    </div>
  );
}

export function DialogTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("font-semibold text-16 text-gray-1000", className)} {...props} />;
}

export function DialogDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("mt-1 text-14 text-gray-900", className)} {...props} />;
}

export function DialogBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-5 pb-5", className)} {...props} />;
}

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-b-xl border-t bg-gray-alpha-100 px-5 py-3.5",
        className,
      )}
      {...props}
    />
  );
}
