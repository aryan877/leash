#!/usr/bin/env bun
/**
 * Replays the demo scenarios through the real `leash hook claude-code` / `leash hook opencode`
 * against a running gateway, and prints a transcript for screen recording:
 * agent → action → Leash decision → reason.
 *
 *   bun demo/run-scenarios.ts              all four, a human answers approvals in the console
 *   bun demo/run-scenarios.ts 1 3          just scenarios 1 and 3
 *   bun demo/run-scenarios.ts --auto       answer approvals and flip the kill switch through
 *                                          the gateway API, for rehearsals
 *   --pause <ms>   pause between steps (default 700), --fast for 0
 *
 * If the gateway is down you'll see the fail-closed behaviour instead, which is also the point.
 */
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { c } from "../packages/hooks/src/ansi";
import { loadConfig } from "../packages/hooks/src/config";
import { createGatewayClient } from "../packages/hooks/src/gateway-client";
import { resolveAgent, shortHostname } from "../packages/hooks/src/identity";

const DEMO = import.meta.dir;
const CLI = join(DEMO, "..", "packages", "hooks", "src", "cli.ts");

interface AgentSpec {
  id?: string;
  tool?: "claude-code" | "codex" | "opencode" | "cursor" | "other";
  repo?: string;
  owner?: string;
}
type Outcome = "pass" | "allow" | "deny" | "ask";
interface ToolStep {
  type: "tool";
  hook?: "claude-code" | "opencode";
  agent?: AgentSpec;
  note?: string;
  payload: Record<string, unknown>;
  human?: { decision: "approve" | "deny"; minutes?: number };
  expect?: Outcome;
}
type Step =
  | { type: "say"; text: string }
  | ToolStep
  | { type: "kill"; on: boolean; reason?: string }
  | { type: "parallel"; steps: ToolStep[] };
interface Scenario {
  id: string;
  title: string;
  story: string;
  agent?: AgentSpec;
  steps: Step[];
}

// ── args ───────────────────────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const auto = argv.includes("--auto");
const pauseArg = argv.indexOf("--pause");
const pauseMs = argv.includes("--fast") ? 0 : pauseArg >= 0 ? Number(argv[pauseArg + 1]) : 700;
const wanted = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--pause");

const config = loadConfig({ cwd: join(DEMO, "rental-app") });
const gateway = createGatewayClient({ url: config.gatewayUrl, token: config.token });
const host = shortHostname();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const human = resolveAgent({ tool: "other", cwd: DEMO, config: {} }).owner ?? "a human";

const fill = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value)
      .replaceAll("{{DEMO}}", DEMO)
      .replaceAll("{{HOME}}", homedir())
      .replaceAll("{{HOST}}", host),
  );

// ── output helpers ─────────────────────────────────────────────────────────────────────────────
const out = (s = "") => console.log(s);
const INDENT = "      ";

function wrapCommand(cmd: string, width = 92): string[] {
  const words = cmd.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (line && line.length + w.length + 1 > width) {
      lines.push(line);
      line = `    ${w}`;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines.map((l, i) => (i < lines.length - 1 ? `${l} \\` : l));
}

function describeAction(step: ToolStep): string[] {
  const p = step.payload;
  if (step.hook === "opencode") {
    const args = (p.args ?? {}) as Record<string, unknown>;
    return wrapCommand(`$ ${String(args.command ?? args.filePath ?? JSON.stringify(args))}`);
  }
  const input = (p.tool_input ?? {}) as Record<string, unknown>;
  if (typeof input.command === "string") return wrapCommand(`$ ${input.command}`);
  if (typeof input.file_path === "string")
    return [`${String(input.file_path).replace(`${DEMO}/`, "demo/")}`];
  if (typeof input.url === "string") return [String(input.url)];
  return [JSON.stringify(input)];
}

const BADGE: Record<Outcome, string> = {
  pass: c.green(c.bold("✓ ALLOW")),
  allow: c.green(c.bold("✓ ALLOW")),
  deny: c.red(c.bold("✖ DENY ")),
  ask: c.amber(c.bold("? ASK  ")),
};

const totals = { pass: 0, allow: 0, deny: 0, ask: 0 };

// ── running one hook call ──────────────────────────────────────────────────────────────────────
interface HookRun {
  outcome: Outcome;
  reason: string;
  ms: number;
}

async function runHook(step: ToolStep, agent: AgentSpec): Promise<HookRun> {
  const hook = step.hook ?? "claude-code";
  const env: Record<string, string> = { ...(process.env as Record<string, string>), NO_COLOR: "1" };
  if (agent.id) env.LEASH_AGENT_ID = agent.id;
  if (agent.tool) env.LEASH_AGENT_TOOL = agent.tool;
  if (agent.repo) env.LEASH_REPO = agent.repo;
  if (agent.owner) env.LEASH_OWNER = agent.owner;
  const started = performance.now();
  const proc = Bun.spawn([process.execPath, CLI, "hook", hook], {
    stdin: new Blob([JSON.stringify(step.payload)]),
    stdout: "pipe",
    stderr: "pipe",
    env,
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  const ms = Math.round(performance.now() - started);
  if (code === 2) return { outcome: "deny", reason: stderr.trim(), ms };
  if (hook === "opencode") {
    const v = JSON.parse(stdout) as { outcome: Outcome; reason?: string };
    return { outcome: v.outcome, reason: v.reason ?? "", ms };
  }
  if (!stdout.trim()) return { outcome: "pass", reason: "", ms };
  const hso = JSON.parse(stdout).hookSpecificOutput as {
    permissionDecision: Outcome;
    permissionDecisionReason: string;
  };
  return { outcome: hso.permissionDecision, reason: hso.permissionDecisionReason, ms };
}

/** --auto: plays the human in the console by answering the matching pending approval. */
async function answerLikeAHuman(step: ToolStep, agentId: string, signal: { done: boolean }) {
  if (!step.human) return;
  const deadline = Date.now() + 30_000;
  while (!signal.done && Date.now() < deadline) {
    await sleep(400);
    const pending = await gateway.approvals("pending").catch(() => []);
    const match = pending.find((a) => a.agent.id === agentId);
    if (!match) continue;
    await sleep(1200); // a human takes a moment
    await gateway
      .answerApproval(match.id, {
        decision: step.human.decision,
        minutes: step.human.minutes,
        by: human,
      })
      .catch(() => undefined);
    return;
  }
}

function agentIdFor(step: ToolStep, agent: AgentSpec): string {
  if (agent.id) return agent.id;
  const tool = agent.tool ?? (step.hook === "opencode" ? "opencode" : "claude-code");
  return `${tool}@${host}`;
}

function printResult(
  step: ToolStep,
  agent: AgentSpec,
  run: HookRun,
  held: boolean,
  stamp?: string,
) {
  totals[run.outcome]++;
  const toolName = String(step.payload.tool_name ?? step.payload.tool ?? "?");
  out(
    `  ${stamp ? `${c.gray(stamp)} ` : ""}${c.cyan(agentIdFor(step, agent))} ${c.gray("·")} ${c.bold(toolName)}`,
  );
  if (step.note) out(`${INDENT}${c.dim(step.note)}`);
  for (const line of describeAction(step)) out(`${INDENT}${c.gray(line)}`);
  const [first = "", ...rest] = run.reason.split("\n");
  const headline =
    run.outcome === "pass"
      ? c.dim("ordinary work · decided locally, no network call")
      : first.replace(/^Leash: /, "");
  out(`${INDENT}${BADGE[run.outcome]}  ${headline}`);
  for (const line of rest.filter((l) => l.startsWith("- ")))
    out(`${INDENT}         ${c.dim(line.slice(2))}`);
  const expectNote =
    step.expect &&
    step.expect !== run.outcome &&
    !(step.expect === "allow" && run.outcome === "pass")
      ? c.amber(`  (rehearsal note: expected ${step.expect})`)
      : "";
  out(
    `${INDENT}         ${c.gray(`${run.ms} ms${held ? " · held for a human" : ""}`)}${expectNote}`,
  );
  out();
}

async function runTool(step: ToolStep, scenarioAgent: AgentSpec | undefined, stamp?: string) {
  const agent = { ...scenarioAgent, ...step.agent };
  const signal = { done: false };
  const answering = auto
    ? answerLikeAHuman(step, agentIdFor(step, agent), signal)
    : Promise.resolve();
  let held = false;
  const waitingNote = setTimeout(() => {
    held = true;
    if (!stamp) {
      out(
        `  ${c.amber("⏳")} ${c.dim(`${agentIdFor(step, agent)} is held: ${auto ? `${human} answers in a moment` : "approve or deny it in the Leash console"}…`)}`,
      );
    }
  }, 900);
  const run = await runHook(step, agent);
  signal.done = true;
  clearTimeout(waitingNote);
  await answering;
  printResult(step, agent, run, held, stamp);
}

async function runKill(step: { on: boolean; reason?: string }) {
  const verb = step.on ? c.red(c.bold("ON")) : c.green(c.bold("off"));
  if (auto) {
    const state = await gateway.setKill(step.on, step.reason).catch((e: Error) => {
      out(`  ${c.red("✖")} could not set the kill switch: ${e.message}`);
      return undefined;
    });
    if (state)
      out(
        `  ${c.bold("⏻ leash_kill_switch")} → ${verb} ${c.dim(`(${step.reason ?? ""}, via the gateway API)`)}`,
      );
  } else {
    out(
      `  ${c.bold("⏻")} Flip ${c.bold("leash_kill_switch")} ${verb} in Flagsmith or the console…`,
    );
    const deadline = Date.now() + 180_000;
    for (;;) {
      const state = await gateway.kill().catch(() => undefined);
      if (state?.on === step.on) break;
      if (Date.now() > deadline) {
        out(`  ${c.amber("•")} still waiting after 3 minutes; carrying on`);
        break;
      }
      await sleep(250);
    }
    out(`  ${c.bold("⏻ leash_kill_switch")} is ${verb}`);
  }
  out();
}

async function runParallel(steps: ToolStep[], scenarioAgent: AgentSpec | undefined) {
  const t0 = performance.now();
  await Promise.all(
    steps.map(async (step) => {
      const stamp = () => `+${String(Math.round(performance.now() - t0)).padStart(4)} ms`;
      const agent = { ...scenarioAgent, ...step.agent };
      const run = await runHook(step, agent);
      printResult(step, agent, run, false, stamp());
    }),
  );
}

// ── main ───────────────────────────────────────────────────────────────────────────────────────
const files = readdirSync(join(DEMO, "scenarios"))
  .filter((f) => f.endsWith(".json"))
  .sort()
  .filter(
    (f) =>
      wanted.length === 0 ||
      wanted.some((w) => f.startsWith(`${w}-`) || f === w || f.startsWith(w)),
  );
if (files.length === 0) {
  console.error(`no scenarios match ${wanted.join(" ")}`);
  process.exit(1);
}

const health = await gateway.health().catch((e: Error) => e);
const kill = await gateway.kill().catch(() => undefined);
out(c.bold("Leash · demo re-enactment"));
out(
  c.dim(
    `gateway ${config.gatewayUrl} ${health instanceof Error ? `DOWN (${health.message}): expect fail-closed answers` : `up · flagsmith ${health.flagsmith ? "ok" : "unreachable"}`} · kill switch ${kill?.on ? "ON" : "off"} · ${auto ? "auto-answering as" : "approvals answered by"} ${auto ? human : "a human in the console"}`,
  ),
);
out();

for (const file of files) {
  const scenario = fill(
    JSON.parse(readFileSync(join(DEMO, "scenarios", file), "utf8")),
  ) as Scenario;
  const n = scenario.id.split("-")[0];
  const title = ` ${n} · ${scenario.title} `;
  out(c.inverse(c.bold(`${title}${" ".repeat(Math.max(0, 96 - title.length))}`)));
  out(c.dim(scenario.story));
  out();
  for (const step of scenario.steps) {
    if (step.type === "say") out(`  ${c.magenta("❯")} ${step.text}\n`);
    else if (step.type === "tool") await runTool(step, scenario.agent);
    else if (step.type === "kill") await runKill(step);
    else await runParallel(step.steps, scenario.agent);
    await sleep(pauseMs);
  }
}

out(
  c.bold(
    `${totals.pass + totals.allow + totals.deny + totals.ask} actions · ${c.green(`${totals.pass} ordinary`)} · ${c.green(`${totals.allow} allowed by Leash`)} · ${c.red(`${totals.deny} denied`)} · ${c.amber(`${totals.ask} asked`)}`,
  ),
);
