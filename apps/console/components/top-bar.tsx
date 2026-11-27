"use client";

import { cn, StatusDot } from "@leash/ui";
import { Flag } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { GATEWAY_URL } from "@/lib/config";
import { useLeash } from "@/lib/store";
import { KillSwitchButton } from "./kill-switch";
import { Wordmark } from "./logo";

const nav = [
  { href: "/", label: "Live" },
  { href: "/approvals", label: "Approvals" },
  { href: "/agents", label: "Agents" },
  { href: "/capabilities", label: "Capabilities" },
  { href: "/audit", label: "Audit" },
] as const;

function HealthIndicator() {
  const { health } = useLeash();
  const gateway = health?.gateway ?? false;
  const flagsmith = gateway && (health?.flagsmith ?? false);
  const label = !health
    ? "Checking…"
    : !gateway
      ? "Gateway offline"
      : !flagsmith
        ? "Flagsmith unreachable"
        : "All systems normal";
  return (
    <div
      title={`Gateway ${gateway ? "reachable" : "unreachable"} at ${GATEWAY_URL} · Flagsmith ${flagsmith ? "reachable" : "unreachable"}`}
      className="flex h-8 items-center gap-3 rounded-md px-2.5 text-13 text-gray-900 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)] max-md:shadow-none max-md:px-1.5"
    >
      <span className="flex items-center gap-1.5">
        <StatusDot tone={!health ? "gray" : gateway ? "green" : "red"} />
        <span className="max-md:hidden">Gateway</span>
      </span>
      <span className="flex items-center gap-1.5">
        <StatusDot tone={!health ? "gray" : flagsmith ? "green" : gateway ? "amber" : "red"} />
        <span className="max-md:hidden">Flagsmith</span>
      </span>
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function TopBar() {
  const pathname = usePathname();
  const { pending } = useLeash();

  return (
    <header className="sticky top-0 z-30 border-b bg-background-200/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-[1280px] items-center gap-3 px-4 md:px-6">
        <Link href="/" className="focus-ring -mx-1 rounded-md px-1" aria-label="Leash home">
          <Wordmark />
        </Link>
        <svg
          viewBox="0 0 24 24"
          className="size-5 text-gray-500 max-sm:hidden"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          aria-hidden
        >
          <path d="M16.88 3.549L7.12 20.451" />
        </svg>
        <span
          className="flex items-center gap-1.5 text-14 text-gray-1000 max-sm:hidden"
          title="Flagsmith project Leash, environment Agents"
        >
          <Flag className="size-3.5 text-gray-900" aria-hidden />
          Agents
          <span className="text-gray-800">environment</span>
        </span>
        <div className="ml-auto flex items-center gap-2">
          <HealthIndicator />
          <KillSwitchButton />
        </div>
      </div>
      <nav
        aria-label="Main"
        className="mx-auto flex w-full max-w-[1280px] overflow-x-auto px-1.5 [scrollbar-width:none] sm:gap-1 md:px-4"
      >
        {nav.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group relative flex h-11 shrink-0 items-center px-0.5 text-14 outline-none sm:px-1",
                active ? "text-gray-1000" : "text-gray-900 hover:text-gray-1000",
              )}
            >
              <span className="flex items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors sm:px-2 group-hover:bg-gray-alpha-200 group-focus-visible:shadow-[var(--ds-focus-ring)]">
                {item.label}
                {item.href === "/approvals" && pending.length > 0 ? (
                  <span className="tabular inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-amber-700 px-1 font-semibold text-11 text-black">
                    {pending.length}
                  </span>
                ) : null}
              </span>
              {active ? (
                <span className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-gray-1000" />
              ) : null}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
