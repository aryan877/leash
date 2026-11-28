"use client";

import { KILL_SWITCH_FLAG } from "@leash/core";
import { PowerIcon } from "@leash/icons";
import {
  Avatar,
  Button,
  cn,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  formatClock,
  Input,
  Kbd,
  RelativeTime,
  StatusDot,
} from "@leash/ui";
import { useState } from "react";
import { useActors } from "@/lib/actors";
import { flagsmithLinks } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { FlagKey } from "./capability";
import { useShell } from "./shell/shell-context";

/** The global kill switch (⌘. or the sidebar footer). Confirms before stopping every agent. */
export function KillDialog() {
  const { kill, setKill } = useLeash();
  const { can } = usePlatform();
  const { killOpen, setKillOpen } = useShell();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const on = kill?.on ?? false;
  const allowed = can("kill");

  const confirm = async () => {
    if (!allowed) return;
    setBusy(true);
    const ok = await setKill(!on, on ? undefined : reason.trim() || undefined);
    setBusy(false);
    if (ok) {
      setKillOpen(false);
      setReason("");
    }
  };

  return (
    <Dialog open={killOpen} onOpenChange={setKillOpen}>
      <DialogHeader onClose={() => setKillOpen(false)}>
        <DialogTitle>{on ? "Resume every agent?" : "Stop every agent?"}</DialogTitle>
        <DialogDescription>
          {on ? (
            <>
              Turns <code className="font-mono text-mono text-fg">{KILL_SWITCH_FLAG}</code> off.
              Risky actions go back to their normal rules: ask, deny, or an active grant.
            </>
          ) : (
            <>
              Turns <code className="font-mono text-mono text-fg">{KILL_SWITCH_FLAG}</code> on in
              Flagsmith. Every risky action from every agent is refused within a second, until you
              turn it off. Ordinary work keeps running.
            </>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {!allowed ? (
          <p className="text-13 text-waiting">
            Only owners, admins and approvers can use the kill switch.
          </p>
        ) : on ? (
          kill?.changedAt ? (
            <p className="text-13 text-fg-2">
              Stopped at {formatClock(kill.changedAt, false)} (
              <RelativeTime date={kill.changedAt} />){kill.reason ? <> · “{kill.reason}”</> : null}
            </p>
          ) : null
        ) : (
          <div>
            <label htmlFor="kill-reason" className="mb-1.5 block font-medium text-12 text-fg-2">
              Reason <span className="font-normal text-fg-3">(shown in the audit log)</span>
            </label>
            <Input
              id="kill-reason"
              value={reason}
              autoFocus
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void confirm();
              }}
              placeholder="An agent is touching prod"
            />
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <span className="flex items-center gap-1.5 text-12 text-fg-3 max-sm:hidden">
          <Kbd>Esc</Kbd> to cancel
        </span>
        <div className="flex flex-1 justify-end gap-2">
          <Button variant="secondary" onClick={() => setKillOpen(false)}>
            Cancel
          </Button>
          {on ? (
            <Button variant="primary" loading={busy} disabled={!allowed} onClick={confirm}>
              Resume agents
            </Button>
          ) : (
            <Button variant="danger" loading={busy} disabled={!allowed} onClick={confirm}>
              <PowerIcon size={14} />
              Stop all agents
            </Button>
          )}
        </div>
      </DialogFooter>
    </Dialog>
  );
}

/** A red line across the top of the app while the kill switch is on. */
export function KillBanner() {
  const { kill, events } = useLeash();
  const actors = useActors();
  const { setKillOpen } = useShell();
  const { can } = usePlatform();
  if (!kill?.on) return null;
  const last = events.find(
    (e) =>
      e.type === "kill" ||
      (e.type === "flagsmith" && e.change.feature === KILL_SWITCH_FLAG && !e.change.identity),
  );
  const viaFlagsmith = last?.type === "flagsmith" && last.change.enabled ? last.change : null;
  const by = actors.kill(true);
  return (
    <div
      role="alert"
      className="flex min-h-9 shrink-0 animate-fade-in items-center gap-3 bg-red-800 px-4 text-white"
    >
      <PowerIcon size={14} />
      <span className="font-semibold text-13">All agents stopped</span>
      <span className="min-w-0 flex-1 truncate text-12 text-white/85">
        Every risky action is refused.
        {kill.changedAt ? <> Since {formatClock(kill.changedAt, false)}</> : null}
        {viaFlagsmith ? (
          <> · in Flagsmith{viaFlagsmith.changedBy ? ` by ${viaFlagsmith.changedBy}` : ""}</>
        ) : by ? (
          <span className="inline-flex translate-y-[3px] items-center gap-1.5">
            {" "}
            · by <Avatar name={by.name} image={by.image} size="xs" className="bg-white/20" />
            {by.name}
          </span>
        ) : null}
        {kill.reason ? <> · “{kill.reason}”</> : null}
      </span>
      {can("kill") ? (
        <button
          type="button"
          onClick={() => setKillOpen(true)}
          className="focus-ring h-6 shrink-0 rounded-md bg-white/15 px-2 font-medium text-12 transition-colors hover:bg-white/25"
        >
          Resume
        </button>
      ) : null}
    </div>
  );
}

/** The kill switch above the rules: its state, and the same confirm dialog as ⌘. */
export function KillSwitchCard({ className }: { className?: string }) {
  const { kill, flagsmithUrl } = useLeash();
  const { can, whyNot } = usePlatform();
  const { setKillOpen } = useShell();
  const on = kill?.on ?? false;
  return (
    <section
      aria-label="Kill switch"
      className={cn(
        "flex flex-col gap-3 rounded-xl px-4 py-3.5 md:flex-row md:items-center md:gap-6",
        on
          ? "bg-red-100 shadow-[inset_0_0_0_1px_var(--ds-red-500)]"
          : "bg-panel shadow-[inset_0_0_0_1px_var(--ds-gray-400)]",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 gap-3">
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-lg",
            on
              ? "bg-red-200 text-blocked"
              : "bg-raised text-fg-2 shadow-[inset_0_0_0_1px_var(--ds-gray-400)]",
          )}
        >
          <PowerIcon size={16} />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="font-medium text-14 text-fg">Kill switch</span>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 text-12",
                on ? "font-medium text-blocked" : "text-fg-2",
              )}
            >
              <StatusDot tone={on ? "red" : "gray"} pulse={on} />
              {kill ? (on ? "On, every agent is stopped" : "Off") : "–"}
              {kill?.changedAt ? (
                <span className="font-normal text-fg-3">
                  · <RelativeTime date={kill.changedAt} />
                </span>
              ) : null}
            </span>
          </div>
          <p className="mt-0.5 text-13 text-fg-2">
            When on, every risky action from every agent is refused, whatever the rules below say.
            {on && kill?.reason ? <> “{kill.reason}”</> : null}
          </p>
          <div className="mt-1">
            <FlagKey
              flag={KILL_SWITCH_FLAG}
              href={flagsmithLinks(flagsmithUrl)?.feature(KILL_SWITCH_FLAG)}
            />
          </div>
        </div>
      </div>
      {/* Disabled buttons swallow hover, so the reason sits on a wrapper. */}
      <span title={whyNot("kill") ?? undefined} className="flex shrink-0">
        <Button
          variant={on ? "secondary" : "danger"}
          onClick={() => setKillOpen(true)}
          disabled={!can("kill") || !kill}
          className="max-md:flex-1"
        >
          <PowerIcon size={14} />
          {on ? "Resume agents" : "Stop all agents"}
        </Button>
      </span>
    </section>
  );
}
