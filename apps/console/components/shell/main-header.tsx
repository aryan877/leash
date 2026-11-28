"use client";

import { SidebarLeftIcon } from "@leash/icons";
import { cn } from "@leash/ui";
import type { ReactNode } from "react";
import { useShell } from "./shell-context";

/** The 48px bar at the top of the centre column. */
export function MainHeader({
  children,
  actions,
  className,
}: {
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const { sidebarOpen, toggleSidebar, setMobileNavOpen } = useShell();
  return (
    <header
      className={cn(
        "flex h-12 shrink-0 items-center gap-2 border-line border-b px-3 md:px-4",
        className,
      )}
    >
      <button
        type="button"
        aria-label="Menu"
        onClick={() => setMobileNavOpen(true)}
        className="focus-ring -ml-1 flex size-8 items-center justify-center rounded-lg text-fg-2 hover:bg-hover md:hidden"
      >
        <SidebarLeftIcon size={16} />
      </button>
      {!sidebarOpen ? (
        <button
          type="button"
          aria-label="Show sidebar (⌘B)"
          title="Show sidebar (⌘B)"
          onClick={toggleSidebar}
          className="focus-ring -ml-1 hidden size-8 items-center justify-center rounded-lg text-fg-3 hover:bg-hover hover:text-fg md:flex"
        >
          <SidebarLeftIcon size={16} />
        </button>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
    </header>
  );
}
