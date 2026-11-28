/**
 * SIMULATED TRAFFIC for the earned-autonomy experiment, so the Experiment page has a real
 * Flagsmith result to show. Every simulated session is a Flagsmith identity named
 * `sim-<tool>@leash-sim#sim-NNN` with the trait `simulated: "yes"`.
 *
 *   bun apps/console/scripts/simulate-autonomy.ts <org-slug> --dry-run   # checks the target, forecasts, writes nothing
 *   bun apps/console/scripts/simulate-autonomy.ts <org-slug>             # sends it
 *       [--per-arm 60]   sessions each arm should reach (Flagsmith reports from 50)
 *
 * It does the experiment half of the gateway's /v1/decide and /v1/sessions/:id/complete with the
 * same calls: LeashFlags.getExperimentArm (Flagsmith buckets the session and records the exposure),
 * trackEvent for human_interruptions, critical_attempts and tasks_completed, and the agent_session
 * counters Leash's own numbers come from. It skips /v1/decide on purpose: there, every simulated
 * session would show up in the session sidebar and every Ask session would open an Inbox approval.
 *
 * Only this organisation's Flagsmith connection is used, and only the autonomy flag and its three
 * metric events. Sessions already in agent_session are never sent again, so re-running with the
 * same --per-arm does nothing. Flagsmith keeps events it has received; they can't be un-sent.
 *
 * The model: both arms get the same work (the k-th session of each arm draws the same task) and
 * the arm only changes the production read. Ask waits for a human, which is one interruption, and
 * 15% of those tasks are abandoned while waiting; Auto just reads.
 */
import { closeDatabase, db, decryptSecret, loadRootEnv, schema } from "@leash/database";
import {
  AUTONOMY,
  type AutonomyMetric,
  FlagsmithAdmin,
  findAutonomyExperiment,
  LeashFlags,
  refreshExperimentResults,
} from "@leash/flagsmith";
import { and, eq, like } from "drizzle-orm";

type Variant = "ask" | "auto";
export interface SimRow {
  id: string;
  agentId: string;
  sessionId: string;
  variant: Variant;
  humanInterruptions: number;
  criticalAttempts: number;
  tasksCompleted: number;
}
export interface SimIO {
  /** Sessions a previous run already simulated. */
  existing(): Promise<SimRow[]>;
  /** Flagsmith's arm for this session (records the exposure), or null if it isn't enrolled. */
  arm(identity: string, traits: Record<string, string | number>): Promise<Variant | null>;
  track(event: AutonomyMetric, identity: string): void;
  /** Flushes the events, then stores the new sessions. */
  save(rows: SimRow[]): Promise<void>;
}

const TOOLS = ["claude-code", "codex", "cursor", "opencode"] as const;
const SIM_IDS = "sim-%@leash-sim#sim-%";
const METRICS = [
  ["human_interruptions", "humanInterruptions"],
  ["critical_attempts", "criticalAttempts"],
  ["tasks_completed", "tasksCompleted"],
] as const;

/** The k-th task, identical in both arms. A seeded draw (mulberry32), so every run is the same. */
export function task(k: number) {
  let seed = Math.imul(k + 1, 0x9e3779b1) >>> 0;
  const next = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const other = next();
  return {
    /** Other risky actions (prod writes, force pushes) that ask a human in either arm. */
    otherAsks: other < 0.55 ? 0 : other < 0.88 ? 1 : 2,
    critical: next() < 0.1 ? 1 : 0,
    finished: next() < 0.88,
    abandonedWaiting: next() < 0.15,
  };
}

export function outcome(variant: Variant, k: number) {
  const t = task(k);
  const asks = variant === "ask";
  return {
    humanInterruptions: t.otherAsks + (asks ? 1 : 0),
    criticalAttempts: t.critical,
    tasksCompleted: t.finished && !(asks && t.abandonedWaiting) ? 1 : 0,
  };
}

export async function simulate(io: SimIO, perArm: number, log = console.log) {
  const existing = await io.existing();
  const done = new Set(existing.map((row) => row.id));
  const count = { ask: 0, auto: 0 };
  for (const row of existing) count[row.variant]++;
  const rows: SimRow[] = [];
  let events = 0;
  for (let i = 0; i < perArm * 3 && (count.ask < perArm || count.auto < perArm); i++) {
    const tool = TOOLS[i % TOOLS.length] as string;
    const agentId = `sim-${tool}@leash-sim`;
    const sessionId = `sim-${String(i + 1).padStart(3, "0")}`;
    const id = `${agentId}#${sessionId}`;
    if (done.has(id)) continue;
    const variant = await io.arm(id, { agent: agentId, tool, trust: 2, simulated: "yes" });
    if (!variant)
      throw new Error(`Flagsmith didn't put ${id} in the experiment; nothing was sent.`);
    const result = outcome(variant, count[variant]++);
    for (const [event, key] of METRICS) {
      for (let n = 0; n < result[key]; n++) io.track(event, id);
      events += result[key];
    }
    rows.push({ id, agentId, sessionId, variant, ...result });
  }
  if (count.ask < perArm || count.auto < perArm) {
    log(`warning: stopped at ${perArm * 3} sessions with Ask ${count.ask}, Auto ${count.auto}.`);
  }
  await io.save(rows);
  log(
    rows.length
      ? `${rows.length} new sessions: ${rows.length} exposures and ${events} metric events.`
      : `Nothing to do: ${existing.length} simulated sessions already exist.`,
  );
  report([...existing, ...rows], log);
  return rows;
}

const normalCdf = (z: number) => {
  // Abramowitz-Stegun 7.1.26 for erf.
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  const erf = 1 - poly * Math.exp(-x * x);
  return 0.5 * (1 + Math.sign(z) * erf);
};

/** Flagsmith's comparison (experimentation/stats.py): relative lift and the chance it went up. */
function compare(control: number[], treatment: number[]) {
  const stats = (xs: number[]) => {
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const variance = xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (xs.length - 1);
    return { n: xs.length, mean, variance };
  };
  const c = stats(control);
  const t = stats(treatment);
  if (c.n < 50 || t.n < 50 || c.mean <= 0) return null;
  const lift = (t.mean - c.mean) / c.mean;
  const se = Math.sqrt(
    t.variance / (t.n * c.mean ** 2) + (t.mean ** 2 * c.variance) / (c.n * c.mean ** 4),
  );
  return { lift, up: se === 0 ? (lift === 0 ? 0.5 : Number(lift > 0)) : normalCdf(lift / se) };
}

/** Every simulated session per arm, and the readout Flagsmith should compute from them. */
function report(rows: SimRow[], log: (line: string) => void) {
  const ask = rows.filter((r) => r.variant === "ask");
  const auto = rows.filter((r) => r.variant === "auto");
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const pct = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`;
  log(`Simulated sessions: Ask ${ask.length}, Auto ${auto.length}. Expected Flagsmith readout:`);
  for (const [event, key] of METRICS) {
    const a = ask.map((r) => r[key]);
    const b = auto.map((r) => r[key]);
    const r = compare(a, b);
    const verdict = !r
      ? "too few sessions for a result"
      : event === "human_interruptions"
        ? `${pct(r.lift)}, ${Math.round((1 - r.up) * 100)}% chance Auto wins`
        : event === "critical_attempts"
          ? `${pct(r.lift)}, guardrail ${r.up < 0.95 ? "holds" : "trips"}`
          : pct(r.lift);
    log(`  ${event.padEnd(20)} ask ${mean(a).toFixed(2)}  auto ${mean(b).toFixed(2)}  ${verdict}`);
  }
}

async function main() {
  loadRootEnv();
  const [slug, ...args] = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const perArmAt = args.indexOf("--per-arm");
  const perArm = perArmAt >= 0 ? Number(args[perArmAt + 1]) : 60;
  if (!slug || slug.startsWith("--") || !Number.isInteger(perArm) || perArm < 1) {
    throw new Error("usage: simulate-autonomy.ts <org-slug> [--dry-run] [--per-arm 60]");
  }

  const [row] = await db
    .select({ org: schema.organization, connection: schema.flagsmithConnection })
    .from(schema.organization)
    .innerJoin(
      schema.flagsmithConnection,
      eq(schema.flagsmithConnection.organizationId, schema.organization.id),
    )
    .where(eq(schema.organization.slug, slug));
  const c = row?.connection;
  if (!row || !c?.projectId || !c.environmentKey || !c.serverKey || c.status !== "connected") {
    throw new Error(`${slug} has no connected Flagsmith project.`);
  }
  const orgId = row.org.id;
  const admin = new FlagsmithAdmin({
    apiUrl: c.apiUrl,
    adminKey: c.adminKey.startsWith("v1.") ? decryptSecret(c.adminKey) : c.adminKey,
    projectId: c.projectId,
    environmentKey: c.environmentKey,
  });
  const experiment = await findAutonomyExperiment(admin);
  if (experiment?.status !== "running") {
    throw new Error(`${slug}'s ${AUTONOMY.flag} experiment is ${experiment?.status ?? "missing"}.`);
  }
  console.log(
    `${dryRun ? "DRY RUN, nothing is written. " : ""}Simulated traffic for ${slug}: Flagsmith ${c.apiUrl}, project ${c.projectId}, environment ${c.environmentKey}, experiment #${experiment.id} "${experiment.name}".`,
  );

  // No timed flushes: events go out in one batch at the end, or not at all if a step fails.
  const flags = dryRun
    ? null
    : new LeashFlags({
        apiUrl: c.apiUrl,
        environmentKey: c.serverKey,
        eventsFlushIntervalMs: 3_600_000,
      });
  let preview = 0;
  const now = new Date();
  await simulate(
    {
      existing: async () =>
        (
          await db
            .select()
            .from(schema.agentSession)
            .where(
              and(
                eq(schema.agentSession.organizationId, orgId),
                like(schema.agentSession.id, SIM_IDS),
              ),
            )
        ).map((r) => ({
          ...r,
          sessionId: r.sessionId ?? "",
          variant: r.variant === "auto" ? "auto" : "ask",
        })),
      // A dry run can't ask Flagsmith (that records an exposure), so it alternates arms instead.
      arm: async (identity, traits) => {
        if (!flags) return preview++ % 2 ? "auto" : "ask";
        const arm = await flags.getExperimentArm(AUTONOMY.flag, identity, traits);
        return arm ? (arm.value === AUTONOMY.treatment ? "auto" : "ask") : null;
      },
      track: (event, identity) => flags?.trackEvent(event, identity),
      save: async (rows) => {
        if (!flags || rows.length === 0) return;
        await flags.flushEvents();
        await db
          .insert(schema.agentSession)
          .values(
            rows.map((r) => ({
              ...r,
              organizationId: orgId,
              firstSeenAt: now,
              lastSeenAt: now,
              completedAt: r.tasksCompleted ? now : null,
            })),
          )
          .onConflictDoNothing();
      },
    },
    perArm,
  );

  if (!flags) console.log("Dry run: nothing was written. Flagsmith picks the real split.");
  if (flags) {
    await flags.close();
    const refreshed = await refreshExperimentResults(admin, experiment.id);
    console.log(
      refreshed
        ? "Asked Flagsmith to recompute results; the Experiment page shows them within a minute."
        : "Flagsmith recomputed in the last 5 minutes; it will pick these up on the next refresh (the open Experiment page asks for one).",
    );
  }
  await closeDatabase();
}

if (import.meta.main) await main();
