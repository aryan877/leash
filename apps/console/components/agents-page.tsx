"use client";

import { type AgentSummary, capabilities, capabilityIds, type Grant } from "@leash/core";
import {
  Button,
  Card,
  cn,
  EmptyState,
  formatClock,
  formatCountdown,
  RelativeTime,
  Skeleton,
  StatusDot,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useNow,
} from "@leash/ui";
import { Bot, Clock, KeyRound, X } from "lucide-react";
import { useState } from "react";
import { agentName, grantState, toolLabels } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { AgentLabel, ToolIcon } from "./agent";
import { CapabilityChip, SeverityBadge } from "./capability";
import { GrantDialog, type GrantTarget } from "./grant-dialog";
import { Page, PageHeader, SectionTitle } from "./page";

const ACTIVE_MS = 15 * 60_000;

type CellState = AgentSummary["capabilities"][number]["state"];

const cellStyle: Record<
  Exclude<CellState, "granted">,
  { tone: "green" | "amber" | "red"; label: string }
> = {
  allowed: { tone: "green", label: "Allowed" },
  ask: { tone: "amber", label: "Ask" },
  denied: { tone: "red", label: "Denied" },
};

function RevokeButton({ grant, label = false }: { grant: Grant; label?: boolean }) {
  const { revoke } = useLeash();
  const { can, whyNot } = usePlatform();
  const allowed = can("grant");
  const [busy, setBusy] = useState(false);
  const onClick = async () => {
    setBusy(true);
    await revoke(grant);
    setBusy(false);
  };
  return label ? (
    <span title={allowed ? undefined : (whyNot("grant") ?? undefined)} className="inline-flex">
      <Button size="xs" variant="secondary" loading={busy} onClick={onClick} disabled={!allowed}>
        Revoke
      </Button>
    </span>
  ) : (
    <Button
      size="icon-xs"
      variant="ghost"
      loading={busy}
      onClick={onClick}
      disabled={!allowed}
      title={allowed ? `Revoke ${grant.capability} for ${grant.agentId}` : (whyNot("grant") ?? "")}
      aria-label={`Revoke ${grant.capability} for ${grant.agentId}`}
      className="text-blue-900 hover:bg-blue-300 hover:text-blue-1000"
    >
      {busy ? null : <X aria-hidden />}
    </Button>
  );
}

function MatrixCell({
  state,
  grant,
  expiresAt,
  onGrant,
}: {
  state: CellState;
  grant?: Grant;
  expiresAt?: string;
  /** Set when the viewer may grant: the cell becomes a button. */
  onGrant?: () => void;
}) {
  if (state === "granted") {
    return (
      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-blue-200 pr-0.5 pl-2 font-medium text-12 text-blue-900">
        <Clock className="size-3" aria-hidden />
        <span className="tabular">until {expiresAt ? formatClock(expiresAt, false) : "–"}</span>
        {grant ? <RevokeButton grant={grant} /> : <span className="w-1.5" />}
      </span>
    );
  }
  const s = cellStyle[state];
  if (onGrant && state !== "allowed") {
    return (
      <button
        type="button"
        onClick={onGrant}
        className="focus-ring group/cell -mx-1.5 inline-flex h-7 items-center gap-2 rounded-md px-1.5 text-13 text-gray-900 transition-colors hover:bg-gray-alpha-200 hover:text-gray-1000"
      >
        <StatusDot tone={s.tone} />
        {s.label}
        <span className="text-12 text-gray-800 opacity-0 transition-opacity group-hover/cell:opacity-100 group-focus-visible/cell:opacity-100">
          Grant…
        </span>
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 text-13 text-gray-900">
      <StatusDot tone={s.tone} />
      {s.label}
    </span>
  );
}

function ActiveGrants({ grants }: { grants: Grant[] }) {
  const now = useNow();
  const { agents } = useLeash();
  if (grants.length === 0) return null;
  return (
    <section className="mt-10">
      <SectionTitle
        aside={<span className="text-13 text-gray-900">Flagsmith identity overrides</span>}
      >
        Active grants <span className="tabular text-gray-900">{grants.length}</span>
      </SectionTitle>
      <Card className="overflow-hidden">
        <ul>
          {grants.map((g) => {
            const agent = agents.find((a) => a.agent.id === g.agentId)?.agent;
            const total = Date.parse(g.expiresAt) - Date.parse(g.createdAt);
            const left = Math.max(0, Date.parse(g.expiresAt) - now);
            return (
              <li
                key={g.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 border-gray-alpha-200 border-b px-4 py-3 last:border-0"
              >
                <CapabilityChip id={g.capability} />
                {agent ? (
                  <AgentLabel agent={agent} />
                ) : (
                  <span className="font-mono text-12">{g.agentId}</span>
                )}
                <div className="ml-auto flex items-center gap-4">
                  <div className="flex items-center gap-2 text-13 text-gray-900">
                    <div className="h-1 w-24 overflow-hidden rounded-full bg-gray-alpha-200 max-sm:hidden">
                      <div
                        className="h-full rounded-full bg-blue-700"
                        style={{ width: `${total > 0 ? (left / total) * 100 : 0}%` }}
                      />
                    </div>
                    <span className="tabular">
                      until {formatClock(g.expiresAt, false)} ·{" "}
                      <span className="text-gray-1000">{formatCountdown(left)}</span> left
                    </span>
                  </div>
                  <RevokeButton grant={g} label />
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}

export function AgentsPage() {
  const { agents, grants, ready, kill } = useLeash();
  const now = useNow();
  const active = grants
    .filter((g) => grantState(g, now) === "active")
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
  const grantFor = (agentId: string, cap: string) =>
    active.find((g) => g.agentId === agentId && g.capability === cap);
  const { can, whyNot } = usePlatform();
  const mayGrant = can("grant");
  const [granting, setGranting] = useState<GrantTarget | null>(null);

  return (
    <Page>
      <PageHeader
        title="Agents"
        description="Every agent Leash has seen, and what each one may do right now. Each agent is a Flagsmith identity; a grant is an identity override that Leash removes when it expires."
        actions={
          <span
            title={mayGrant ? undefined : (whyNot("grant") ?? undefined)}
            className="inline-flex"
          >
            <Button
              variant="secondary"
              disabled={!mayGrant || agents.length === 0}
              onClick={() => setGranting({})}
            >
              <KeyRound aria-hidden />
              Grant access
            </Button>
          </span>
        }
      />
      <GrantDialog target={granting} onClose={() => setGranting(null)} />

      <Card className="overflow-hidden">
        {!ready ? (
          <div className="flex flex-col gap-3 p-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : agents.length === 0 ? (
          <EmptyState
            icon={<Bot />}
            title="No agents yet"
            description="Agents appear here the first time their hook talks to the gateway."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Agent</TableHead>
                <TableHead>Tool</TableHead>
                <TableHead>Last seen</TableHead>
                <TableHead className="text-right">Allowed</TableHead>
                <TableHead className="text-right">Asked</TableHead>
                <TableHead className="text-right">Denied</TableHead>
                <TableHead className="text-right">Active grants</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {agents.map((a) => {
                const recent = now - Date.parse(a.lastSeenAt) < ACTIVE_MS;
                const n = active.filter((g) => g.agentId === a.agent.id).length;
                return (
                  <TableRow key={a.agent.id}>
                    <TableCell>
                      <AgentLabel agent={a.agent} meta />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-gray-900">
                      {toolLabels[a.agent.tool]}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span className="inline-flex items-center gap-2 text-gray-900">
                        <StatusDot tone={recent ? "green" : "gray"} />
                        <RelativeTime date={a.lastSeenAt} />
                      </span>
                    </TableCell>
                    <TableCell className="tabular text-right text-gray-1000">
                      {a.decisions.allowed}
                    </TableCell>
                    <TableCell
                      className={cn(
                        "tabular text-right",
                        a.decisions.asked ? "text-amber-900" : "text-gray-700",
                      )}
                    >
                      {a.decisions.asked}
                    </TableCell>
                    <TableCell
                      className={cn(
                        "tabular text-right",
                        a.decisions.denied ? "text-red-900" : "text-gray-700",
                      )}
                    >
                      {a.decisions.denied}
                    </TableCell>
                    <TableCell
                      className={cn("tabular text-right", n ? "text-blue-900" : "text-gray-700")}
                    >
                      {n}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      <ActiveGrants grants={active} />

      {agents.length > 0 ? (
        <section className="mt-10">
          <SectionTitle
            aside={
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-12 text-gray-900 max-md:hidden">
                <span className="inline-flex items-center gap-1.5">
                  <StatusDot tone="green" /> Allowed
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <StatusDot tone="amber" /> Asks a human
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <StatusDot tone="red" /> Denied
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <StatusDot tone="blue" /> Granted for a while
                </span>
              </span>
            }
          >
            Capability matrix
          </SectionTitle>
          {kill?.on ? (
            <p className="mb-3 text-13 text-red-900">
              The kill switch is on, so every capability is denied for every agent.
            </p>
          ) : null}
          <Card className="overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[240px]">Capability</TableHead>
                  {agents.map((a) => (
                    <TableHead key={a.agent.id} className="min-w-[150px]">
                      <span className="inline-flex items-center gap-2" title={a.agent.id}>
                        <ToolIcon tool={a.agent.tool} className="size-5" />
                        <span className="font-mono text-12 text-gray-1000">
                          {agentName(a.agent.id).name}
                          <span className="text-gray-800">{agentName(a.agent.id).host}</span>
                        </span>
                      </span>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {capabilityIds.map((cap) => (
                  <TableRow key={cap}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-13 text-gray-1000">
                          {capabilities[cap].label}
                        </span>
                        {capabilities[cap].severity === "critical" ? (
                          <SeverityBadge severity="critical" />
                        ) : null}
                      </div>
                      <span className="font-mono text-11 text-gray-800">cap_{cap}</span>
                    </TableCell>
                    {agents.map((a) => {
                      const s = a.capabilities.find((c) => c.capability === cap);
                      return (
                        <TableCell key={a.agent.id}>
                          {s ? (
                            <MatrixCell
                              state={s.state}
                              expiresAt={s.grantExpiresAt}
                              grant={grantFor(a.agent.id, cap)}
                              onGrant={
                                mayGrant && !kill?.on
                                  ? () => setGranting({ agentId: a.agent.id, capability: cap })
                                  : undefined
                              }
                            />
                          ) : (
                            <span className="text-gray-700">–</span>
                          )}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </section>
      ) : null}
    </Page>
  );
}
