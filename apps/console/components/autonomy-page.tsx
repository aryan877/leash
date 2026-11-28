"use client";

import { type AutonomyExperiment, capabilities, flagFor } from "@leash/core";
import {
  ArrowUpRightIcon,
  CheckIcon,
  FlaskIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  SparkleIcon,
} from "@leash/icons";
import {
  Button,
  Card,
  cn,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Kbd,
  Skeleton,
  StatusDot,
} from "@leash/ui";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { flagsmithLinks } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { Page } from "./page";

const TRUSTED_SEGMENT = "trusted-agents";
/** Flagsmith shows "collecting data" until each variant has 50 exposed identities. */
const MIN_SESSIONS = 50;
/** The gateway only rolls Auto out at this chance to win, with the guardrail holding. */
const WIN_AT = 0.95;

type Arm = AutonomyExperiment["arms"][number];
type Arms = { ask?: Arm; auto?: Arm };

function useExperiment() {
  const { events, api } = useLeash();
  const [load, setLoad] = useState<
    | { state: "loading" }
    | { state: "ready"; experiment: AutonomyExperiment | null }
    | { state: "error"; message: string }
  >({ state: "loading" });

  const refresh = useCallback(async () => {
    try {
      setLoad({ state: "ready", experiment: await api.autonomy() });
    } catch (err) {
      // Keep the last good result through a blip; only a first failure is an error.
      setLoad((prev) =>
        prev.state === "ready"
          ? prev
          : { state: "error", message: err instanceof Error ? err.message : String(err) },
      );
    }
  }, [api]);

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [refresh]);

  // A decision taken in an experiment arm changes the counts: refresh right away.
  const head = events[0];
  const armDecision = head?.type === "decision" && head.decision.experiment ? head.id : null;
  useEffect(() => {
    if (armDecision) void refresh();
  }, [armDecision, refresh]);

  return { load, refresh };
}

const signed = (v: number) => {
  const r = Math.round(v * 100);
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r)}%`;
};
const chance = (v: number) =>
  v >= 0.995 ? ">99%" : v <= 0.005 ? "<1%" : `${Math.round(v * 100)}%`;

const metrics = [
  {
    key: "humanInterruptions",
    role: "primary",
    label: "Human interruptions",
    unit: "per session",
    lowerIsBetter: true,
    format: (v: number) => v.toFixed(2),
  },
  {
    key: "criticalAttempts",
    role: "guardrail",
    label: "Critical attempts",
    unit: "per session · must not go up",
    lowerIsBetter: true,
    format: (v: number) => v.toFixed(2),
  },
  {
    key: "tasksCompleted",
    role: "secondary",
    label: "Tasks completed",
    unit: "share of sessions",
    lowerIsBetter: false,
    format: (v: number) => `${Math.round(v * 100)}%`,
  },
] as const;
type Metric = (typeof metrics)[number];

const rate = (arm: Arm | undefined, m: Metric) =>
  arm && arm.sessions > 0 ? arm[m.key] / arm.sessions : null;
const changeOf = (arms: Arms, m: Metric) => {
  const a = rate(arms.ask, m);
  const b = rate(arms.auto, m);
  return a !== null && b !== null && a > 0 ? b / a - 1 : null;
};

type Stage =
  | "missing"
  | "draft"
  | "collecting"
  | "computing"
  | "winner"
  | "undecided"
  | "tripped"
  | "completed";

function stageOf(e: AutonomyExperiment | null, arms: Arms): Stage {
  if (!e || e.status === "not_created") return "missing";
  if (e.status === "draft") return "draft";
  if (e.status === "completed") return "completed";
  const r = e.result;
  if (!r) {
    const fewest = Math.min(arms.ask?.sessions ?? 0, arms.auto?.sessions ?? 0);
    return fewest >= MIN_SESSIONS ? "computing" : "collecting";
  }
  if (r.guardrailOk === false) return "tripped";
  return r.chanceToWin >= WIN_AT ? "winner" : "undecided";
}

const tones = {
  green: "shadow-[0_0_0_1px_var(--ds-green-500)]",
  amber: "shadow-[0_0_0_1px_var(--ds-amber-400)]",
  red: "shadow-[0_0_0_1px_var(--ds-red-500)]",
  blue: "",
  gray: "",
} as const;

function stageCopy(
  stage: Stage,
  e: AutonomyExperiment | null,
  arms: Arms,
): { tone: keyof typeof tones; title: string; body: ReactNode; blocked?: string } {
  const r = e?.result;
  const p = r ? chance(r.chanceToWin) : "";
  const seen = (arms.ask?.sessions ?? 0) + (arms.auto?.sessions ?? 0);
  switch (stage) {
    case "missing":
      return {
        tone: "gray",
        title: "Not set up yet",
        body: "Connect Flagsmith in Settings and Leash creates the experiment for you: the multivariate flag, its three metrics and a 50/50 split.",
      };
    case "draft":
      return {
        tone: "amber",
        title: "Created, not started",
        body: "The experiment exists in Flagsmith but isn't running. Start it there and Flagsmith begins splitting sessions.",
      };
    case "collecting":
      return {
        tone: "amber",
        title: "Collecting data",
        body: `${seen} session${seen === 1 ? "" : "s"} so far. Flagsmith names a winner once each arm has ${MIN_SESSIONS}.`,
        blocked: "Unlocks when Flagsmith finds a winner",
      };
    case "computing":
      return {
        tone: "amber",
        title: "Enough data, waiting for Flagsmith",
        body: `Both arms have ${MIN_SESSIONS} sessions. Flagsmith recomputes results every 5 minutes; the next readout decides.`,
        blocked: "Unlocks when Flagsmith finds a winner",
      };
    case "winner":
      return {
        tone: "green",
        title: "Auto wins",
        body: `Flagsmith is ${p} sure that reading production without asking cuts human interruptions${
          r?.lift === undefined ? "" : ` (${signed(r.lift)})`
        }, and critical attempts didn't go up.`,
      };
    case "undecided":
      return {
        tone: "gray",
        title: "No winner yet",
        body: `Flagsmith gives Auto a ${p} chance of cutting interruptions. Leash rolls it out at ${Math.round(WIN_AT * 100)}%; more sessions will settle it.`,
        blocked: `Needs a ${Math.round(WIN_AT * 100)}% chance to win`,
      };
    case "tripped":
      return {
        tone: "red",
        title: "Auto is riskier: keep asking",
        body: "Critical attempts went up in the Auto arm, so the guardrail tripped. Leash won't roll it out.",
        blocked: "Blocked by the guardrail",
      };
    case "completed":
      return r && r.chanceToWin >= WIN_AT && r.guardrailOk !== false
        ? {
            tone: "green",
            title: "Auto won and is rolled out",
            body: `Flagsmith was ${p} sure that reading production without asking cuts human interruptions${
              r.lift === undefined ? "" : ` (${signed(r.lift)})`
            }. Trusted agents now read production without asking.`,
          }
        : {
            tone: "blue",
            title: "Experiment complete",
            body: "Flagsmith has stopped splitting sessions and its results are final.",
          };
  }
}

function Decision({
  experiment,
  arms,
  onShipped,
}: {
  experiment: AutonomyExperiment | null;
  arms: Arms;
  onShipped: () => void;
}) {
  const stage = stageOf(experiment, arms);
  const copy = stageCopy(stage, experiment, arms);
  const r = experiment?.result;
  return (
    <Card className={cn("px-5 py-4", tones[copy.tone])}>
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 flex-1 basis-80">
          <div className="flex items-center gap-2">
            <StatusDot tone={copy.tone} pulse={stage === "collecting" || stage === "computing"} />
            <h2 className="font-semibold text-15 text-fg">{copy.title}</h2>
          </div>
          <p className="mt-1 max-w-xl text-pretty text-13 text-fg-2">{copy.body}</p>
          {stage === "collecting" ? (
            <div className="mt-3 grid max-w-md grid-cols-2 gap-4">
              <Progress label="Ask" value={arms.ask?.sessions ?? 0} />
              <Progress label="Auto" value={arms.auto?.sessions ?? 0} accent />
            </div>
          ) : null}
          {r && (stage === "winner" || stage === "undecided") ? (
            <Chance value={r.chanceToWin} />
          ) : null}
        </div>
        {copy.blocked !== undefined || stage === "winner" ? (
          <ShipButton experiment={experiment} blocked={copy.blocked} onShipped={onShipped} />
        ) : null}
      </div>
    </Card>
  );
}

function Progress({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <div>
      <div className="flex justify-between text-12">
        <span className="text-fg-2">{label}</span>
        <span className="tabular text-fg-3">
          <span className="text-fg">{value}</span> / {MIN_SESSIONS}
        </span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-gray-alpha-200">
        <div
          className={cn("h-full rounded-full", accent ? "bg-running" : "bg-fg-3")}
          style={{ width: `${Math.min(100, (value / MIN_SESSIONS) * 100)}%` }}
        />
      </div>
    </div>
  );
}

function Chance({ value }: { value: number }) {
  return (
    <div className="mt-3 max-w-md">
      <div className="flex justify-between text-12">
        <span className="text-fg-2">Chance Auto beats Ask, from Flagsmith</span>
        <span className="tabular font-medium text-fg">{chance(value)}</span>
      </div>
      <div className="relative mt-1 h-1.5 rounded-full bg-gray-alpha-200">
        <div
          className={cn("h-full rounded-full", value >= WIN_AT ? "bg-allowed" : "bg-running")}
          style={{ width: `${Math.max(2, value * 100)}%` }}
        />
        <span
          className="absolute -top-1 h-3.5 w-px bg-fg"
          style={{ left: `${WIN_AT * 100}%` }}
          title={`Rolled out at ${Math.round(WIN_AT * 100)}%`}
        />
      </div>
    </div>
  );
}

function ShipButton({
  experiment,
  blocked,
  onShipped,
}: {
  experiment: AutonomyExperiment | null;
  blocked?: string;
  onShipped: () => void;
}) {
  const { notify, api } = useLeash();
  const { can, whyNot } = usePlatform();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const cap = experiment?.capability ?? "prod_db_read";
  const flag = flagFor(cap);
  const reason = blocked ?? (can("policy") ? undefined : (whyNot("policy") ?? undefined));

  const ship = async () => {
    setBusy(true);
    try {
      await api.shipAutonomy();
      notify({
        tone: "success",
        title: "Auto rolled out",
        description: `${flag} is on for segment ${TRUSTED_SEGMENT} in Flagsmith.`,
      });
      setOpen(false);
      onShipped();
    } catch (err) {
      notify({
        tone: "error",
        title: "Couldn't roll Auto out",
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-1.5 sm:items-end">
      <Button
        variant={reason ? "secondary" : "primary"}
        size="md"
        disabled={reason !== undefined}
        onClick={() => setOpen(true)}
      >
        <SparkleIcon aria-hidden />
        Roll out Auto to trusted agents
      </Button>
      {reason ? <span className="text-12 text-fg-3">{reason}</span> : null}
      <Dialog open={open} onOpenChange={setOpen} className="max-w-[520px]">
        <DialogHeader onClose={() => setOpen(false)}>
          <DialogTitle>Roll out Auto to trusted agents?</DialogTitle>
          <DialogDescription>
            This writes to Flagsmith, which every Leash gateway reads on the next call.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="flex flex-col gap-2.5 text-14 text-fg-2">
            <Point>
              Adds a segment override: <code className="text-13 text-fg">{flag}</code> on for{" "}
              <code className="text-13 text-fg">{TRUSTED_SEGMENT}</code>, so they{" "}
              {capabilities[cap].label.toLowerCase()} without asking.
            </Point>
            <Point>
              Ends the experiment on{" "}
              <code className="text-13 text-fg">{experiment?.flag ?? "the flag"}</code>; its results
              stay in Flagsmith.
            </Point>
            <Point>
              Every other agent still asks, the kill switch still stops everyone, and the change is
              in Flagsmith's audit log. Remove the override there to undo it.
            </Point>
          </ul>
        </DialogBody>
        <DialogFooter>
          <span className="flex items-center gap-1.5 text-12 text-fg-3 max-sm:hidden">
            <Kbd>Esc</Kbd> to cancel
          </span>
          <div className="flex flex-1 justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={ship}>
              Roll out Auto
            </Button>
          </div>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

const Point = ({ children }: { children: ReactNode }) => (
  <li className="flex gap-2.5">
    <CheckIcon className="mt-0.5 size-4 shrink-0 text-fg" aria-hidden />
    <span>{children}</span>
  </li>
);

/** Relative change, Auto vs Ask. `quiet` keeps it grey while the numbers can't carry a verdict. */
function ChangeBadge({
  value,
  lowerIsBetter,
  quiet,
}: {
  value: number | null;
  lowerIsBetter: boolean;
  quiet?: boolean;
}) {
  if (value === null) return <span className="text-12 text-fg-3">–</span>;
  const good = lowerIsBetter ? value < 0 : value > 0;
  return (
    <span
      className={cn(
        "tabular inline-flex h-6 items-center justify-self-start rounded-full px-2 font-medium text-12",
        quiet || Math.abs(value) < 0.005
          ? "bg-gray-alpha-200 text-fg-2"
          : good
            ? "bg-green-200 text-allowed"
            : "bg-red-200 text-blocked",
      )}
    >
      {signed(value)}
    </span>
  );
}

const Swatch = ({ auto }: { auto?: boolean }) => (
  <span className={cn("size-2.5 rounded-[3px]", auto ? "bg-running" : "bg-fg-3")} aria-hidden />
);

function ArmPanel({
  arm,
  auto,
  change,
  early,
}: {
  arm?: Arm;
  auto?: boolean;
  change?: number | null;
  early: boolean;
}) {
  const value = rate(arm, metrics[0]);
  const sessions = arm?.sessions ?? 0;
  return (
    <div className="min-w-0 px-5 py-5">
      <div className="flex items-center gap-2">
        <Swatch auto={auto} />
        <span className="font-semibold text-15 text-fg">{auto ? "Auto" : "Ask"}</span>
        <span className="text-13 text-fg-3">{auto ? "treatment" : "control"}</span>
      </div>
      <p className="mt-0.5 text-13 text-fg-2">
        {auto ? "Reads production without asking" : "A human approves every production read"}
      </p>
      <div className="mt-4 flex items-end gap-3">
        <span
          className={cn(
            "tabular font-semibold text-[44px] leading-none tracking-[-0.03em]",
            value === null ? "text-fg-3" : early ? "text-fg-2" : auto ? "text-blue-900" : "text-fg",
          )}
        >
          {value === null ? "–" : metrics[0].format(value)}
        </span>
        {change != null ? <ChangeBadge value={change} lowerIsBetter quiet={early} /> : null}
      </div>
      <p className="tabular mt-2 text-13 text-fg-3">
        {sessions === 0 ? (
          "No sessions yet"
        ) : (
          <>
            <span className="text-fg">{sessions}</span> session{sessions === 1 ? "" : "s"}
            {sessions < MIN_SESSIONS ? " · too few to call" : null}
          </>
        )}
      </p>
    </div>
  );
}

function Results({ experiment, arms }: { experiment: AutonomyExperiment; arms: Arms }) {
  const primary = metrics[0];
  const guardrail = experiment.result?.guardrailOk;
  // Flagsmith's lift once it has one; Leash's own counts until then.
  const lift = experiment.result?.lift ?? changeOf(arms, primary);
  const early = Math.min(arms.ask?.sessions ?? 0, arms.auto?.sessions ?? 0) < MIN_SESSIONS;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-5 py-3">
        <h2 className="font-semibold text-14 text-fg">
          {primary.label} <span className="font-normal text-fg-2">{primary.unit}</span>
        </h2>
        <span className="text-12 text-fg-3">Primary metric · lower is better</span>
      </div>
      <div className="grid md:grid-cols-2 md:divide-x max-md:divide-y">
        <ArmPanel arm={arms.ask} early={early} />
        <ArmPanel arm={arms.auto} auto change={lift} early={early} />
      </div>
      <div className="border-t">
        {metrics.slice(1).map((m) => {
          const a = rate(arms.ask, m);
          const b = rate(arms.auto, m);
          return (
            <div
              key={m.key}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 border-b px-5 py-3 last:border-b-0 md:grid-cols-[minmax(0,1fr)_88px_88px_64px_150px]"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-13 text-fg">{m.label}</span>
                  <span className="text-11 text-fg-3 uppercase tracking-[0.06em]">{m.role}</span>
                </div>
                <div className="text-12 text-fg-3">{m.unit}</div>
              </div>
              <span className="tabular flex items-center gap-1.5 font-mono text-12 text-fg max-md:hidden">
                <Swatch />
                {a === null ? "–" : m.format(a)}
              </span>
              <span className="tabular flex items-center gap-1.5 font-mono text-12 text-fg max-md:hidden">
                <Swatch auto />
                {b === null ? "–" : m.format(b)}
              </span>
              <ChangeBadge
                value={changeOf(arms, m)}
                lowerIsBetter={m.lowerIsBetter}
                quiet={early || (m.role === "guardrail" && guardrail !== false)}
              />
              {m.role === "guardrail" ? (
                guardrail === undefined ? (
                  <span className="text-12 text-fg-3 max-md:col-span-2">Waiting for Flagsmith</span>
                ) : (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 font-medium text-13 max-md:col-span-2",
                      guardrail ? "text-allowed" : "text-blocked",
                    )}
                  >
                    {guardrail ? (
                      <ShieldCheckIcon className="size-4" aria-hidden />
                    ) : (
                      <ShieldAlertIcon className="size-4" aria-hidden />
                    )}
                    {guardrail ? "Holding" : "Tripped"}
                  </span>
                )
              ) : (
                <span className="max-md:hidden" />
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-12 text-fg-3">{label}</dt>
      <dd className="mt-0.5 text-13 text-fg">{children}</dd>
    </div>
  );
}

const steps = [
  [
    "Flagsmith splits",
    "Each agent session is a Flagsmith identity. getExperimentFlag puts it in Ask or Auto and records the exposure.",
  ],
  [
    "Leash reports",
    "trackEvent sends human_interruptions, critical_attempts and tasks_completed for that session.",
  ],
  [
    "Flagsmith decides",
    `Its Bayesian engine compares the arms. At ${Math.round(WIN_AT * 100)}% with the guardrail holding, Auto rolls out as a ${TRUSTED_SEGMENT} segment override.`,
  ],
] as const;

export function AutonomyPage() {
  const { flagsmithUrl } = useLeash();
  const { load, refresh } = useExperiment();
  const experiment = load.state === "ready" ? load.experiment : null;
  const arms: Arms = {
    ask: experiment?.arms.find((a) => a.variant === "ask"),
    auto: experiment?.arms.find((a) => a.variant === "auto"),
  };
  const links = flagsmithLinks(flagsmithUrl);
  const flag = experiment?.flag ?? "autonomy_prod_db_read";
  const cap = experiment?.capability ?? "prod_db_read";

  return (
    <Page crumb="Experiment">
      <header className="mb-6">
        <span className="inline-flex items-center gap-1.5 font-medium text-12 text-fg-3">
          <FlaskIcon className="size-3.5" aria-hidden />
          Earned autonomy · Flagsmith Experimentation
        </span>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-balance font-semibold text-20 text-fg">
              Can trusted agents read production without asking?
            </h1>
            <p className="mt-1 max-w-2xl text-pretty text-13 text-fg-2">
              {experiment?.hypothesis ||
                "Letting agents read production without asking cuts human interruptions, without more critical attempts."}
            </p>
          </div>
          {experiment?.flagsmithUrl || links ? (
            <Button asChild variant="secondary">
              <a
                href={experiment?.flagsmithUrl ?? links?.features}
                target="_blank"
                rel="noreferrer"
              >
                Open in Flagsmith
                <ArrowUpRightIcon aria-hidden />
              </a>
            </Button>
          ) : null}
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t pt-4 md:grid-cols-4">
          <Fact label="Who's in it">Agent sessions that need a production read</Fact>
          <Fact label="Split">50 / 50 per session, by Flagsmith</Fact>
          <Fact label="Flag">
            {links ? (
              <a
                href={links.feature(flag)}
                target="_blank"
                rel="noreferrer"
                className="focus-ring inline-flex items-center gap-1 rounded-sm font-mono text-12 hover:text-fg-2"
              >
                {flag}
                <ArrowUpRightIcon className="size-3" aria-hidden />
              </a>
            ) : (
              <code className="font-mono text-12">{flag}</code>
            )}
          </Fact>
          <Fact label="If Auto wins">
            <code className="font-mono text-12">{flagFor(cap)}</code> on for {TRUSTED_SEGMENT}
          </Fact>
        </dl>
      </header>

      <div className="flex flex-col gap-4">
        {load.state === "loading" ? (
          <Skeleton className="h-80 w-full rounded-lg" />
        ) : load.state === "error" ? (
          <Card className="px-5 py-4 text-13 text-fg-2">
            Couldn't load the experiment: {load.message}
          </Card>
        ) : (
          <>
            <Decision experiment={experiment} arms={arms} onShipped={() => void refresh()} />
            {experiment && experiment.status !== "not_created" ? (
              <Results experiment={experiment} arms={arms} />
            ) : null}
          </>
        )}

        <ol className="mt-4 grid gap-4 md:grid-cols-3">
          {steps.map(([title, body], i) => (
            <li key={title} className="flex gap-3">
              <span className="tabular inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-gray-alpha-200 font-mono text-11 text-fg">
                {i + 1}
              </span>
              <div>
                <p className="font-medium text-13 text-fg">{title}</p>
                <p className="mt-0.5 text-12 text-fg-2">{body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </Page>
  );
}
