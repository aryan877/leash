"use client";

import { KILL_SWITCH_FLAG } from "@leash/core";
import {
  Avatar,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  formatClock,
  Kbd,
  RelativeTime,
} from "@leash/ui";
import { Play, Power } from "lucide-react";
import { useState } from "react";
import { useActors } from "@/lib/actors";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";

/** The only red button on screen. When the switch is on it becomes "Resume agents". */
export function KillSwitchButton() {
  const { kill, setKill } = useLeash();
  const { can, whyNot } = usePlatform();
  const allowed = can("kill");
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const on = kill?.on ?? false;

  const confirm = async () => {
    setBusy(true);
    const ok = await setKill(!on, on ? undefined : reason.trim() || undefined);
    setBusy(false);
    if (ok) {
      setOpen(false);
      setReason("");
    }
  };

  return (
    <>
      <span title={allowed ? undefined : (whyNot("kill") ?? undefined)} className="inline-flex">
        {on ? (
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)} disabled={!allowed}>
            <Play aria-hidden />
            <span>
              Resume<span className="max-sm:hidden"> agents</span>
            </span>
          </Button>
        ) : (
          <Button
            variant="danger"
            size="sm"
            onClick={() => setOpen(true)}
            disabled={!kill || !allowed}
          >
            <Power aria-hidden />
            <span>
              Kill<span className="max-sm:hidden"> switch</span>
            </span>
          </Button>
        )}
      </span>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogHeader onClose={() => setOpen(false)}>
          <DialogTitle>{on ? "Resume every agent?" : "Stop every agent?"}</DialogTitle>
          <DialogDescription>
            {on ? (
              <>
                Turns <code className="text-13 text-gray-1000">{KILL_SWITCH_FLAG}</code> off. Risky
                actions go back to their normal rules: ask, deny, or an active grant.
              </>
            ) : (
              <>
                Turns <code className="text-13 text-gray-1000">{KILL_SWITCH_FLAG}</code> on in
                Flagsmith. Every risky action from every agent is refused within a second, until you
                turn it off. Ordinary work keeps running.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {on ? (
            kill?.changedAt ? (
              <p className="text-13 text-gray-900">
                Stopped at {formatClock(kill.changedAt, false)} (
                <RelativeTime date={kill.changedAt} />)
                {kill.reason ? <> · “{kill.reason}”</> : null}
              </p>
            ) : null
          ) : (
            <label className="block">
              <span className="mb-1.5 block font-medium text-13 text-gray-900">
                Reason <span className="font-normal text-gray-700">(shown in the audit log)</span>
              </span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void confirm();
                }}
                placeholder="An agent is touching prod"
                className="focus-ring h-9 w-full rounded-md bg-background-200 px-3 text-14 text-gray-1000 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)] placeholder:text-gray-700 hover:shadow-[0_0_0_1px_var(--ds-gray-alpha-500)]"
              />
            </label>
          )}
        </DialogBody>
        <DialogFooter>
          <span className="flex items-center gap-1.5 text-12 text-gray-800 max-sm:hidden">
            <Kbd>Esc</Kbd> to cancel
          </span>
          <div className="flex flex-1 justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            {on ? (
              <Button variant="primary" loading={busy} onClick={confirm}>
                Resume agents
              </Button>
            ) : (
              <Button variant="danger" loading={busy} onClick={confirm}>
                <Power aria-hidden />
                Stop all agents
              </Button>
            )}
          </div>
        </DialogFooter>
      </Dialog>
    </>
  );
}

export function KillBanner() {
  const { kill, events } = useLeash();
  const actors = useActors();
  if (!kill?.on) return null;
  const by = actors.kill(kill.changedAt ?? "", true);
  // Who flipped it, when the most recent flip came from the Flagsmith dashboard (webhook).
  const last = events.find(
    (e) =>
      e.type === "kill" ||
      (e.type === "flagsmith" && e.change.feature === KILL_SWITCH_FLAG && !e.change.identity),
  );
  const viaFlagsmith = last?.type === "flagsmith" && last.change.enabled ? last.change : null;
  return (
    <div role="alert" className="relative z-40 bg-red-800 text-white">
      <div className="mx-auto flex min-h-10 w-full max-w-[1280px] flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2 md:px-6">
        <span className="flex items-center gap-2 font-semibold text-14">
          <Power className="size-4" aria-hidden />
          All agents stopped
        </span>
        <span className="text-13 text-white/85">
          Every risky action is refused.
          {kill.changedAt ? <> Since {formatClock(kill.changedAt, false)}</> : null}
          {viaFlagsmith ? (
            <>
              {" "}
              · turned on in Flagsmith
              {viaFlagsmith.changedBy ? ` by ${viaFlagsmith.changedBy}` : ""}
            </>
          ) : null}
          {by && !viaFlagsmith ? (
            <span className="inline-flex items-center gap-1.5 align-middle">
              {" "}
              · by <Avatar name={by.name} image={by.image} size="xs" className="bg-white/20" />
              {by.name}
            </span>
          ) : null}
          {kill.reason ? <> · “{kill.reason}”</> : null}
        </span>
      </div>
    </div>
  );
}
