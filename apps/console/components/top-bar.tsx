"use client";

import { authClient } from "@leash/auth/client";
import { type Role, roleLabels } from "@leash/auth/permissions";
import { Avatar, cn, Menu, MenuLabel, MenuSeparator, menuItemClass, StatusDot } from "@leash/ui";
import { Check, ChevronsUpDown, Eye, KeyRound, LogOut, Plus, Settings, Users } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { KillSwitchButton } from "./kill-switch";
import { LeashMark } from "./logo";

const nav = [
  { path: "/live", label: "Live" },
  { path: "/approvals", label: "Approvals" },
  { path: "/agents", label: "Agents" },
  { path: "/capabilities", label: "Capabilities" },
  { path: "/autonomy", label: "Autonomy" },
  { path: "/audit", label: "Audit" },
  { path: "/members", label: "Members", divider: true },
  { path: "/tokens", label: "Agent tokens" },
  { path: "/settings", label: "Settings" },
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
      title={`Gateway ${gateway ? "reachable" : "unreachable"} · Flagsmith ${flagsmith ? "reachable" : "unreachable"}`}
      className="flex h-8 items-center gap-3 rounded-md px-2.5 text-13 text-gray-900 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)] max-lg:px-1.5 max-lg:shadow-none"
    >
      <span className="flex items-center gap-1.5">
        <StatusDot tone={!health ? "gray" : gateway ? "green" : "red"} />
        <span className="max-lg:hidden">Gateway</span>
      </span>
      <span className="flex items-center gap-1.5">
        <StatusDot tone={!health ? "gray" : flagsmith ? "green" : gateway ? "amber" : "red"} />
        <span className="max-lg:hidden">Flagsmith</span>
      </span>
      <span className="sr-only">{label}</span>
    </div>
  );
}

const roleName = (role: string) =>
  role
    .split(",")
    .map((r) => roleLabels[r.trim() as Role]?.label ?? r)
    .join(", ");

function OrgSwitcher() {
  const { organization, orgs, role } = usePlatform();
  const router = useRouter();
  const choose = async (id: string, slug: string) => {
    await authClient.organization.setActive({ organizationId: id });
    router.push(`/${slug}/live`);
  };
  return (
    <Menu
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className="focus-ring flex h-8 min-w-0 items-center gap-2 rounded-md px-1.5 text-14 text-gray-1000 transition-colors hover:bg-gray-alpha-200"
        >
          <Avatar
            name={organization.name}
            image={organization.logo}
            size="sm"
            className="rounded-md"
          />
          <span className="truncate font-medium max-sm:max-w-[110px]">{organization.name}</span>
          <span className="rounded-full px-1.5 text-11 text-gray-900 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-400)] max-md:hidden">
            {roleName(role)}
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-gray-800" aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>Organisations</MenuLabel>
          {orgs.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitem"
              className={menuItemClass}
              onClick={() => {
                close();
                if (o.id !== organization.id) void choose(o.id, o.slug);
              }}
            >
              <Avatar name={o.name} size="sm" className="rounded-md" />
              <span className="min-w-0 flex-1 truncate">{o.name}</span>
              <span className="text-12 text-gray-800">{roleName(o.role)}</span>
              {o.id === organization.id ? <Check className="!text-gray-1000" aria-hidden /> : null}
            </button>
          ))}
          <MenuSeparator />
          <Link href="/onboarding" role="menuitem" className={menuItemClass} onClick={close}>
            <Plus aria-hidden />
            Create organisation
          </Link>
        </>
      )}
    </Menu>
  );
}

function UserMenu() {
  const { user, href } = usePlatform();
  const router = useRouter();
  return (
    <Menu
      align="end"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label="Account"
          className="focus-ring rounded-full transition-opacity hover:opacity-85"
        >
          <Avatar name={user.name} image={user.image} size="lg" />
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="px-2 pt-1.5 pb-2">
            <div className="truncate font-medium text-14 text-gray-1000">{user.name}</div>
            <div className="truncate text-13 text-gray-900">{user.email}</div>
          </div>
          <MenuSeparator />
          {[
            { path: "/members", label: "Members", icon: Users },
            { path: "/tokens", label: "Agent tokens", icon: KeyRound },
            { path: "/settings", label: "Settings", icon: Settings },
          ].map(({ path, label, icon: Icon }) => (
            <Link
              key={path}
              href={href(path)}
              role="menuitem"
              className={menuItemClass}
              onClick={close}
            >
              <Icon aria-hidden />
              {label}
            </Link>
          ))}
          <MenuSeparator />
          <button
            type="button"
            role="menuitem"
            className={menuItemClass}
            onClick={async () => {
              close();
              await authClient.signOut();
              router.push("/sign-in");
              router.refresh();
            }}
          >
            <LogOut aria-hidden />
            Sign out
          </button>
        </>
      )}
    </Menu>
  );
}

export function TopBar() {
  const pathname = usePathname();
  const { pending } = useLeash();
  const { href, can } = usePlatform();
  const navRef = useRef<HTMLElement>(null);

  // On a phone the tabs scroll sideways; keep the current one in view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on navigation
  useEffect(() => {
    navRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [pathname]);

  return (
    <header className="sticky top-0 z-30 border-b bg-background-200/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-[1280px] items-center gap-2 px-4 md:px-6">
        <Link
          href={href("/live")}
          className="focus-ring -mx-1 flex items-center rounded-md px-1"
          aria-label="Leash home"
        >
          <LeashMark />
        </Link>
        <svg
          viewBox="0 0 24 24"
          className="size-5 shrink-0 text-gray-500"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          aria-hidden
        >
          <path d="M16.88 3.549L7.12 20.451" />
        </svg>
        <OrgSwitcher />
        {!can("approve") ? (
          <span
            className="hidden h-6 items-center gap-1 rounded-full bg-gray-alpha-200 px-2 text-12 text-gray-900 md:inline-flex"
            title="Members can see everything but can't approve, revoke or use the kill switch."
          >
            <Eye className="size-3.5" aria-hidden />
            Read-only
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <HealthIndicator />
          <KillSwitchButton />
          <UserMenu />
        </div>
      </div>
      <nav
        ref={navRef}
        aria-label="Main"
        className="mx-auto flex w-full max-w-[1280px] overflow-x-auto px-1.5 [scrollbar-width:none] sm:gap-1 md:px-4"
      >
        {nav.map((item) => {
          const target = href(item.path);
          const active = pathname === target || pathname.startsWith(`${target}/`);
          return (
            <span key={item.path} className="flex shrink-0 items-center">
              {"divider" in item ? (
                <span className="mx-1 h-4 w-px bg-gray-alpha-400 max-sm:hidden" aria-hidden />
              ) : null}
              <Link
                href={target}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group relative flex h-11 shrink-0 items-center px-0.5 text-14 outline-none sm:px-1",
                  active ? "text-gray-1000" : "text-gray-900 hover:text-gray-1000",
                )}
              >
                <span className="flex items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors group-hover:bg-gray-alpha-200 group-focus-visible:shadow-[var(--ds-focus-ring)] sm:px-2">
                  {item.label}
                  {item.path === "/approvals" && pending.length > 0 ? (
                    <span className="tabular inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-amber-700 px-1 font-semibold text-11 text-black">
                      {pending.length}
                    </span>
                  ) : null}
                </span>
                {active ? (
                  <span className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-gray-1000" />
                ) : null}
              </Link>
            </span>
          );
        })}
      </nav>
    </header>
  );
}
