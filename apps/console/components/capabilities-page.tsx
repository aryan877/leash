"use client";

import { KILL_SWITCH_FLAG, type LeashEvent } from "@leash/core";
import { ArrowUpRightIcon, HeartPulseIcon, PowerIcon } from "@leash/icons";
import {
  Button,
  Card,
  cn,
  RelativeTime,
  Skeleton,
  StatusDot,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@leash/ui";
import { flagsmithLinks } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { WorksWith } from "./agent";
import { SeverityBadge } from "./capability";
import { Page, PageHeader } from "./page";
import { PolicyControls } from "./policy-editor";

function FlagsmithLink({ href, children }: { href?: string; children: React.ReactNode }) {
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="focus-ring inline-flex items-center gap-1 whitespace-nowrap rounded-sm text-13 text-gray-900 transition-colors hover:text-gray-1000"
    >
      {children}
      <ArrowUpRightIcon className="size-3.5" aria-hidden />
    </a>
  );
}

export function CapabilitiesPage() {
  const { catalogue, flagsmithUrl, agents, kill, ready, events } = useLeash();
  const { can, whyNot } = usePlatform();
  const editable = can("policy");
  const links = flagsmithLinks(flagsmithUrl);

  // Latest Feature Health report per flag (events are newest first).
  const health = new Map<string, Extract<LeashEvent, { type: "health" }>["health"]>();
  for (const e of events) {
    if (e.type === "health" && !health.has(e.health.feature))
      health.set(e.health.feature, e.health);
  }

  const usage = (cap: string) => {
    let granted = 0;
    let allowed = 0;
    for (const a of agents) {
      const s = a.capabilities.find((c) => c.capability === cap)?.state;
      if (s === "granted") granted++;
      if (s === "allowed") allowed++;
    }
    return { granted, allowed };
  };

  return (
    <Page>
      <PageHeader
        title="Policies"
        description="The risky powers Leash knows about. Each one is a Flagsmith feature that is off by default. Change a policy here and it's written to Flagsmith; segments and overrides live there too, and Leash enforces them on every call."
        actions={
          links ? (
            <Button asChild variant="secondary">
              <a href={links.features} target="_blank" rel="noreferrer">
                Open Flagsmith
                <ArrowUpRightIcon aria-hidden />
              </a>
            </Button>
          ) : null
        }
      />

      <WorksWith className="mb-4" />

      <Card
        className={cn(
          "mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4",
          kill?.on && "shadow-[0_0_0_1px_var(--ds-red-500)]",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span
            className={cn(
              "inline-flex size-9 shrink-0 items-center justify-center rounded-md",
              kill?.on ? "bg-red-200 text-red-900" : "bg-gray-alpha-200 text-gray-1000",
            )}
          >
            <PowerIcon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-14 text-gray-1000">Kill switch</span>
              <code className="text-12 text-gray-900">{KILL_SWITCH_FLAG}</code>
            </div>
            <p className="text-13 text-gray-900">
              When on, every risky action from every agent is refused, whatever the flags below say.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-2 text-13">
            <StatusDot tone={kill?.on ? "red" : "gray"} pulse={kill?.on} />
            <span className={kill?.on ? "font-medium text-red-900" : "text-gray-1000"}>
              {kill ? (kill.on ? "On" : "Off") : "–"}
            </span>
            {kill?.changedAt ? (
              <span className="text-gray-800">
                · changed <RelativeTime date={kill.changedAt} />
              </span>
            ) : null}
          </span>
          <FlagsmithLink href={links?.feature(KILL_SWITCH_FLAG)}>Flagsmith</FlagsmithLink>
        </div>
      </Card>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-16 text-gray-1000">Policies</h2>
        <span className="text-13 text-gray-900">
          {editable
            ? "Each change is written to Flagsmith right away."
            : `${whyNot("policy")} Agent tokens can't either: policies need a person.`}
        </span>
      </div>
      <Card className="overflow-hidden">
        {!ready ? (
          <div className="flex flex-col gap-3 p-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[300px]">Capability</TableHead>
                <TableHead>Severity</TableHead>
                <TableHead>While off</TableHead>
                <TableHead>Max grant</TableHead>
                <TableHead>Default</TableHead>
                <TableHead>Right now</TableHead>
                <TableHead>
                  <span className="sr-only">Links</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {catalogue.map((c) => {
                const u = usage(c.id);
                const h = health.get(c.flag);
                return (
                  <PolicyControls key={c.id} row={c} editable={editable}>
                    {(cells) => (
                      <TableRow>
                        <TableCell className="py-3">
                          <div className="flex flex-wrap items-baseline gap-x-2">
                            <span className="font-medium text-14 text-gray-1000">{c.label}</span>
                            <code className="text-12 text-gray-800">{c.flag}</code>
                          </div>
                          <p className="mt-0.5 text-13 text-gray-900">{c.description}</p>
                        </TableCell>
                        <TableCell>
                          <SeverityBadge severity={c.severity} />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{cells.mode}</TableCell>
                        <TableCell className="whitespace-nowrap">{cells.maxGrant}</TableCell>
                        <TableCell className="whitespace-nowrap">{cells.byDefault}</TableCell>
                        <TableCell className="whitespace-nowrap text-13">
                          {h?.status === "unhealthy" ? (
                            <span
                              className="mb-0.5 flex items-center gap-1.5 font-medium text-red-900"
                              title={h.reason}
                            >
                              <HeartPulseIcon className="size-3.5" aria-hidden />
                              Unhealthy in Flagsmith
                            </span>
                          ) : null}
                          {u.granted || u.allowed ? (
                            <span className="flex flex-col gap-0.5">
                              {u.granted ? (
                                <span className="text-blue-900">{u.granted} granted</span>
                              ) : null}
                              {u.allowed ? (
                                <span className="text-green-900">
                                  {u.allowed} allowed without asking
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="text-gray-700">Off for all agents</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <span className="flex flex-col items-end gap-1">
                            <FlagsmithLink href={c.flagsmithUrl ?? links?.feature(c.flag)}>
                              Flagsmith
                            </FlagsmithLink>
                            {cells.saved}
                          </span>
                        </TableCell>
                      </TableRow>
                    )}
                  </PolicyControls>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
    </Page>
  );
}
