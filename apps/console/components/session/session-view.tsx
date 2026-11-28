"use client";

import { InspectorIcon, PlayIcon, StopIcon, XIcon } from "@leash/icons";
import { NoSessionsIllustration } from "@leash/icons/illustrations";
import { Button, cn, Kbd, RelativeTime, Skeleton } from "@leash/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";
import { agentName, agentOfSession } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { AgentTile } from "../agent";
import { quickMinutes } from "../approval-card";
import { MainHeader } from "../shell/main-header";
import { usePageShortcuts, useShell } from "../shell/shell-context";
import { SessionDot } from "../shell/status";
import { Inspector } from "./inspector";
import { Timeline } from "./timeline";
import { useTimeline } from "./use-session-data";

const desktopQuery = "(min-width: 1024px)";
const subscribe = (cb: () => void) => {
  const mq = window.matchMedia(desktopQuery);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const useIsDesktop = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(desktopQuery).matches,
    () => true,
  );

/** `/[org]/s/[key]`: one agent session, its timeline and the inspector. */
export function SessionView({ sessionKey }: { sessionKey: string }) {
  const { sessions, approvals, answer, stopAgent } = useLeash();
  const { href, can } = usePlatform();
  const { inspectorOpen, toggleInspector } = useShell();
  const router = useRouter();
  const desktop = useIsDesktop();
  const [mobileInspector, setMobileInspector] = useState(false);
  const { items, error } = useTimeline(sessionKey);
  const session = sessions?.find((s) => s.key === sessionKey);
  const agentId = session?.agent.id ?? agentOfSession(sessionKey);
  const { name, host } = agentName(agentId);

  // The session's oldest pending request is what A / ⇧A / D act on.
  const pending = useMemo(
    () =>
      approvals
        .filter(
          (a) =>
            a.status === "pending" &&
            `${a.agent.id}#${a.agent.sessionId ?? "default"}` === sessionKey,
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [approvals, sessionKey],
  );
  const target = pending[0];
  const respond = (decision: "approve" | "deny", which?: 0 | 1) => {
    if (!target || !can("approve")) return;
    const minutes = which === undefined ? undefined : quickMinutes(target)[which];
    if (decision === "approve" && !minutes) return;
    void answer(target, { decision, minutes });
  };
  const stopped = session?.status === "stopped";
  usePageShortcuts({
    approve5: () => respond("approve", 0),
    approve15: () => respond("approve", 1),
    deny: () => respond("deny"),
    stop: () => {
      if (can("kill")) void stopAgent(agentId, !stopped);
    },
    back: () => router.push(href("")),
  });

  if (sessions && !session && error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <NoSessionsIllustration className="text-fg-3" />
        <p className="mt-4 font-medium text-15 text-fg">This session isn't here</p>
        <p className="mt-1 text-13 text-fg-3">
          It may belong to another organisation, or it was never recorded.
        </p>
        <Link
          href={href("")}
          className="focus-ring mt-4 rounded-md text-13 text-fg underline-offset-2 hover:underline"
        >
          Back to the inbox
        </Link>
      </div>
    );
  }

  const showInspector = desktop ? inspectorOpen : mobileInspector;
  const flipInspector = desktop ? toggleInspector : () => setMobileInspector((o) => !o);
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <MainHeader
          actions={
            <>
              {session ? (
                <span
                  title={can("kill") ? "Stop this agent (S)" : undefined}
                  className="inline-flex"
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!can("kill")}
                    onClick={() => void stopAgent(agentId, !stopped)}
                    className={cn(!stopped && "text-blocked hover:text-blocked")}
                  >
                    {stopped ? <PlayIcon size={14} /> : <StopIcon size={14} />}
                    <span className="max-sm:hidden">{stopped ? "Resume" : "Stop"}</span>
                    <Kbd className="max-md:hidden">S</Kbd>
                  </Button>
                </span>
              ) : null}
              <button
                type="button"
                onClick={flipInspector}
                aria-pressed={showInspector}
                aria-label="Toggle inspector (⌘I)"
                title="Inspector (⌘I)"
                className={cn(
                  "focus-ring flex size-8 items-center justify-center rounded-lg transition-colors duration-150 hover:bg-hover hover:text-fg",
                  showInspector ? "text-fg" : "text-fg-3",
                )}
              >
                <InspectorIcon size={16} />
              </button>
            </>
          }
        >
          {session ? (
            <AgentTile agent={session.agent} />
          ) : (
            <Skeleton className="size-5 rounded-md" />
          )}
          <span className="min-w-0 truncate font-mono text-mono">
            <span className="text-fg">{name}</span>
            <span className="text-fg-3">{host}</span>
          </span>
          {session?.agent.repo ? (
            <span className="hidden min-w-0 truncate text-13 text-fg-3 sm:inline">
              › {session.agent.repo.split("/").at(-1)}
              {session.agent.branch ? <> › {session.agent.branch}</> : null}
            </span>
          ) : null}
          {session ? (
            <span className="ml-1 hidden shrink-0 items-center gap-1.5 text-12 text-fg-3 lg:flex">
              <SessionDot status={session.status} />
              started <RelativeTime date={session.startedAt} />
            </span>
          ) : null}
        </MainHeader>
        <Timeline items={items} />
      </div>
      {showInspector ? (
        desktop ? (
          <aside
            aria-label="Inspector"
            className="m-2 ml-0 hidden w-[300px] shrink-0 animate-fade-in overflow-y-auto rounded-xl bg-panel shadow-[inset_0_0_0_1px_var(--ds-gray-400)] lg:block"
          >
            <Inspector agentId={agentId} />
          </aside>
        ) : (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button
              type="button"
              aria-label="Close inspector"
              className="absolute inset-0 animate-fade-in bg-black/70"
              onClick={flipInspector}
            />
            <aside
              aria-label="Inspector"
              className="absolute inset-y-0 right-0 w-[88%] max-w-[340px] animate-sheet-in overflow-y-auto border-line border-l bg-panel"
            >
              <button
                type="button"
                onClick={flipInspector}
                aria-label="Close inspector"
                className="focus-ring absolute top-3 right-3 flex size-8 items-center justify-center rounded-lg text-fg-3 hover:bg-hover"
              >
                <XIcon size={16} />
              </button>
              <Inspector agentId={agentId} />
            </aside>
          </div>
        )
      ) : null}
    </div>
  );
}
