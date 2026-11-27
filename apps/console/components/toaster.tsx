"use client";

import { cn } from "@leash/ui";
import { ArrowRight, Check, CircleX, Hand, Info, X } from "lucide-react";
import Link from "next/link";
import { type Toast, useLeash } from "@/lib/store";

const icons: Record<Toast["tone"], { icon: typeof Check; className: string }> = {
  default: { icon: Info, className: "text-gray-900" },
  success: { icon: Check, className: "text-green-900" },
  warning: { icon: Hand, className: "text-amber-900" },
  error: { icon: CircleX, className: "text-red-900" },
};

export function Toaster() {
  const { toasts, dismiss } = useLeash();
  return (
    <section
      aria-label="Notifications"
      aria-live="polite"
      className="pointer-events-none fixed right-0 bottom-0 z-50 flex w-full flex-col items-end gap-2 p-4 sm:max-w-[400px]"
    >
      {toasts.map((t) => {
        const { icon: Icon, className } = icons[t.tone];
        return (
          <div
            key={t.id}
            className="pointer-events-auto flex w-full animate-toast-in items-start gap-3 rounded-lg bg-background-100 p-3.5 shadow-menu"
          >
            <Icon className={cn("mt-0.5 size-4 shrink-0", className)} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-14 text-gray-1000">{t.title}</p>
              {t.description ? (
                <p className="mt-0.5 text-13 text-gray-900">{t.description}</p>
              ) : null}
              {t.href ? (
                <Link
                  href={t.href}
                  onClick={() => dismiss(t.id)}
                  className="focus-ring mt-2 inline-flex items-center gap-1 rounded-sm font-medium text-13 text-gray-1000 hover:underline"
                >
                  Review <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => dismiss(t.id)}
              className="focus-ring -mt-1 -mr-1 inline-flex size-6 items-center justify-center rounded-md text-gray-800 hover:bg-gray-alpha-200 hover:text-gray-1000"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        );
      })}
    </section>
  );
}
