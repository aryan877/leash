"use client";

import { authClient } from "@leash/auth/client";
import { type Role, roleLabels } from "@leash/auth/permissions";
import type { SessionSummary } from "@leash/core";
import {
  ActivityIcon,
  ArrowLeftIcon,
  CheckIcon,
  ChevronUpDownIcon,
  FlagIcon,
  FlaskIcon,
  InboxIcon,
  KeyboardIcon,
  KeyIcon,
  LeashMark,
  LogOutIcon,
  PlusIcon,
  PowerIcon,
  SearchIcon,
  SettingsIcon,
  ShieldIcon,
  SidebarLeftIcon,
  SlidersIcon,
  UsersIcon,
} from "@leash/icons";
import { NoSessionsIllustration } from "@leash/icons/illustrations";
import {
  Avatar,
  cn,
  Kbd,
  Menu,
  MenuLabel,
  MenuSeparator,
  menuItemClass,
  Skeleton,
} from "@leash/ui";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { agentName, shortCapability } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { AgentTile } from "../agent";
import { useShell } from "./shell-context";
import { Countdown, SessionDot } from "./status";

const roleName = (role: string) =>
  role
    .split(",")
    .map((r) => roleLabels[r.trim() as Role]?.label ?? r)
    .join(", ");

function OrgSwitcher() {
  const { organization, orgs, role } = usePlatform();
  const router = useRouter();
  return (
    <Menu
      className="w-[240px]"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className="focus-ring flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-left transition-colors duration-150 hover:bg-hover"
        >
          <LeashMark size={18} className="text-fg" />
          <span className="min-w-0 flex-1 truncate font-medium text-13 text-fg">
            {organization.name}
          </span>
          <ChevronUpDownIcon size={14} className="text-fg-3" />
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>
            {roleName(role)} in {organization.name}
          </MenuLabel>
          {orgs.map((o) => (
            <button
              key={o.id}
              type="button"
              role="menuitem"
              className={menuItemClass}
              onClick={async () => {
                close();
                if (o.id === organization.id) return;
                await authClient.organization.setActive({ organizationId: o.id });
                router.push(`/${o.slug}`);
              }}
            >
              <Avatar name={o.name} size="sm" className="rounded-md" />
              <span className="min-w-0 flex-1 truncate">{o.name}</span>
              {o.id === organization.id ? <CheckIcon size={14} className="!text-fg" /> : null}
            </button>
          ))}
          <MenuSeparator />
          <Link href="/onboarding" role="menuitem" className={menuItemClass} onClick={close}>
            <PlusIcon />
            Create organisation
          </Link>
        </>
      )}
    </Menu>
  );
}

function NavRow({
  href,
  icon,
  label,
  active,
  count,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  active: boolean;
  count?: number;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "focus-ring flex h-8 items-center gap-2.5 rounded-lg px-2 text-13 transition-colors duration-150",
        active ? "bg-selected text-fg" : "text-fg-2 hover:bg-hover hover:text-fg",
      )}
    >
      <span className="flex size-4 items-center justify-center text-fg-2">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {count ? (
        <span className="tabular inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-waiting px-1 font-semibold text-11 text-black">
          {count}
        </span>
      ) : null}
    </Link>
  );
}

function SessionRow({ session, active }: { session: SessionSummary; active: boolean }) {
  const { href } = usePlatform();
  const { name, host } = agentName(session.agent.id);
  const first = session.pending[0];
  return (
    <Link
      href={href(`/s/${encodeURIComponent(session.key)}`)}
      aria-current={active ? "page" : undefined}
      className={cn(
        "focus-ring group flex gap-2.5 rounded-lg px-2 py-2 transition-colors duration-150",
        active ? "bg-selected" : "hover:bg-hover",
      )}
    >
      <span className="pt-0.5">
        <AgentTile agent={session.agent} size={28} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-mono text-mono">
            <span className="text-fg">{name}</span>
            <span className="text-fg-3">{host}</span>
          </span>
          {first ? <Countdown to={first.expiresAt} /> : <SessionDot status={session.status} />}
        </span>
        <span className="block truncate text-12 text-fg-3">
          {[session.agent.repo?.split("/").at(-1), session.agent.branch]
            .filter(Boolean)
            .join(" · ") ||
            session.agent.host ||
            " "}
        </span>
        {first ? (
          <span className="mt-0.5 flex items-center gap-1.5 text-12 text-waiting">
            <SessionDot status="waiting" />
            wants {shortCapability[first.capability] ?? first.capability}
            {session.pending.length > 1 ? (
              <span className="text-fg-3">+{session.pending.length - 1}</span>
            ) : null}
          </span>
        ) : session.lastAction ? (
          <span className="mt-0.5 block truncate font-mono text-12 text-fg-2">
            {session.lastAction}
          </span>
        ) : null}
      </span>
    </Link>
  );
}

const RECENT_SHOWN = 6;

function Group({
  title,
  tone,
  sessions,
  row,
  cap,
}: {
  title: string;
  tone?: string;
  sessions: SessionSummary[];
  row: (s: SessionSummary) => ReactNode;
  cap?: number;
}) {
  const [all, setAll] = useState(false);
  if (sessions.length === 0) return null;
  const shown = cap && !all ? sessions.slice(0, cap) : sessions;
  return (
    <section className="mt-4">
      <h3
        className={cn(
          "flex h-6 items-center gap-1.5 px-2 font-medium text-11 uppercase tracking-[0.06em]",
          tone ?? "text-fg-3",
        )}
      >
        <span className="flex-1">{title}</span>
        <span className="tabular">{sessions.length}</span>
      </h3>
      <div className="mt-0.5 flex flex-col gap-px">{shown.map(row)}</div>
      {shown.length < sessions.length ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="focus-ring mt-0.5 h-7 w-full rounded-lg px-2 text-left text-12 text-fg-3 hover:bg-hover hover:text-fg-2"
        >
          Show {sessions.length - shown.length} more
        </button>
      ) : null}
    </section>
  );
}

function Sessions() {
  const { sessions } = useLeash();
  const { href } = usePlatform();
  const { setSessionOrder } = useShell();
  const pathname = usePathname();
  const activeKey = decodeURIComponent(pathname.split("/s/")[1] ?? "");

  const groups = useMemo(() => {
    const list = sessions ?? [];
    const waiting = list
      .filter((s) => s.status === "waiting")
      .sort((a, b) => (a.pending[0]?.expiresAt ?? "").localeCompare(b.pending[0]?.expiresAt ?? ""));
    const running = list
      .filter((s) => s.status === "running" || s.status === "stopped")
      .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
    const quiet = list
      .filter((s) => s.status === "quiet")
      .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
    return { waiting, running, quiet };
  }, [sessions]);

  useEffect(() => {
    setSessionOrder([...groups.waiting, ...groups.running, ...groups.quiet].map((s) => s.key));
  }, [groups, setSessionOrder]);

  if (sessions === null) {
    return (
      <div className="mt-4 flex flex-col gap-2 px-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    );
  }
  if (sessions.length === 0) {
    return (
      <div className="mt-8 flex flex-col items-center px-4 text-center">
        <NoSessionsIllustration className="text-fg-3" />
        <p className="mt-3 text-13 text-fg">No agent sessions yet</p>
        <p className="mt-1 text-12 text-fg-3">
          Install the hook and sessions show up here as agents work.
        </p>
        <Link
          href={href("/settings/tokens")}
          className="focus-ring mt-3 rounded-md text-12 text-fg underline-offset-2 hover:underline"
        >
          Install on an agent
        </Link>
      </div>
    );
  }
  const row = (s: SessionSummary) => (
    <SessionRow key={s.key} session={s} active={s.key === activeKey} />
  );
  return (
    <>
      <Group title="Waiting on you" tone="text-waiting" sessions={groups.waiting} row={row} />
      <Group title="Working now" sessions={groups.running} row={row} />
      <Group title="Earlier" sessions={groups.quiet} row={row} cap={RECENT_SHOWN} />
    </>
  );
}

/** The pages every member uses; the Inbox is `""`. */
export const mainNav = [
  { path: "", label: "Inbox", icon: InboxIcon },
  { path: "/activity", label: "Activity", icon: ActivityIcon },
  { path: "/rules", label: "Rules", icon: ShieldIcon },
  { path: "/experiment", label: "Experiment", icon: FlaskIcon },
] as const;

export const settingsNav = [
  { path: "/settings/general", label: "General", icon: SlidersIcon },
  { path: "/settings/members", label: "Members", icon: UsersIcon },
  { path: "/settings/tokens", label: "Install & tokens", icon: KeyIcon },
  { path: "/settings/flagsmith", label: "Flagsmith", icon: FlagIcon },
] as const;

function SettingsNav() {
  const { href } = usePlatform();
  const pathname = usePathname();
  return (
    <nav aria-label="Settings" className="mt-3 flex flex-col gap-px">
      <Link
        href={href("")}
        className="focus-ring mb-2 flex h-8 items-center gap-2 rounded-lg px-2 text-13 text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg"
      >
        <ArrowLeftIcon size={14} />
        Back
      </Link>
      <h3 className="flex h-6 items-center px-2 font-medium text-11 text-fg-3 uppercase tracking-[0.06em]">
        Settings
      </h3>
      {settingsNav.map(({ path, label, icon: Icon }) => (
        <NavRow
          key={path}
          href={href(path)}
          icon={<Icon size={16} />}
          label={label}
          active={pathname === href(path)}
        />
      ))}
    </nav>
  );
}

function UserMenu() {
  const { user, href } = usePlatform();
  const router = useRouter();
  return (
    <Menu
      className="bottom-full top-auto mb-1.5 mt-0"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label="Account"
          className="focus-ring flex size-8 items-center justify-center rounded-lg transition-colors duration-150 hover:bg-hover"
        >
          <Avatar name={user.name} image={user.image} size="md" />
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="px-2 pt-1.5 pb-2">
            <div className="truncate font-medium text-13 text-fg">{user.name}</div>
            <div className="truncate text-12 text-fg-3">{user.email}</div>
          </div>
          <MenuSeparator />
          <Link
            href={href("/settings/general")}
            role="menuitem"
            className={menuItemClass}
            onClick={close}
          >
            <SettingsIcon />
            Settings
          </Link>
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
            <LogOutIcon />
            Sign out
          </button>
        </>
      )}
    </Menu>
  );
}

function FooterButton({
  href,
  label,
  children,
  onClick,
}: {
  href?: string;
  label: string;
  children: ReactNode;
  onClick?: () => void;
}) {
  const cls =
    "focus-ring flex size-8 items-center justify-center rounded-lg text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg";
  return href ? (
    <Link href={href} aria-label={label} title={label} className={cls}>
      {children}
    </Link>
  ) : (
    <button type="button" aria-label={label} title={label} className={cls} onClick={onClick}>
      {children}
    </button>
  );
}

function KillButton() {
  const { kill } = useLeash();
  const { can, whyNot } = usePlatform();
  const { setKillOpen } = useShell();
  const on = kill?.on ?? false;
  const allowed = can("kill");
  return (
    <button
      type="button"
      onClick={() => setKillOpen(true)}
      disabled={!allowed || !kill}
      title={
        allowed
          ? on
            ? "Resume every agent (⌘.)"
            : "Stop every agent (⌘.)"
          : (whyNot("kill") ?? "")
      }
      className={cn(
        "focus-ring ml-auto flex h-8 items-center gap-1.5 rounded-lg px-2.5 font-medium text-12 transition-colors duration-150 disabled:opacity-50",
        on
          ? "bg-raised text-fg shadow-[inset_0_0_0_1px_var(--ds-gray-500)] hover:bg-hover"
          : "bg-red-800 text-white hover:bg-red-600",
      )}
    >
      <PowerIcon size={14} />
      {on ? "Resume" : "Kill"}
    </button>
  );
}

/** The left rail: org, search, inbox, live sessions (or the settings nav), and the footer. */
export function Sidebar() {
  const pathname = usePathname();
  const { href } = usePlatform();
  const { pending } = useLeash();
  const { toggleSidebar, setPaletteOpen, setHelpOpen } = useShell();
  const inSettings = pathname.startsWith(href("/settings"));

  return (
    <div className="flex h-full w-full flex-col bg-panel">
      <div className="flex h-12 shrink-0 items-center gap-1 px-2">
        <OrgSwitcher />
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label="Hide sidebar (⌘B)"
          title="Hide sidebar (⌘B)"
          className="focus-ring hidden size-8 items-center justify-center rounded-lg text-fg-3 transition-colors duration-150 hover:bg-hover hover:text-fg md:flex"
        >
          <SidebarLeftIcon size={16} />
        </button>
      </div>
      <div className="px-2">
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="focus-ring flex h-8 w-full items-center gap-2 rounded-lg bg-raised px-2 text-13 text-fg-3 shadow-[inset_0_0_0_1px_var(--ds-gray-400)] transition-colors duration-150 hover:text-fg-2"
        >
          <SearchIcon size={14} />
          <span className="flex-1 text-left">Search</span>
          <Kbd>⌘K</Kbd>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-3 pb-4 [scrollbar-width:thin]">
        {inSettings ? (
          <SettingsNav />
        ) : (
          <>
            <nav aria-label="Main" className="flex flex-col gap-px">
              {mainNav.map(({ path, label, icon: Icon }) => (
                <NavRow
                  key={path}
                  href={href(path)}
                  icon={<Icon size={16} />}
                  label={label}
                  active={pathname === href(path)}
                  count={path === "" ? pending.length : undefined}
                />
              ))}
            </nav>
            <Sessions />
          </>
        )}
      </div>
      <div className="flex h-12 shrink-0 items-center gap-0.5 border-line border-t px-2">
        <UserMenu />
        <FooterButton href={href("/settings/general")} label="Settings">
          <SettingsIcon size={16} />
        </FooterButton>
        <FooterButton label="Keyboard shortcuts (?)" onClick={() => setHelpOpen(true)}>
          <KeyboardIcon size={16} />
        </FooterButton>
        <KillButton />
      </div>
    </div>
  );
}
