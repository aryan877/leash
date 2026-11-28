"use client";

import { authClient } from "@leash/auth/client";
import {
  CornerDownLeftIcon,
  InspectorIcon,
  KeyboardIcon,
  LogOutIcon,
  PlusIcon,
  PowerIcon,
  SearchIcon,
  SidebarLeftIcon,
  UsersIcon,
} from "@leash/icons";
import { Avatar, cn, Dialog, Kbd } from "@leash/ui";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { agentName } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { AgentGlyph, toolLabel } from "../agent";
import { useShell } from "./shell-context";
import { mainNav, settingsNav } from "./sidebar";
import { SessionDot } from "./status";

interface Item {
  id: string;
  group: "Sessions" | "Agents" | "Go to" | "Actions";
  label: string;
  hint?: string;
  icon: ReactNode;
  keywords?: string;
  shortcut?: string[];
  run: () => void;
}

const matches = (item: Item, terms: string[]) => {
  const hay = `${item.label} ${item.hint ?? ""} ${item.keywords ?? ""}`.toLowerCase();
  return terms.every((t) => hay.includes(t));
};

/** ⌘K: jump to a session, an agent or a page, or run an action. */
export function CommandPalette() {
  const { paletteOpen, setPaletteOpen, toggleInspector, toggleSidebar, setHelpOpen, setKillOpen } =
    useShell();
  const { sessions, kill } = useLeash();
  const { href, orgs, organization, can } = usePlatform();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (paletteOpen) {
      setQuery("");
      setActive(0);
    }
  }, [paletteOpen]);

  const items = useMemo<Item[]>(() => {
    const go = (path: string) => () => router.push(path);
    const list: Item[] = [];
    const seen = new Set<string>();
    for (const s of sessions ?? []) {
      const { name, host } = agentName(s.agent.id);
      list.push({
        id: `s:${s.key}`,
        group: "Sessions",
        label: `${name}${host}`,
        hint: [s.agent.repo?.split("/").at(-1), s.agent.branch, s.lastAction]
          .filter(Boolean)
          .join(" · "),
        icon: <AgentGlyph agent={s.agent} size={16} />,
        keywords: `${s.status} ${s.agent.repo ?? ""}`,
        run: go(href(`/s/${encodeURIComponent(s.key)}`)),
      });
      if (!seen.has(s.agent.id)) {
        seen.add(s.agent.id);
        list.push({
          id: `a:${s.agent.id}`,
          group: "Agents",
          label: s.agent.id,
          hint: `${toolLabel(s.agent)} · latest session`,
          icon: <SessionDot status={s.status} />,
          keywords: s.agent.tool,
          run: go(href(`/s/${encodeURIComponent(s.key)}`)),
        });
      }
    }
    const hints: Record<string, { hint: string; shortcut: string[] }> = {
      "": { hint: "Everything waiting on you", shortcut: ["G", "I"] },
      "/activity": { hint: "Everything Leash decided", shortcut: ["G", "A"] },
      "/rules": { hint: "Allow, ask or block each power", shortcut: ["G", "R"] },
      "/experiment": { hint: "Earned autonomy in Flagsmith", shortcut: ["G", "E"] },
    };
    for (const n of mainNav) {
      list.push({
        id: `p:${n.path || "inbox"}`,
        group: "Go to",
        label: n.label,
        hint: hints[n.path]?.hint,
        icon: <n.icon size={16} />,
        shortcut: hints[n.path]?.shortcut,
        run: go(href(n.path)),
      });
    }
    for (const n of settingsNav) {
      list.push({
        id: `p:${n.path}`,
        group: "Go to",
        label: n.label,
        hint: "Settings",
        icon: <n.icon size={16} />,
        keywords: "settings",
        run: go(href(n.path)),
      });
    }
    if (can("kill")) {
      list.push({
        id: "x:kill",
        group: "Actions",
        label: kill?.on ? "Resume every agent" : "Stop every agent",
        hint: "Kill switch",
        icon: <PowerIcon size={16} className={kill?.on ? undefined : "text-blocked"} />,
        keywords: "kill switch stop resume",
        shortcut: ["⌘", "."],
        run: () => setKillOpen(true),
      });
    }
    list.push(
      {
        id: "x:inspector",
        group: "Actions",
        label: "Toggle inspector",
        icon: <InspectorIcon size={16} />,
        shortcut: ["⌘", "I"],
        run: toggleInspector,
      },
      {
        id: "x:sidebar",
        group: "Actions",
        label: "Toggle sidebar",
        icon: <SidebarLeftIcon size={16} />,
        shortcut: ["⌘", "B"],
        run: toggleSidebar,
      },
      {
        id: "x:help",
        group: "Actions",
        label: "Keyboard shortcuts",
        icon: <KeyboardIcon size={16} />,
        shortcut: ["?"],
        run: () => setHelpOpen(true),
      },
      {
        id: "x:invite",
        group: "Actions",
        label: "Invite a teammate",
        icon: <UsersIcon size={16} />,
        run: go(href("/settings/members")),
      },
      {
        id: "x:org",
        group: "Actions",
        label: "Create organisation",
        icon: <PlusIcon size={16} />,
        run: go("/onboarding"),
      },
    );
    for (const o of orgs) {
      if (o.id === organization.id) continue;
      list.push({
        id: `o:${o.id}`,
        group: "Actions",
        label: `Switch to ${o.name}`,
        icon: <Avatar name={o.name} size="xs" className="rounded" />,
        keywords: "organisation org switch",
        run: async () => {
          await authClient.organization.setActive({ organizationId: o.id });
          router.push(`/${o.slug}`);
        },
      });
    }
    list.push({
      id: "x:signout",
      group: "Actions",
      label: "Sign out",
      icon: <LogOutIcon size={16} />,
      run: async () => {
        await authClient.signOut();
        router.push("/sign-in");
        router.refresh();
      },
    });
    return list;
  }, [
    sessions,
    kill,
    href,
    orgs,
    organization.id,
    can,
    router,
    toggleInspector,
    toggleSidebar,
    setHelpOpen,
    setKillOpen,
  ]);

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (terms.length ? items.filter((i) => matches(i, terms)) : items).slice(0, 40);
  const groups = ["Sessions", "Agents", "Go to", "Actions"] as const;
  const ordered = groups.flatMap((g) => shown.filter((i) => i.group === g));
  const current = Math.min(active, Math.max(0, ordered.length - 1));

  const run = (item: Item | undefined) => {
    if (!item) return;
    setPaletteOpen(false);
    item.run();
  };

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${current}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [current]);

  let index = -1;
  return (
    <Dialog
      open={paletteOpen}
      onOpenChange={setPaletteOpen}
      label="Command palette"
      className="mt-[12vh] mb-auto max-w-[620px]"
    >
      <div className="flex h-12 items-center gap-2.5 border-line border-b px-4">
        <SearchIcon size={16} className="text-fg-3" />
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, ordered.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(ordered[current]);
            }
          }}
          placeholder="Search sessions, agents, pages and actions"
          aria-label="Search"
          className="h-full min-w-0 flex-1 bg-transparent text-15 text-fg outline-none placeholder:text-fg-3"
        />
        <Kbd>Esc</Kbd>
      </div>
      <div ref={listRef} className="max-h-[min(60vh,440px)] overflow-y-auto p-1.5">
        {ordered.length === 0 ? (
          <p className="px-3 py-8 text-center text-13 text-fg-3">Nothing matches “{query}”.</p>
        ) : (
          groups.map((g) => {
            const inGroup = ordered.filter((i) => i.group === g);
            if (!inGroup.length) return null;
            return (
              <section key={g} className="mb-1">
                <h3 className="px-2.5 pt-2 pb-1 font-medium text-11 text-fg-3 uppercase tracking-[0.06em]">
                  {g}
                </h3>
                {inGroup.map((item) => {
                  index += 1;
                  const i = index;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-index={i}
                      onMouseMove={() => setActive(i)}
                      onClick={() => run(item)}
                      className={cn(
                        "flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-13",
                        i === current ? "bg-selected text-fg" : "text-fg-2",
                      )}
                    >
                      <span className="flex size-4 items-center justify-center text-fg-2">
                        {item.icon}
                      </span>
                      <span className="min-w-0 truncate">
                        <span
                          className={
                            g === "Sessions" || g === "Agents" ? "font-mono text-mono" : ""
                          }
                        >
                          {item.label}
                        </span>
                        {item.hint ? (
                          <span className="ml-2 text-12 text-fg-3">{item.hint}</span>
                        ) : null}
                      </span>
                      <span className="ml-auto flex shrink-0 items-center gap-1">
                        {item.shortcut?.map((k) => (
                          <Kbd key={k}>{k}</Kbd>
                        ))}
                        {i === current ? (
                          <CornerDownLeftIcon size={14} className="text-fg-3" />
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </section>
            );
          })
        )}
      </div>
    </Dialog>
  );
}
