"use client";

import type { Grant, LeashEvent } from "@leash/core";
import { ArrowUpRightIcon, HeartPulseIcon, LockIcon, TimerIcon } from "@leash/icons";
import { Badge, Button, formatClock, Skeleton, useNow } from "@leash/ui";
import { useState } from "react";
import type { CapabilityRow } from "@/lib/api";
import { flagsmithLinks, grantState, timeLeft } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { FlagKey, SeverityBadge } from "./capability";
import { CapabilityIcon } from "./capability-icon";
import { KillSwitchCard } from "./kill-switch";
import { Page, PageHeader } from "./page";
import { RuleControl, rules } from "./policy-editor";

type HealthReport = Extract<LeashEvent, { type: "health" }>["health"];

/** Agents that may do this right now despite the rule: active grants (identity overrides). */
function Exceptions({ grants }: { grants: Grant[] }) {
  const now = useNow();
  const { revoke } = useLeash();
  const { can } = usePlatform();
  const [revoking, setRevoking] = useState<string | null>(null);
  const active = grants
    .filter((g) => grantState(g, now) === "active")
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
  if (active.length === 0) return null;
  return (
    <div className="md:pl-11">
      <div className="mb-1.5 font-medium text-11 text-fg-3 uppercase tracking-[0.06em]">
        Exceptions
      </div>
      <ul className="flex flex-col gap-1">
        {active.map((g) => (
          <li
            key={g.id}
            className="flex min-h-8 items-center gap-2 rounded-lg bg-blue-100 py-1 pr-1 pl-2.5 text-13"
          >
            <TimerIcon size={14} className="shrink-0 text-running" />
            <span className="min-w-0 truncate font-mono text-fg">{g.agentId}</span>
            <span className="shrink-0 text-fg-2">· granted</span>
            <span
              className="tabular shrink-0 text-running"
              title={`Until ${formatClock(g.expiresAt, false)}`}
              suppressHydrationWarning
            >
              {timeLeft(Date.parse(g.expiresAt) - now)}
            </span>
            {can("grant") ? (
              <Button
                size="xs"
                variant="ghost"
                className="ml-auto"
                loading={revoking === g.id}
                onClick={async () => {
                  setRevoking(g.id);
                  await revoke(g);
                  setRevoking(null);
                }}
              >
                Revoke
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RuleRow({
  row,
  health,
  grants,
  disabledReason,
  href,
}: {
  row: CapabilityRow;
  health?: HealthReport;
  grants: Grant[];
  disabledReason: string | null;
  href?: string;
}) {
  return (
    <li className="grid gap-x-6 gap-y-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-raised text-fg-2 shadow-[inset_0_0_0_1px_var(--ds-gray-400)]">
          <CapabilityIcon id={row.id} />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-14 text-fg">{row.label}</span>
            <SeverityBadge severity={row.severity} />
            {health?.status === "unhealthy" ? (
              <Badge tone="red" size="sm" title={health.reason}>
                <HeartPulseIcon />
                Unhealthy in Flagsmith
              </Badge>
            ) : null}
          </div>
          <p className="mt-0.5 text-13 text-fg-2">{row.description}</p>
          <div className="mt-1">
            <FlagKey flag={row.flag} href={href} />
          </div>
        </div>
      </div>
      <RuleControl row={row} disabledReason={disabledReason} />
      {grants.length ? <Exceptions grants={grants} /> : null}
    </li>
  );
}

export function CapabilitiesPage() {
  const { catalogue, flagsmithUrl, grants, ready, events } = useLeash();
  const { can, whyNot } = usePlatform();
  const disabledReason = can("policy") ? null : (whyNot("policy") ?? "");
  const links = flagsmithLinks(flagsmithUrl);

  // Latest Feature Health report per flag (events are newest first).
  const health = new Map<string, HealthReport>();
  for (const e of events) {
    if (e.type === "health" && !health.has(e.health.feature))
      health.set(e.health.feature, e.health);
  }

  return (
    <Page crumb="Rules" className="max-w-[960px]">
      <PageHeader
        title="Rules"
        description="What agents may do on their own. Each rule is a Flagsmith flag: change it here or in Flagsmith and every agent follows it on its next action."
        actions={
          links ? (
            <Button asChild variant="secondary">
              <a href={links.features} target="_blank" rel="noreferrer">
                Open in Flagsmith
                <ArrowUpRightIcon aria-hidden />
              </a>
            </Button>
          ) : null
        }
      />

      <KillSwitchCard className="mb-6" />

      {disabledReason !== null ? (
        <p className="mb-3 flex items-center gap-2 text-13 text-fg-3">
          <LockIcon size={14} className="shrink-0" />
          {disabledReason} You can see every rule but not change it.
        </p>
      ) : null}

      <ul aria-label="What each rule means" className="mb-3 flex flex-wrap gap-x-5 gap-y-2">
        {rules.map((r) => (
          <li key={r.value} className="flex items-center gap-1.5 text-12 text-fg-3">
            <Badge tone={r.tone} size="sm" className="rounded-[5px]">
              {r.label}
            </Badge>
            {r.meaning}
          </li>
        ))}
      </ul>

      <ul className="divide-y divide-line overflow-hidden rounded-xl bg-panel shadow-[inset_0_0_0_1px_var(--ds-gray-400)]">
        {!ready
          ? [0, 1, 2, 3, 4].map((i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-4">
                <Skeleton className="size-8 rounded-lg" />
                <Skeleton className="h-9 flex-1" />
                <Skeleton className="h-8 w-[168px] max-md:hidden" />
              </li>
            ))
          : catalogue.map((row) => (
              <RuleRow
                key={row.id}
                row={row}
                health={health.get(row.flag)}
                grants={grants.filter((g) => g.capability === row.id && !g.revokedAt)}
                disabledReason={disabledReason}
                href={row.flagsmithUrl ?? links?.feature(row.flag)}
              />
            ))}
      </ul>
    </Page>
  );
}
