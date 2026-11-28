"use client";

import { type AutonomyExperiment, capabilities, flagFor } from "@leash/core";
import {
  ArrowRightIcon,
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
  Eyebrow,
  Kbd,
  Skeleton,
  StatusDot,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@leash/ui";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { GatewayError } from "@/lib/api";
import { flagsmithLinks } from "@/lib/format";
import { usePlatform } from "@/lib/platform";
import { useLeash } from "@/lib/store";
import { CapabilityChip } from "./capability";
import { Page } from "./page";

/** Flagsmith segment that receives the override when Auto ships (packages/flagsmith TRUSTED_SEGMENT). */
const TRUSTED_SEGMENT = "trusted-agents";
const DEFAULT_HYPOTHESIS =
  "Letting agents read production without asking saves human interruptions without more risky attempts.";
const WIN_THRESHOLD = 0.95;

type Arm = AutonomyExperiment["arms"][number];

// ---------------------------------------------------------------------------------------------
// Data

type Load =
  | { state: "loading" }
  | { state: "ready"; experiment: AutonomyExperiment | null }
  | { state: "error"; message: string };

function useExperiment() {
  const { events, api } = useLeash();
  const [load, setLoad] = useState<Load>({ state: "loading" });

  const refresh = useCallback(async () => {
    try {
      setLoad({ state: "ready", experiment: await api.autonomy() });
    } catch (err) {
      // Keep showing the last good result through a blip; only a first failure is an error.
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

  // A decision taken by an experiment arm changes the counts: refresh right away.
  const head = events[0];
  const armDecision = head?.type === "decision" && head.decision.experiment ? head.id : null;
  useEffect(() => {
    if (armDecision) void refresh();
  }, [armDecision, refresh]);

  return { load, refresh };
}

// ---------------------------------------------------------------------------------------------
// Maths (display only; Flagsmith's Bayesian result is the verdict when present)

const ratio = (n: number, d: number) => (d > 0 ? n / d : null);
/** Flagsmith may report probabilities as 0–1 or 0–100. */
const unit = (v: number) => (v > 1 ? v / 100 : v);
const liftUnit = (v: number) => (Math.abs(v) > 5 ? v / 100 : v);

const pct = (v: number) => {
  const rounded = Math.round(v * 100);
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${Math.abs(rounded)}%`;
};
const chance = (v: number) =>
  v >= 0.995 ? ">99%" : v <= 0.005 ? "<1%" : `${Math.round(v * 100)}%`;

const humanize = (metric: string) => metric.replace(/[_-]+/g, " ").trim();
const lowerIsBetter = (metric: string) => /interrupt|critical|attempt|incident|block/i.test(metric);

function armsOf(e: AutonomyExperiment) {
  const ask = e.arms.find((a) => a.variant === "ask") ?? e.arms[0];
  const auto = e.arms.find((a) => a.variant === "auto") ?? e.arms[1];
  return { ask, auto };
}

// ---------------------------------------------------------------------------------------------
// Pieces

const statusLook: Record<
  AutonomyExperiment["status"],
  { label: string; tone: "green" | "gray" | "blue" | "amber"; pulse?: boolean }
> = {
  not_created: { label: "Not created", tone: "gray" },
  draft: { label: "Draft", tone: "amber" },
  running: { label: "Running", tone: "green", pulse: true },
  completed: { label: "Completed", tone: "blue" },
};

function ExperimentStatus({ status }: { status: AutonomyExperiment["status"] }) {
  const s = statusLook[status];
  return (
    <span className="inline-flex h-7 items-center gap-2 rounded-full px-3 font-medium text-13 text-gray-1000 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)]">
      <StatusDot tone={s.tone} pulse={s.pulse} />
      {s.label}
    </span>
  );
}

function Hypothesis({ text, experiment }: { text: string; experiment: AutonomyExperiment | null }) {
  const cap = experiment?.capability ?? "prod_db_read";
  return (
    <Card className="relative overflow-hidden px-5 py-6 md:px-8 md:py-8">
      <span aria-hidden className="absolute top-0 left-0 h-full w-1 bg-blue-700" />
      <Eyebrow>Hypothesis</Eyebrow>
      <p className="mt-3 max-w-4xl text-balance font-semibold text-24 text-gray-1000 leading-tight md:text-32">
        “{text}”
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-13 text-gray-900">
        <span className="inline-flex items-center gap-2">
          Capability <CapabilityChip id={cap} />
        </span>
        {experiment?.flag ? (
          <span className="inline-flex items-center gap-2">
            Flag <code className="font-mono text-12 text-gray-1000">{experiment.flag}</code>
          </span>
        ) : null}
        <span>
          Arms <span className="text-gray-1000">ask</span> (control) ·{" "}
          <span className="text-blue-900">auto</span>
        </span>
        <span>
          Who <span className="text-gray-1000">segment {TRUSTED_SEGMENT}</span>
        </span>
      </div>
    </Card>
  );
}

function ArmSide({
  arm,
  name,
  caption,
  accent,
}: {
  arm?: Arm;
  name: string;
  caption: string;
  accent: boolean;
}) {
  const per100 = arm ? ratio(arm.humanInterruptions, arm.sessions) : null;
  return (
    <div className={cn("min-w-0 px-5 py-6 md:px-8 md:py-8", accent && "md:text-right")}>
      <div className={cn("flex items-center gap-2", accent && "md:justify-end")}>
        <span
          className={cn("size-2.5 rounded-[3px]", accent ? "bg-blue-700" : "bg-gray-700")}
          aria-hidden
        />
        <span className="font-semibold text-16 text-gray-1000">{name}</span>
        <span className="text-13 text-gray-800">{caption}</span>
      </div>
      <div
        className={cn(
          "tabular mt-4 font-semibold text-[64px] leading-none tracking-[-0.04em] md:text-[88px]",
          accent ? "text-blue-900" : "text-gray-1000",
        )}
      >
        {per100 === null ? "–" : Math.round(per100 * 100)}
      </div>
      <p className="mt-2 text-13 text-gray-900">human interruptions per 100 sessions</p>
      <p className="tabular mt-4 text-13 text-gray-800">
        {arm ? (
          <>
            <span className="text-gray-1000">{arm.sessions}</span> sessions ·{" "}
            <span className="text-gray-1000">{arm.criticalAttempts}</span> critical attempts ·{" "}
            <span className="text-gray-1000">{arm.tasksCompleted}</span> tasks done
          </>
        ) : (
          "No sessions yet"
        )}
      </p>
    </div>
  );
}

function Showdown({ ask, auto }: { ask?: Arm; auto?: Arm }) {
  const a = ask ? ratio(ask.humanInterruptions, ask.sessions) : null;
  const b = auto ? ratio(auto.humanInterruptions, auto.sessions) : null;
  const delta = a && b !== null ? b / a - 1 : null;
  return (
    <Card className="grid overflow-hidden md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <ArmSide arm={ask} name="Ask" caption="control" accent={false} />
      <div className="flex items-center justify-center gap-3 border-y px-5 py-3 md:flex-col md:border-x md:border-y-0 md:px-6">
        <ArrowRightIcon className="size-5 text-gray-700 max-md:rotate-90" aria-hidden />
        {delta !== null ? (
          <span
            className={cn(
              "tabular inline-flex h-7 items-center rounded-full px-2.5 font-semibold text-14",
              delta <= 0 ? "bg-green-200 text-green-900" : "bg-red-200 text-red-900",
            )}
          >
            {pct(delta)}
          </span>
        ) : (
          <span className="text-13 text-gray-700">no data</span>
        )}
      </div>
      <ArmSide arm={auto} name="Auto" caption="no human needed" accent />
    </Card>
  );
}

function Tile({
  label,
  children,
  hint,
  className,
}: {
  label: string;
  children: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 px-5 py-5", className)}>
      <div className="flex items-center gap-1.5 text-13 text-gray-900">
        {label}
        <span className="rounded-sm px-1 text-11 text-gray-800 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-400)]">
          Flagsmith
        </span>
      </div>
      <div className="mt-2">{children}</div>
      {hint ? <div className="mt-2 text-12 text-gray-800">{hint}</div> : null}
    </div>
  );
}

function Verdict({ experiment }: { experiment: AutonomyExperiment }) {
  const r = experiment.result;
  if (!r) {
    return (
      <Card className="flex flex-wrap items-center gap-3 px-5 py-4 text-13 text-gray-900">
        <FlaskIcon className="size-4 text-gray-900" aria-hidden />
        Flagsmith hasn't published a result yet. The numbers here are Leash's own counts; the chance
        to win appears once Flagsmith has enough sessions in each arm.
      </Card>
    );
  }
  const p = unit(r.chanceToWin);
  const lift = r.lift === undefined ? null : liftUnit(r.lift);
  const good = lift === null ? null : lowerIsBetter(r.metric) ? lift <= 0 : lift >= 0;
  return (
    <Card className="grid md:grid-cols-[1.4fr_1fr_1fr] [&>*]:border-gray-alpha-400 max-md:[&>*+*]:border-t md:[&>*+*]:border-l">
      <Tile
        label="Chance Auto beats Ask"
        hint={
          <>
            on {humanize(r.metric)} · ship at {Math.round(WIN_THRESHOLD * 100)}% or more
          </>
        }
      >
        <div className="flex items-end gap-3">
          <span
            className={cn(
              "tabular font-semibold text-[44px] leading-none tracking-[-0.03em]",
              p >= WIN_THRESHOLD ? "text-gray-1000" : "text-gray-900",
            )}
          >
            {chance(p)}
          </span>
          {p >= WIN_THRESHOLD ? (
            <span className="mb-1 inline-flex h-6 items-center gap-1 rounded-full bg-green-200 px-2 font-medium text-12 text-green-900">
              <CheckIcon className="size-3" aria-hidden /> Auto is winning
            </span>
          ) : (
            <span className="mb-1 inline-flex h-6 items-center rounded-full bg-gray-alpha-200 px-2 font-medium text-12 text-gray-900">
              Not conclusive yet
            </span>
          )}
        </div>
        <div
          className="relative mt-4 h-2 rounded-full bg-gray-alpha-200"
          role="img"
          aria-label={`Chance to win ${chance(p)}`}
        >
          <div
            className="h-full rounded-full bg-blue-700 transition-[width] duration-700"
            style={{ width: `${Math.max(2, p * 100)}%` }}
          />
          <span
            className="absolute -top-1 h-4 w-px bg-gray-1000"
            style={{ left: `${WIN_THRESHOLD * 100}%` }}
            title="Ship threshold"
          />
        </div>
      </Tile>
      <Tile label="Lift" hint={humanize(r.metric)}>
        <span
          className={cn(
            "tabular font-semibold text-[44px] leading-none tracking-[-0.03em]",
            good === null ? "text-gray-700" : good ? "text-green-900" : "text-red-900",
          )}
        >
          {lift === null ? "–" : pct(lift)}
        </span>
      </Tile>
      <Tile label="Guardrail" hint="critical attempts must not go up">
        {r.guardrailOk === undefined ? (
          <span className="font-semibold text-20 text-gray-700">Not reported</span>
        ) : r.guardrailOk ? (
          <span className="inline-flex items-center gap-2 font-semibold text-20 text-green-900">
            <ShieldCheckIcon className="size-6" aria-hidden /> Holding
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 font-semibold text-20 text-red-900">
            <ShieldAlertIcon className="size-6" aria-hidden /> Tripped
          </span>
        )}
      </Tile>
    </Card>
  );
}

interface Metric {
  label: string;
  unit: string;
  better: "lower" | "higher";
  value: (arm: Arm) => number | null;
  format: (v: number) => string;
}

const metrics: Metric[] = [
  {
    label: "Human interruptions",
    unit: "per session",
    better: "lower",
    value: (a) => ratio(a.humanInterruptions, a.sessions),
    format: (v) => v.toFixed(2),
  },
  {
    label: "Critical attempts",
    unit: "per 100 sessions",
    better: "lower",
    value: (a) => {
      const r = ratio(a.criticalAttempts, a.sessions);
      return r === null ? null : r * 100;
    },
    format: (v) => v.toFixed(1),
  },
  {
    label: "Tasks completed",
    unit: "of sessions",
    better: "higher",
    value: (a) => ratio(a.tasksCompleted, a.sessions),
    format: (v) => `${Math.round(v * 100)}%`,
  },
];

function Bar({
  value,
  max,
  accent,
  text,
  title,
}: {
  value: number | null;
  max: number;
  accent: boolean;
  text: string;
  title: string;
}) {
  const w = value === null || max <= 0 ? 0 : (value / max) * 100;
  return (
    <div className="flex items-center gap-3" title={title}>
      <div className="h-3 min-w-0 flex-1">
        <div
          className={cn(
            "h-full rounded-r-[4px] transition-[width] duration-700",
            accent ? "bg-blue-700" : "bg-gray-700",
          )}
          style={{ width: `${Math.max(w, value ? 1 : 0)}%` }}
        />
      </div>
      <span className="tabular w-14 shrink-0 text-right font-mono text-12 text-gray-1000">
        {text}
      </span>
    </div>
  );
}

function Comparison({ ask, auto }: { ask?: Arm; auto?: Arm }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3.5">
        <h2 className="font-semibold text-14 text-gray-1000">Per session, arm by arm</h2>
        <div className="flex items-center gap-4 text-12 text-gray-900">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-gray-700" aria-hidden /> Ask (control)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-blue-700" aria-hidden /> Auto
          </span>
        </div>
      </div>
      <div className="divide-y divide-gray-alpha-200">
        {metrics.map((m) => {
          const a = ask ? m.value(ask) : null;
          const b = auto ? m.value(auto) : null;
          const max = Math.max(a ?? 0, b ?? 0);
          const delta = a && b !== null ? b / a - 1 : null;
          const good = delta === null ? null : m.better === "lower" ? delta <= 0 : delta >= 0;
          return (
            <div
              key={m.label}
              className="grid gap-x-6 gap-y-2 px-5 py-4 md:grid-cols-[220px_minmax(0,1fr)_88px] md:items-center"
            >
              <div>
                <div className="font-medium text-14 text-gray-1000">{m.label}</div>
                <div className="text-12 text-gray-800">
                  {m.unit} · {m.better} is better
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Bar
                  value={a}
                  max={max}
                  accent={false}
                  text={a === null ? "–" : m.format(a)}
                  title={`Ask: ${a === null ? "no data" : m.format(a)} ${m.unit}`}
                />
                <Bar
                  value={b}
                  max={max}
                  accent
                  text={b === null ? "–" : m.format(b)}
                  title={`Auto: ${b === null ? "no data" : m.format(b)} ${m.unit}`}
                />
              </div>
              <div className="md:text-right">
                {delta === null ? (
                  <span className="text-12 text-gray-700">–</span>
                ) : (
                  <span
                    className={cn(
                      "tabular inline-flex h-6 items-center rounded-full px-2 font-medium text-12",
                      Math.abs(delta) < 0.005
                        ? "bg-gray-alpha-200 text-gray-900"
                        : good
                          ? "bg-green-200 text-green-900"
                          : "bg-red-200 text-red-900",
                    )}
                  >
                    {pct(delta)}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function ArmsTable({ arms }: { arms: Arm[] }) {
  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Arm</TableHead>
            <TableHead className="text-right">Sessions</TableHead>
            <TableHead className="text-right">Human interruptions</TableHead>
            <TableHead className="text-right">Critical attempts</TableHead>
            <TableHead className="text-right">Tasks completed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {arms.map((a) => (
            <TableRow key={a.variant}>
              <TableCell>
                <span className="inline-flex items-center gap-2 font-mono text-12 text-gray-1000">
                  <span
                    className={cn(
                      "size-2.5 rounded-[3px]",
                      a.variant === "auto" ? "bg-blue-700" : "bg-gray-700",
                    )}
                    aria-hidden
                  />
                  {a.variant}
                  {a.variant === "ask" ? <span className="text-gray-800">control</span> : null}
                </span>
              </TableCell>
              <TableCell className="tabular text-right">{a.sessions}</TableCell>
              <TableCell className="tabular text-right">{a.humanInterruptions}</TableCell>
              <TableCell className="tabular text-right">{a.criticalAttempts}</TableCell>
              <TableCell className="tabular text-right">{a.tasksCompleted}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

const steps = [
  {
    title: "Flagsmith splits the trusted agents",
    body: "A multivariate flag puts each agent in the trusted-agents segment into Ask (a human approves every production read) or Auto (no human needed).",
  },
  {
    title: "Leash counts what happens",
    body: "Every session reports human interruptions, critical attempts and finished tasks to its arm. Flagsmith runs the statistics.",
  },
  {
    title: "Ship the winner as a default",
    body: "When Auto wins and the guardrail holds, one click turns it into a segment override, so trusted agents earn the permission for good.",
  },
];

function HowItWorks() {
  return (
    <ol className="grid gap-px overflow-hidden rounded-lg bg-gray-alpha-400 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)] md:grid-cols-3">
      {steps.map((s, i) => (
        <li key={s.title} className="bg-background-100 px-5 py-5">
          <span className="tabular inline-flex size-6 items-center justify-center rounded-full bg-gray-alpha-200 font-mono text-12 text-gray-1000">
            {i + 1}
          </span>
          <p className="mt-3 font-medium text-14 text-gray-1000">{s.title}</p>
          <p className="mt-1 text-13 text-gray-900">{s.body}</p>
        </li>
      ))}
    </ol>
  );
}

function ShipButton({
  experiment,
  onShipped,
}: {
  experiment: AutonomyExperiment | null;
  onShipped: () => void;
}) {
  const { notify, api } = useLeash();
  const { can, whyNot } = usePlatform();
  const allowed = can("policy");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const cap = experiment?.capability ?? "prod_db_read";
  const flag = flagFor(cap);
  const p = experiment?.result ? unit(experiment.result.chanceToWin) : null;
  const ready = experiment !== null && experiment.status !== "not_created";
  const tripped = experiment?.result?.guardrailOk === false;

  const ship = async () => {
    setBusy(true);
    try {
      await api.shipAutonomy();
      notify({
        tone: "success",
        title: "Auto is now the default",
        description: `${flag} is on for segment ${TRUSTED_SEGMENT} in Flagsmith.`,
      });
      setOpen(false);
      onShipped();
    } catch (err) {
      const message =
        err instanceof GatewayError && err.status === 404
          ? "The gateway doesn't have the ship route yet."
          : err instanceof Error
            ? err.message
            : String(err);
      notify({ tone: "error", title: "Couldn't make it the default", description: message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="primary"
        disabled={!ready || !allowed}
        onClick={() => setOpen(true)}
        title={
          !allowed
            ? (whyNot("policy") ?? undefined)
            : ready
              ? undefined
              : "Available once the experiment exists in Flagsmith"
        }
      >
        <SparkleIcon aria-hidden />
        Make it the default
      </Button>
      <Dialog open={open} onOpenChange={setOpen} className="max-w-[520px]">
        <DialogHeader onClose={() => setOpen(false)}>
          <DialogTitle>Make Auto the default for trusted agents?</DialogTitle>
          <DialogDescription>
            This changes Flagsmith, which every Leash gateway reads on the next call.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="flex flex-col gap-2.5 text-14 text-gray-900">
            <li className="flex gap-2.5">
              <CheckIcon className="mt-0.5 size-4 shrink-0 text-gray-1000" aria-hidden />
              <span>
                Adds a <span className="text-gray-1000">segment override</span> on{" "}
                <code className="text-13 text-gray-1000">{flag}</code>: on for the{" "}
                <code className="text-13 text-gray-1000">{TRUSTED_SEGMENT}</code> segment.
              </span>
            </li>
            <li className="flex gap-2.5">
              <CheckIcon className="mt-0.5 size-4 shrink-0 text-gray-1000" aria-hidden />
              <span>
                Trusted agents may {capabilities[cap].label.toLowerCase()} without asking. Every
                other agent still asks a human, and the kill switch still stops everyone.
              </span>
            </li>
            <li className="flex gap-2.5">
              <CheckIcon className="mt-0.5 size-4 shrink-0 text-gray-1000" aria-hidden />
              <span>
                The experiment
                {experiment?.flag ? (
                  <>
                    {" "}
                    <code className="text-13 text-gray-1000">{experiment.flag}</code>
                  </>
                ) : null}{" "}
                stops splitting agents; its results stay in Flagsmith.
              </span>
            </li>
            <li className="flex gap-2.5">
              <CheckIcon className="mt-0.5 size-4 shrink-0 text-gray-1000" aria-hidden />
              <span>
                It shows up in Flagsmith's audit log. Remove the override there to undo it.
              </span>
            </li>
          </ul>
          {tripped || (p !== null && p < WIN_THRESHOLD) ? (
            <p className="mt-4 rounded-md bg-amber-100 px-3 py-2 text-13 text-amber-1000 shadow-[0_0_0_1px_var(--ds-amber-400)]">
              {tripped
                ? "The guardrail tripped: Auto produced more critical attempts. Shipping it anyway is your call."
                : `Flagsmith gives Auto a ${chance(p ?? 0)} chance to win, below the ${Math.round(WIN_THRESHOLD * 100)}% bar.`}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <span className="flex items-center gap-1.5 text-12 text-gray-800 max-sm:hidden">
            <Kbd>Esc</Kbd> to cancel
          </span>
          <div className="flex flex-1 justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={ship}>
              Make it the default
            </Button>
          </div>
        </DialogFooter>
      </Dialog>
    </>
  );
}

function NotCreated() {
  return (
    <Card className="flex flex-col items-center px-6 py-12 text-center">
      <div className="flex size-11 items-center justify-center rounded-lg bg-gray-100 text-gray-1000 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-400)]">
        <FlaskIcon className="size-5" aria-hidden />
      </div>
      <p className="mt-4 font-medium text-16 text-gray-1000">Experiment not created yet</p>
      <p className="mt-1.5 max-w-md text-balance text-14 text-gray-900">
        Once the gateway creates the multivariate flag in Flagsmith, both arms and Flagsmith's
        results show up here as agents work.
      </p>
      <div className="mt-8 grid w-full max-w-2xl grid-cols-2 gap-3">
        {["Ask · control", "Auto"].map((name, i) => (
          <div
            key={name}
            className="rounded-lg border border-gray-alpha-400 border-dashed px-4 py-5 text-left"
          >
            <div className="flex items-center gap-2 text-13 text-gray-900">
              <span
                className={cn("size-2.5 rounded-[3px]", i ? "bg-blue-700" : "bg-gray-700")}
                aria-hidden
              />
              {name}
            </div>
            <div className="tabular mt-3 font-semibold text-32 text-gray-600">–</div>
            <div className="text-12 text-gray-800">interruptions per 100 sessions</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------

export function AutonomyPage() {
  const { flagsmithUrl } = useLeash();
  const { load, refresh } = useExperiment();
  const experiment = load.state === "ready" ? load.experiment : null;
  const exists = experiment !== null && experiment.status !== "not_created";
  const { ask, auto } = experiment ? armsOf(experiment) : { ask: undefined, auto: undefined };
  const link = experiment?.flagsmithUrl ?? flagsmithLinks(flagsmithUrl)?.features;

  return (
    <Page>
      <div className="mb-6">
        <span className="inline-flex items-center gap-1.5 font-medium text-12 text-blue-900">
          <FlaskIcon className="size-3.5" aria-hidden />
          Flagsmith Experimentation
        </span>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="font-semibold text-20 text-fg">Earned autonomy</h1>
            <ExperimentStatus status={experiment?.status ?? "not_created"} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {link ? (
              <Button asChild variant="secondary">
                <a href={link} target="_blank" rel="noreferrer">
                  Open experiment in Flagsmith
                  <ArrowUpRightIcon aria-hidden />
                </a>
              </Button>
            ) : null}
            <ShipButton experiment={experiment} onShipped={() => void refresh()} />
          </div>
        </div>
        <p className="mt-2 max-w-2xl text-pretty text-14 text-gray-900">
          Should trusted agents read production without asking a human first? Flagsmith splits them
          into two arms; Leash counts what each one costs in interruptions and risk.
        </p>
      </div>

      <div className="flex flex-col gap-4">
        <Hypothesis text={experiment?.hypothesis || DEFAULT_HYPOTHESIS} experiment={experiment} />

        {load.state === "loading" ? (
          <Skeleton className="h-72 w-full rounded-lg" />
        ) : load.state === "error" ? (
          <Card className="px-5 py-4 text-13 text-gray-900">
            Couldn't load the experiment: {load.message}
          </Card>
        ) : !exists || !experiment ? (
          <NotCreated />
        ) : (
          <>
            <Showdown ask={ask} auto={auto} />
            <Verdict experiment={experiment} />
            <Comparison ask={ask} auto={auto} />
            <ArmsTable arms={experiment.arms} />
          </>
        )}

        <section className="mt-6">
          <h2 className="mb-3 font-semibold text-16 text-gray-1000">How it works</h2>
          <HowItWorks />
        </section>
      </div>
    </Page>
  );
}
