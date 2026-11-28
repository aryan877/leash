"use client";

import { ArrowUpRightIcon, CheckIcon } from "@leash/icons";
import {
  Button,
  cn,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  Spinner,
  StatusDot,
  Switch,
} from "@leash/ui";
import { useEffect, useRef, useState } from "react";
import type { CapabilityRow, PolicyChange } from "@/lib/api";
import { useLeash } from "@/lib/store";

type SaveState = "idle" | "saving" | "saved";

/** Saves one capability's policy to Flagsmith (through the gateway) and reports how it went. */
function usePolicy(row: CapabilityRow) {
  const { api, patchCapability, notify } = useLeash();
  const [state, setState] = useState<SaveState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const save = async (change: PolicyChange, what: string) => {
    setState("saving");
    try {
      const updated = await api.setPolicy(row.id, change);
      patchCapability(updated);
      setState("saved");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState("idle"), 6000);
      notify({
        tone: "success",
        title: "Saved to Flagsmith",
        description: `${row.flag}: ${what}.`,
      });
      return true;
    } catch (err) {
      setState("idle");
      notify({
        tone: "error",
        title: "Flagsmith wasn't changed",
        description: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  };
  return { state, save };
}

export function SavedToFlagsmith({ state, href }: { state: SaveState; href?: string }) {
  if (state === "saving") {
    return (
      <span className="inline-flex items-center gap-1.5 text-12 text-gray-900">
        <Spinner className="size-3" /> Saving
      </span>
    );
  }
  if (state !== "saved") return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex animate-fade-in items-center gap-1 whitespace-nowrap text-12 text-green-900 hover:underline"
    >
      <CheckIcon className="size-3.5" aria-hidden />
      Saved to Flagsmith
      <ArrowUpRightIcon className="size-3" aria-hidden />
    </a>
  );
}

/** "While off" + "Max grant" + "Default" for one capability; read-only without the policy role. */
export function PolicyControls({
  row,
  editable,
  children,
}: {
  row: CapabilityRow;
  editable: boolean;
  children: (cells: {
    mode: React.ReactNode;
    maxGrant: React.ReactNode;
    byDefault: React.ReactNode;
    saved: React.ReactNode;
  }) => React.ReactNode;
}) {
  const { state, save } = usePolicy(row);
  const [minutes, setMinutes] = useState(String(row.maxGrantMinutes));
  const [confirmOn, setConfirmOn] = useState(false);
  useEffect(() => setMinutes(String(row.maxGrantMinutes)), [row.maxGrantMinutes]);

  const commitMinutes = () => {
    const n = Math.round(Number(minutes));
    if (!Number.isFinite(n) || n < 1 || n > 240) {
      setMinutes(String(row.maxGrantMinutes));
      return;
    }
    if (n !== row.maxGrantMinutes)
      void save({ maxGrantMinutes: n }, `grants last at most ${n} min`);
  };

  const mode = editable ? (
    <Select
      aria-label={`What happens while ${row.flag} is off`}
      value={row.mode}
      disabled={state === "saving"}
      onChange={(e) => {
        const next = e.target.value as "ask" | "deny";
        void save({ mode: next }, next === "deny" ? "refuse while off" : "ask a human while off");
      }}
      className="h-8 w-[150px] text-13"
    >
      <option value="ask">Ask a human</option>
      <option value="deny">Refuse</option>
    </Select>
  ) : (
    <span className="inline-flex items-center gap-2 text-13 text-gray-1000">
      <StatusDot tone={row.mode === "deny" ? "red" : "amber"} />
      {row.mode === "deny" ? "Refuse" : "Ask a human"}
    </span>
  );

  const maxGrant = editable ? (
    <span className="inline-flex items-center gap-1.5">
      <Input
        aria-label={`Longest grant for ${row.flag}, in minutes`}
        type="number"
        min={1}
        max={240}
        inputMode="numeric"
        value={minutes}
        disabled={state === "saving"}
        onChange={(e) => setMinutes(e.target.value)}
        onBlur={commitMinutes}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        className="tabular h-8 w-[64px] px-2 text-right text-13"
      />
      <span className="text-12 text-gray-800">min</span>
    </span>
  ) : (
    <span className="tabular text-gray-1000">{row.maxGrantMinutes} min</span>
  );

  const byDefault = (
    <span className="inline-flex items-center gap-2">
      <Switch
        size="sm"
        checked={row.enabledByDefault}
        disabled={!editable || state === "saving"}
        aria-label={`${row.flag} on for every agent`}
        onCheckedChange={(on) => {
          if (on) setConfirmOn(true);
          else void save({ enabledByDefault: false }, "off by default again");
        }}
      />
      <span className={cn("text-12", row.enabledByDefault ? "text-green-900" : "text-gray-900")}>
        {row.enabledByDefault ? "On for everyone" : "Off"}
      </span>
      <Dialog open={confirmOn} onOpenChange={setConfirmOn}>
        <DialogHeader onClose={() => setConfirmOn(false)}>
          <DialogTitle>Turn {row.label.toLowerCase()} on for every agent?</DialogTitle>
          <DialogDescription>
            <code className="text-13 text-gray-1000">{row.flag}</code> becomes on by default in
            Flagsmith, so every agent may {row.description.charAt(0).toLowerCase()}
            {row.description.slice(1, -1)} without asking. Grants, segments and the kill switch
            still apply.
          </DialogDescription>
        </DialogHeader>
        <DialogBody />
        <DialogFooter>
          <span />
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setConfirmOn(false)}>
              Keep it off
            </Button>
            <Button
              variant="primary"
              loading={state === "saving"}
              onClick={async () => {
                if (await save({ enabledByDefault: true }, "on for every agent"))
                  setConfirmOn(false);
              }}
            >
              Turn on for everyone
            </Button>
          </div>
        </DialogFooter>
      </Dialog>
    </span>
  );

  return (
    <>
      {children({
        mode,
        maxGrant,
        byDefault,
        saved: <SavedToFlagsmith state={state} href={row.flagsmithUrl} />,
      })}
    </>
  );
}
