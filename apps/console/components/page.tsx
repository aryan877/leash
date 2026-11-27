"use client";

import { Button, cn } from "@leash/ui";
import { RotateCcw, Unplug } from "lucide-react";
import type { ReactNode } from "react";
import { GATEWAY_URL } from "@/lib/config";
import { useLeash } from "@/lib/store";

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <main className={cn("mx-auto w-full max-w-[1280px] px-4 pt-8 pb-24 md:px-6", className)}>
      <GatewayNotice />
      {children}
    </main>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mb-6">
      <div className="flex min-h-10 items-center justify-between gap-4">
        <h1 className="min-w-0 truncate font-semibold text-24 text-gray-1000 md:text-32">
          {title}
        </h1>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      {description ? (
        <p className="mt-1.5 max-w-2xl text-pretty text-14 text-gray-900">{description}</p>
      ) : null}
      {children}
    </div>
  );
}

export function SectionTitle({
  children,
  aside,
  className,
}: {
  children: ReactNode;
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-3 flex items-center justify-between gap-4", className)}>
      <h2 className="font-semibold text-16 text-gray-1000">{children}</h2>
      {aside}
    </div>
  );
}

/** Shown when the gateway can't be reached; the console keeps retrying on its own. */
function GatewayNotice() {
  const { health, loadError, reload } = useLeash();
  if (health?.gateway !== false && !loadError) return null;
  return (
    <div className="mb-6 flex flex-wrap items-center gap-3 rounded-lg bg-background-100 px-4 py-3 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)]">
      <Unplug className="size-4 shrink-0 text-amber-900" aria-hidden />
      <p className="min-w-0 flex-1 text-13 text-gray-900">
        <span className="font-medium text-gray-1000">Can't reach the Leash gateway</span> at{" "}
        <code className="text-12 text-gray-1000">{GATEWAY_URL}</code>.{" "}
        {loadError && health?.gateway !== false ? loadError : "Retrying every few seconds."}
      </p>
      <Button size="xs" variant="secondary" onClick={() => void reload()}>
        <RotateCcw aria-hidden />
        Retry
      </Button>
    </div>
  );
}
