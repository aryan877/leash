"use client";

import { cn } from "@leash/ui";
import type { ReactNode } from "react";
import { KillBanner, KillDialog } from "../kill-switch";
import { CommandPalette } from "./command-palette";
import { HelpSheet } from "./help-sheet";
import { ShellProvider, useShell } from "./shell-context";
import { Sidebar } from "./sidebar";

function Frame({ children }: { children: ReactNode }) {
  const { sidebarOpen, mobileNavOpen, setMobileNavOpen } = useShell();
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas">
      <KillBanner />
      <div className="flex min-h-0 flex-1">
        <aside
          aria-label="Sessions"
          className={cn(
            "hidden shrink-0 border-line border-r transition-[width] duration-180 ease-out md:block",
            sidebarOpen ? "w-[264px]" : "w-0 overflow-hidden border-r-0",
          )}
        >
          <div className="h-full w-[264px]">
            <Sidebar />
          </div>
        </aside>
        {/* Phone: the sidebar is a sheet. */}
        {mobileNavOpen ? (
          <div className="fixed inset-0 z-40 md:hidden">
            <button
              type="button"
              aria-label="Close menu"
              className="absolute inset-0 animate-fade-in bg-black/70"
              onClick={() => setMobileNavOpen(false)}
            />
            <div className="absolute inset-y-0 left-0 w-[86%] max-w-[320px] animate-sheet-left border-line border-r shadow-modal">
              <Sidebar />
            </div>
          </div>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>
      <CommandPalette />
      <HelpSheet />
      <KillDialog />
    </div>
  );
}

/** The desktop-app shell (docs/REDESIGN.md): sidebar, the page, and overlays. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ShellProvider>
      <Frame>{children}</Frame>
    </ShellProvider>
  );
}
