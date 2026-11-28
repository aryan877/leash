"use client";

import { type AgentDetail, type CapabilityId, capabilities } from "@leash/core";
import {
  BanIcon,
  CheckIcon,
  ExternalLinkIcon,
  FolderIcon,
  GitBranchIcon,
  HandIcon,
  KeyIcon,
  LaptopIcon,
  PlayIcon,
  StopIcon,
  TimerIcon,
  XIcon,
} from "@leash/icons";
import {
  Button,
  cn,
  formatCountdown,
  Menu,
  MenuLabel,
  menuItemClass,
  Skeleton,
  useNow,
} from "@leash/ui";
import { useState } from "react";
import { agentName, powerReasonText, shortCapability } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { AgentTile, toolLabel } from "../agent";
import { CapabilityIcon } from "../capability-icon";
import { useAgentDetail } from "./use-session-data";

type Power = AgentDetail["powers"][number];

const stateLook: Record<
  Power["state"],
  { icon: typeof CheckIcon; className: string; label: string }
> = {
  allowed: { icon: CheckIcon, className: "text-allowed", label: "Allow" },
  ask: { icon: HandIcon, className: "text-waiting", label: "Ask" },
  denied: { icon: BanIcon, className: "text-blocked", label: "Block" },
  granted: { icon: TimerIcon, className: "text-running", label: "Granted" },
  stopped: { icon: StopIcon, className: "text-blocked", label: "Stopped" },
};

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-line border-t px-4 py-4">
      <h3 className="font-medium text-11 text-fg-3 uppercase tracking-[0.06em]">{title}</h3>
      {hint ? <p className="mt-1 text-12 text-fg-3">{hint}</p> : null}
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

/** The team rule needs no footnote: the state already says it. */
const ruleDefault = new Set(["default off", "on by default"]);

function Fact({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-13 text-fg-2">
      <span className="text-fg-3">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

function GrantMenu({ agentId, capability }: { agentId: string; capability: CapabilityId }) {
  const { grantAccess, catalogue } = useLeash();
  const max =
    catalogue.find((c) => c.id === capability)?.maxGrantMinutes ??
    capabilities[capability].maxGrantMinutes;
  const options = [5, 15, 60].filter((m) => m <= max);
  if (!options.includes(max) && max < 60) options.push(max);
  options.sort((a, b) => a - b);
  return (
    <Menu
      align="end"
      className="min-w-[160px]"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className="focus-ring h-6 rounded-md px-1.5 font-medium text-12 text-fg-2 opacity-0 transition-opacity duration-150 hover:bg-hover hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100"
        >
          Grant
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>Turn on for this agent</MenuLabel>
          {options.map((m) => (
            <button
              key={m}
              type="button"
              role="menuitem"
              className={menuItemClass}
              onClick={() => {
                close();
                void grantAccess(agentId, capability, m);
              }}
            >
              <KeyIcon />
              For {m} minutes
            </button>
          ))}
        </>
      )}
    </Menu>
  );
}

function PowerRow({
  power,
  agentId,
  canGrant,
}: {
  power: Power;
  agentId: string;
  canGrant: boolean;
}) {
  const now = useNow();
  const { revoke } = useLeash();
  const look = stateLook[power.state];
  const Icon = look.icon;
  const raw = powerReasonText(power.reason, power.state);
  const reason = raw && !ruleDefault.has(raw) ? raw : null;
  const left = power.grant ? Date.parse(power.grant.expiresAt) - now : 0;
  return (
    <li className="group flex items-start gap-2.5 rounded-lg px-2 py-1.5 transition-colors duration-150 hover:bg-hover">
      <CapabilityIcon id={power.capability} size={14} className="mt-0.5 text-fg-3" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-13 text-fg" title={capabilities[power.capability].label}>
            {shortCapability[power.capability]}
          </span>
          <span className={cn("ml-auto flex shrink-0 items-center gap-1 text-12", look.className)}>
            <Icon size={12} />
            {look.label}
            {power.state === "granted" && power.grant ? (
              <span className="tabular font-mono" suppressHydrationWarning>
                {formatCountdown(left)}
              </span>
            ) : null}
          </span>
        </div>
        {reason ? <div className="truncate text-12 text-fg-3">{reason}</div> : null}
      </div>
      {canGrant && power.state === "granted" && power.grant ? (
        <button
          type="button"
          onClick={() => power.grant && void revoke(power.grant)}
          aria-label={`Revoke ${power.capability}`}
          title="Revoke"
          className="focus-ring flex size-6 items-center justify-center rounded-md text-fg-3 opacity-0 transition-opacity duration-150 hover:bg-hover hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
        >
          <XIcon size={12} />
        </button>
      ) : canGrant && (power.state === "ask" || power.state === "denied") ? (
        <GrantMenu agentId={agentId} capability={power.capability} />
      ) : null}
    </li>
  );
}

/** The right panel: who the agent is, what it may do right now and why, and the per-agent stop. */
export function Inspector({ agentId }: { agentId: string }) {
  const { data: detail, error } = useAgentDetail(agentId);
  const { stopAgent } = useLeash();
  const { can, whyNot } = usePlatform();
  const [busy, setBusy] = useState(false);
  const { name, host } = agentName(agentId);

  if (!detail) {
    return (
      <div className="flex flex-col gap-3 p-4">
        {error ? (
          <p className="text-13 text-fg-3">{error}</p>
        ) : (
          <>
            <Skeleton className="h-10 w-10 rounded-lg" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-6 w-full" />
            ))}
          </>
        )}
      </div>
    );
  }
  const a = detail.agent;
  const traits = Object.entries(detail.traits).filter(([, v]) => v !== "");
  const stopAllowed = can("kill");
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-3 px-4 py-4">
        <AgentTile agent={a} size={40} />
        <div className="min-w-0">
          <div className="truncate font-semibold text-15 text-fg">{toolLabel(a)}</div>
          <div className="truncate font-mono text-mono text-fg-3">
            {name}
            {host}
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-1.5 px-4 pb-4">
        {a.host ? <Fact icon={<LaptopIcon size={14} />}>{a.host}</Fact> : null}
        {a.repo ? (
          <Fact icon={<FolderIcon size={14} />}>
            {a.repo}
            {a.branch ? (
              <span className="text-fg-3">
                {" · "}
                <GitBranchIcon size={12} className="inline align-[-2px]" /> {a.branch}
              </span>
            ) : null}
          </Fact>
        ) : null}
        {detail.tokenName ? (
          <Fact icon={<KeyIcon size={14} />}>token “{detail.tokenName}”</Fact>
        ) : null}
        {detail.stopped ? (
          <p className="mt-1 flex items-center gap-1.5 text-12 text-blocked">
            <StopIcon size={12} /> Stopped: every risky action is refused.
          </p>
        ) : null}
      </div>
      <Section title="What it may do" hint="Flagsmith decides this for the agent's identity.">
        <ul className="-mx-2 flex flex-col">
          {detail.powers.map((p) => (
            <PowerRow
              key={p.capability}
              power={p}
              agentId={a.id}
              canGrant={can("grant") && !detail.stopped}
            />
          ))}
        </ul>
      </Section>
      <Section title="Flagsmith identity">
        <code className="block truncate font-mono text-mono text-fg">{a.id}</code>
        {traits.length ? (
          <div className="mt-2 flex flex-wrap gap-1">
            {traits.map(([k, v]) => (
              <span
                key={k}
                className="rounded-md bg-raised px-1.5 py-0.5 font-mono text-11 text-fg-2 shadow-[inset_0_0_0_1px_var(--ds-gray-400)]"
              >
                {k}=<span className="text-fg">{String(v)}</span>
              </span>
            ))}
          </div>
        ) : null}
        {detail.flagsmithIdentityUrl ? (
          <a
            href={detail.flagsmithIdentityUrl}
            target="_blank"
            rel="noreferrer"
            className="focus-ring mt-3 inline-flex items-center gap-1.5 rounded-md text-13 text-fg-2 transition-colors hover:text-fg"
          >
            Open identity in Flagsmith
            <ExternalLinkIcon size={14} />
          </a>
        ) : null}
      </Section>
      <div className="border-line border-t p-4">
        <span title={stopAllowed ? undefined : (whyNot("kill") ?? undefined)} className="block">
          <Button
            variant="secondary"
            className={cn("w-full", !detail.stopped && "text-blocked")}
            loading={busy}
            disabled={!stopAllowed}
            onClick={async () => {
              setBusy(true);
              await stopAgent(a.id, !detail.stopped);
              setBusy(false);
            }}
          >
            {detail.stopped ? <PlayIcon size={14} /> : <StopIcon size={14} />}
            {detail.stopped ? "Resume this agent" : "Stop this agent"}
          </Button>
        </span>
        <p className="mt-2 text-12 text-fg-3">
          {detail.stopped
            ? "Removes the identity override of leash_kill_switch for this agent."
            : "An identity override of leash_kill_switch: only this agent stops."}
        </p>
      </div>
    </div>
  );
}
