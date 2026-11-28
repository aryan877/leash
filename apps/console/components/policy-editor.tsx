"use client";

import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  SegmentedControl,
} from "@leash/ui";
import { useEffect, useRef, useState } from "react";
import type { CapabilityRow, PolicyChange } from "@/lib/api";
import { useLeash } from "@/lib/store";

export type Rule = "allow" | "ask" | "block";

/** Allow is the flag on. Ask and Block are the flag off, told apart by its remote-config mode. */
export const ruleOf = (row: CapabilityRow): Rule =>
  row.enabledByDefault ? "allow" : row.mode === "deny" ? "block" : "ask";

export const rules = [
  { value: "allow", label: "Allow", tone: "green", meaning: "agents just do it (flag on)" },
  {
    value: "ask",
    label: "Ask",
    tone: "amber",
    meaning: "a teammate approves it, for a limited time",
  },
  { value: "block", label: "Block", tone: "red", meaning: "always refused" },
] as const;

const changeFor: Record<Rule, PolicyChange> = {
  allow: { enabledByDefault: true },
  ask: { enabledByDefault: false, mode: "ask" },
  block: { enabledByDefault: false, mode: "deny" },
};

const savedText: Record<Rule, string> = {
  allow: "on, so every agent may do it",
  ask: "off, so agents ask a teammate first",
  block: "off, so agents are refused",
};

/**
 * Writes one capability's policy to Flagsmith (through the gateway). The row changes at once and
 * rolls back if Flagsmith refuses; only the latest change may settle the row.
 */
function usePolicy(row: CapabilityRow) {
  const { api, patchCapability, notify } = useLeash();
  const latest = useRef(0);
  return async (change: PolicyChange, what: string) => {
    const before = row;
    const n = ++latest.current;
    patchCapability({ ...row, ...change });
    try {
      const updated = await api.setPolicy(row.id, change);
      if (n === latest.current) patchCapability(updated);
      notify({
        tone: "success",
        title: "Saved to Flagsmith",
        description: `${row.flag} is ${what}.`,
      });
    } catch (err) {
      if (n === latest.current) patchCapability(before);
      notify({
        tone: "error",
        title: "Flagsmith wasn't changed",
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

/** Allow | Ask | Block for one capability, plus how long approvals last while it asks. */
export function RuleControl({
  row,
  disabledReason,
}: {
  row: CapabilityRow;
  /** Set when the member may not change policies; the control is then read-only. */
  disabledReason: string | null;
}) {
  const save = usePolicy(row);
  const rule = ruleOf(row);
  // Allowing a critical power lets every agent do it unasked: one confirmation first.
  const [confirming, setConfirming] = useState(false);
  const choose = (next: Rule) => {
    if (next === rule) return;
    if (next === "allow" && row.severity === "critical") setConfirming(true);
    else void save(changeFor[next], savedText[next]);
  };
  const [minutes, setMinutes] = useState(String(row.maxGrantMinutes));
  useEffect(() => setMinutes(String(row.maxGrantMinutes)), [row.maxGrantMinutes]);

  const commitMinutes = () => {
    const n = Math.round(Number(minutes));
    if (!Number.isFinite(n) || n < 1 || n > 240) {
      setMinutes(String(row.maxGrantMinutes));
      return;
    }
    if (n !== row.maxGrantMinutes)
      void save({ maxGrantMinutes: n }, `asking, with approvals up to ${n} min`);
  };

  return (
    <div className="flex flex-col gap-2 md:items-end">
      <SegmentedControl<Rule>
        label={`What agents may do: ${row.label.toLowerCase()}`}
        value={rule}
        onValueChange={choose}
        options={rules}
        disabled={disabledReason !== null}
        title={disabledReason ?? undefined}
        className="max-md:w-full max-md:*:flex-1"
      />
      {rule === "ask" ? (
        <div className="flex items-center gap-1.5 text-12 text-fg-3">
          approvals last up to
          {disabledReason === null ? (
            <Input
              aria-label={`Longest approval for ${row.flag}, in minutes`}
              type="number"
              min={1}
              max={240}
              inputMode="numeric"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              onBlur={commitMinutes}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              className="tabular h-6 w-12 rounded-md px-1.5 text-right text-12"
            />
          ) : (
            <span className="tabular text-fg-2">{row.maxGrantMinutes}</span>
          )}
          min
        </div>
      ) : null}
      <Dialog open={confirming} onOpenChange={setConfirming} className="max-w-[440px]">
        <DialogHeader onClose={() => setConfirming(false)}>
          <DialogTitle>Let every agent {row.label.toLowerCase()}?</DialogTitle>
          <DialogDescription>
            {row.description} No one will be asked first. You can still give single agents a time
            limit with a grant instead.
          </DialogDescription>
        </DialogHeader>
        <DialogBody />
        <DialogFooter>
          <Button variant="secondary" onClick={() => setConfirming(false)}>
            Keep it as it is
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setConfirming(false);
              void save(changeFor.allow, savedText.allow);
            }}
          >
            Allow for every agent
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}
