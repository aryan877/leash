"use client";

import { type CapabilityId, capabilities, capabilityIds } from "@leash/core";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  SegmentedControl,
  Select,
} from "@leash/ui";
import { useEffect, useState } from "react";
import { useLeash } from "@/lib/store";

export interface GrantTarget {
  agentId?: string;
  capability?: CapabilityId;
}

/**
 * A person turns one capability on for one agent, for a while: an identity override in Flagsmith
 * that Leash removes when it expires. Agent tokens can't do this; grants need a person.
 */
export function GrantDialog({
  target,
  onClose,
}: {
  target: GrantTarget | null;
  onClose: () => void;
}) {
  const { agents, catalogue, grantAccess } = useLeash();
  const [agentId, setAgentId] = useState("");
  const [capability, setCapability] = useState<CapabilityId>("prod_db_read");
  const [minutes, setMinutes] = useState("15");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target) return;
    setAgentId(target.agentId ?? agents[0]?.agent.id ?? "");
    setCapability(target.capability ?? "prod_db_read");
  }, [target, agents]);

  const max =
    catalogue.find((c) => c.id === capability)?.maxGrantMinutes ??
    capabilities[capability].maxGrantMinutes;
  const options = [5, 15, 60].filter((m) => m <= max);
  if (!options.includes(max) && max < 60) options.push(max);
  options.sort((a, b) => a - b);
  const chosen = options.includes(Number(minutes)) ? minutes : String(options[0] ?? max);

  const submit = async () => {
    setBusy(true);
    const ok = await grantAccess(agentId, capability, Number(chosen));
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()} className="max-w-[480px]">
      <DialogHeader onClose={onClose}>
        <DialogTitle>Grant access</DialogTitle>
        <DialogDescription>
          Turns the capability on for one agent in Flagsmith (an identity override). Leash turns it
          off again when the time is up, and the grant carries your name.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <Field label="Agent" htmlFor="grant-agent">
          <Select id="grant-agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            {agents.map((a) => (
              <option key={a.agent.id} value={a.agent.id}>
                {a.agent.id}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Capability" htmlFor="grant-capability">
          <Select
            id="grant-capability"
            value={capability}
            onChange={(e) => setCapability(e.target.value as CapabilityId)}
          >
            {capabilityIds.map((id) => (
              <option key={id} value={id}>
                {capabilities[id].label} ({id})
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="font-medium text-13 text-gray-900">For</span>
          <SegmentedControl
            label="Grant length"
            value={chosen}
            onValueChange={setMinutes}
            options={options.map((m) => ({ value: String(m), label: `${m} min` }))}
          />
          <span className="text-12 text-gray-800">
            {capabilities[capability].label} can be granted for at most {max} min (set on the
            Capabilities page).
          </span>
        </div>
      </DialogBody>
      <DialogFooter>
        <span />
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!agentId} onClick={submit}>
            Grant for {chosen} min
          </Button>
        </div>
      </DialogFooter>
    </Dialog>
  );
}
