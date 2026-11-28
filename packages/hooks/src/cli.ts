#!/usr/bin/env bun
/**
 * leash: put every dangerous AI-agent power behind a Flagsmith switch. Run `leash help`.
 */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import {
  type ActionInput,
  CapabilityIdSchema,
  capabilities,
  classify,
  type Finding,
  type KillSwitch,
} from "@leash/core";
import { activityOff, flush, spoolDir } from "./activity";
import { agents, type HookName, hookNames, isHookName } from "./agents";
import { c } from "./ansi";
import {
  COMPILED,
  LEASH_REPO_ROOT,
  type LeashConfig,
  leashHome,
  loadConfig,
  samePath,
  VERSION,
} from "./config";
import { detectAgents, detectUserAgents, inUse, onMachine } from "./detect";
import {
  applySetup,
  CAP_FLAGS_JQ,
  capFlags,
  type FlagsmithCli,
  findFlagsmithCli,
  getKill,
  installFlagsmithCli,
  planSetup,
  setKill,
  verifySetup,
} from "./flagsmith-cli";
import { createGatewayClient, GatewayError } from "./gateway-client";
import { runHook } from "./hook";
import { resolveAgent, shortHostname } from "./identity";
import {
  CLI_PATH,
  capturesPrompts,
  configPath,
  hookCommand,
  type InstallResult,
  installedCommand,
  installers,
  launcher,
  uninstall,
  userConfigPath,
} from "./install";

interface Args {
  positionals: string[];
  flags: Record<string, string | true>;
}

const BOOLEAN_FLAGS = new Set([
  "global",
  "json",
  "help",
  "yes",
  "version",
  "quiet",
  "capture-prompts",
]);

export function parseArgs(argv: string[]): Args {
  const positionals: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "-h") {
      flags.help = true;
    } else if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = arg.slice(2, eq === -1 ? undefined : eq);
      if (eq !== -1) flags[name] = arg.slice(eq + 1);
      else if (BOOLEAN_FLAGS.has(name)) flags[name] = true;
      else {
        const value = argv[i + 1];
        if (value === undefined || value.startsWith("--")) flags[name] = true;
        else {
          flags[name] = value;
          i++;
        }
      }
    } else positionals.push(arg);
  }
  return { positionals, flags };
}

const AGENTS = hookNames.join("|");
const USAGE = `${c.bold("leash")} — every dangerous agent power behind a Flagsmith switch

  leash hook <agent> [--event <name>]  the agent's hook (JSON on stdin); --event: lifecycle hooks
  leash install <agent>... [--project <dir>] [--capture-prompts]  agent: ${AGENTS}
  leash install <agent> --global              user-level config, e.g. ~/.claude/settings.json
  leash install detected [--global | --project <dir>]   every agent this machine (or repo) uses
  leash uninstall [--agent <agent|all>] [--global | --project <dir>]   only Leash's own entries
  leash install flagsmith-cli          Flagsmith CLI v2 into <leash>/.tools/bin
  leash detect [--global | --project <dir>] [--json]   which agents are used, and hooked
  leash doctor [--project <dir>] [--json]     gateway, token, hooks per agent
  leash whoami [--json]                which organisation this token belongs to
  leash flush [--json]                 send the spooled session activity now (~/.leash/spool)
  leash version
  leash setup plan|apply|verify [--json] [--yes] [--flagsmith-project <id>] [--flagsmith-environment <key>]
  leash check "<command>" [--read <path>] [--write <path>] [--fetch <url>] [--json]
  leash kill [on|off] [--reason <text>] [--via flagsmith|gateway]
  leash grant <agentId> <capability> --minutes <n> [--by <name>]
  leash status

Risky calls wait for a human up to LEASH_APPROVAL_TIMEOUT_SECONDS; each agent's hook timeout
is set 30 s longer. Agents without an "ask" (Codex, Gemini, Cursor reads/writes, OpenCode) get
allow or deny once the human answers in the console.
Config: env (LEASH_GATEWAY_URL, LEASH_TOKEN, LEASH_APP_URL, LEASH_APPROVAL_TIMEOUT_SECONDS,
LEASH_AGENT_ID), then the project's .leash/config.json (never the gateway, token or agent id),
then ~/.leash/config.json (written by the installer), then, running from source only, .env.local
(the project's, then the leash repo's).
Session timeline: ordinary calls Leash allows locally, plus session start/end, are spooled to
~/.leash/spool and sent to the gateway in the background (the agent never waits). Prompts are sent
only if you install with --capture-prompts (up to 2,000 chars each). LEASH_ACTIVITY=off stops it all.`;

class UsageError extends Error {}

const flag = (args: Args, name: string): string | undefined => {
  const v = args.flags[name];
  return typeof v === "string" ? v : undefined;
};

async function writeOut(text: string) {
  if (text) await Bun.write(Bun.stdout, text.endsWith("\n") ? text : `${text}\n`);
}

const asJson = (value: unknown) => writeOut(JSON.stringify(value));

function ago(iso: string | undefined): string {
  if (!iso) return "";
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  const abs = Math.abs(s);
  const span =
    abs < 60 ? `${abs}s` : abs < 3600 ? `${Math.round(abs / 60)}m` : `${Math.round(abs / 3600)}h`;
  return s >= 0 ? `${span} ago` : `in ${span}`;
}

const severity = (f: Finding) =>
  (f.severity === "critical" ? c.red : c.amber)(f.severity.padEnd(8));

function printFindings(findings: Finding[]): string {
  if (findings.length === 0) {
    return `${c.green("✓ ordinary work")} ${c.dim("— no risky capability. Leash allows it instantly, with no network call.")}`;
  }
  const lines = [
    `${c.red("✖")} ${c.bold(`${findings.length} finding${findings.length === 1 ? "" : "s"}`)} ${c.dim("— the hook would ask the gateway before this runs")}`,
  ];
  for (const f of findings) {
    const cap = capabilities[f.capability];
    lines.push(`  ${c.bold(f.capability.padEnd(18))} ${severity(f)}  ${f.summary}`);
    lines.push(`  ${" ".repeat(18)} ${c.dim(`rule ${f.rule} · evidence ${f.evidence}`)}`);
    lines.push(
      `  ${" ".repeat(18)} ${c.dim(`flag ${cap.flag} · when off: ${cap.defaultMode} · max grant ${cap.maxGrantMinutes} min`)}`,
    );
  }
  return lines.join("\n");
}

async function cmdCheck(args: Args): Promise<number> {
  const cwd = process.cwd();
  let action: ActionInput;
  const read = flag(args, "read");
  const write = flag(args, "write");
  const url = flag(args, "fetch");
  if (read) action = { kind: "file_read", toolName: "Read", path: resolve(cwd, read), cwd };
  else if (write)
    action = { kind: "file_write", toolName: "Write", path: resolve(cwd, write), cwd };
  else if (url) action = { kind: "http", toolName: "WebFetch", url, method: "GET", cwd };
  else {
    const command = args.positionals.join(" ").trim();
    if (!command) throw new UsageError('usage: leash check "<command>"');
    action = { kind: "shell", toolName: "Bash", command, cwd };
  }
  const findings = classify(action);
  if (args.flags.json)
    await asJson({ findings: findings.map((f) => `${f.capability}:${f.severity}:${f.rule}`) });
  else await writeOut(printFindings(findings));
  return 0;
}

// ── install / detect ─────────────────────────────────────────────────────────────────────────

function printInstall(results: InstallResult[], config: ReturnType<typeof loadConfig>): string {
  const lines: string[] = [];
  for (const r of results) {
    const [head = "", ...extra] = r.notes;
    lines.push(`${r.changed ? c.green("✓") : c.dim("•")} ${head}`);
    for (const note of extra) lines.push(c.dim(`  ${note}`));
  }
  lines.push(
    c.dim(
      `  gateway ${config.gatewayUrl} · token ${config.token ? "set" : c.amber("not set (LEASH_TOKEN)")} · a risky call waits up to ${config.approvalTimeoutSeconds}s for a human`,
    ),
  );
  return lines.join("\n");
}

/** Where install/uninstall/detect act: the user's own config (--global) or a project's. */
function scopeOf(args: Args) {
  const projectFlag = flag(args, "project");
  if (args.flags.global && projectFlag)
    throw new UsageError("use --global or --project <dir>, not both");
  const project = resolve(projectFlag ?? process.cwd());
  const home = args.flags.global ? homedir() : undefined;
  const pathOf = (agent: HookName) =>
    home ? userConfigPath(agent, home) : configPath(agent, project);
  return { project, home, pathOf, where: home ? "this machine (user-level)" : project };
}

async function cmdInstall(args: Args): Promise<number> {
  const target = args.positionals[0];
  if (target === "flagsmith-cli") {
    const r = installFlagsmithCli();
    await writeOut(
      r.ok
        ? `${c.green("✓")} ${r.stdout.split("\n").filter(Boolean).slice(-2, -1)[0] ?? r.stdout}`
        : r.stderr,
    );
    return r.ok ? 0 : 1;
  }
  const { project, home, where } = scopeOf(args);
  const config = loadConfig({ cwd: project });
  const options = {
    projectDir: project,
    ...launcher(),
    timeoutSeconds: config.approvalTimeoutSeconds + 30,
    ...(home ? { home } : {}),
    capturePrompts: Boolean(args.flags["capture-prompts"]),
  };
  let installed: HookName[];
  if (isHookName(target)) {
    const named = args.positionals.filter(isHookName);
    if (named.length !== args.positionals.length) {
      throw new UsageError(`usage: leash install <${AGENTS}>... [--global | --project <dir>]`);
    }
    installed = [...new Set(named)];
  } else if (target === "detected") {
    installed = (home ? onMachine(detectUserAgents(home)) : inUse(detectAgents(project))).map(
      (a) => a.agent,
    );
    if (installed.length === 0) {
      await writeOut(
        `${c.amber("•")} no agent found on ${where}; name one: leash install <${AGENTS}>${home ? " --global" : ""}`,
      );
      return 1;
    }
  } else {
    throw new UsageError(
      `usage: leash install <${AGENTS}|detected|flagsmith-cli> [--global | --project <dir>]`,
    );
  }
  const results = installed.map((agent) => installers[agent](options));
  if (args.flags.json) {
    await asJson(
      results.map((r, i) => ({
        agent: installed[i],
        path: home ? r.path : relative(project, r.path),
        changed: r.changed,
      })),
    );
  } else await writeOut(printInstall(results, config));
  return 0;
}

async function cmdUninstall(args: Args): Promise<number> {
  const named = flag(args, "agent") ?? args.positionals[0] ?? "all";
  if (named !== "all" && !isHookName(named)) {
    throw new UsageError(
      `usage: leash uninstall [--agent <${AGENTS}|all>] [--global | --project <dir>]`,
    );
  }
  // Without --project, undo what the installer did: the user-level hooks.
  const scope = scopeOf(
    flag(args, "project") ? args : { ...args, flags: { ...args.flags, global: true } },
  );
  const which: HookName[] = named === "all" ? [...hookNames] : [named];
  const results = which.map((agent) => ({ agent, ...uninstall(agent, scope.pathOf(agent)) }));
  if (args.flags.json) {
    await asJson(results.map((r) => ({ agent: r.agent, path: r.path, changed: r.changed })));
    return 0;
  }
  const removed = results.filter((r) => r.changed);
  const lines = removed.map(
    (r) => `${c.green("✓")} ${agents[r.agent].label.padEnd(12)} ${r.notes[0]}`,
  );
  if (removed.length === 0)
    lines.push(`${c.dim("•")} no Leash hooks on ${scope.where}; nothing changed`);
  else if (removed.length < results.length && named === "all") {
    lines.push(
      c.dim(
        `  no Leash hook for ${results
          .filter((r) => !r.changed)
          .map((r) => agents[r.agent].label)
          .join(", ")}`,
      ),
    );
  }
  if (COMPILED && removed.length > 0 && !flag(args, "project")) {
    lines.push(
      c.dim(
        `  The binary and token stay in ${leashHome()}; rm -rf ${leashHome()} removes them too.`,
      ),
    );
  }
  await writeOut(lines.join("\n"));
  return 0;
}

async function cmdDetect(args: Args): Promise<number> {
  const { project, home, where } = scopeOf(args);
  const found = home ? detectUserAgents(home) : detectAgents(project);
  if (args.flags.json) {
    await asJson(
      found
        .filter((a) => a.signals.length || a.onPath || a.leash)
        .map(({ agent, signals, onPath, leash }) => ({ agent, signals, onPath, leash })),
    );
    return 0;
  }
  const lines = [`${c.bold("agents")} on ${where}`];
  for (const a of found) {
    const used = a.signals.length > 0 || a.leash || (home !== undefined && a.onPath);
    lines.push(
      `  ${(used ? c.bold : c.dim)(agents[a.agent].label.padEnd(12))} ${a.leash ? c.green("on a Leash") : used ? c.amber("not hooked") : c.dim("not used")}  ${c.dim([...a.signals, a.onPath ? "CLI on PATH" : ""].filter(Boolean).join(", "))}`,
    );
  }
  await writeOut(lines.join("\n"));
  return 0;
}

// ── Flagsmith (official CLI) ─────────────────────────────────────────────────────────────────

function flagsmith(args: Args): FlagsmithCli | undefined {
  const scope = [
    ...(flag(args, "flagsmith-project")
      ? ["--project", flag(args, "flagsmith-project") as string]
      : []),
    ...(flag(args, "flagsmith-environment")
      ? ["--environment", flag(args, "flagsmith-environment") as string]
      : []),
  ];
  return findFlagsmithCli({ scope });
}

const NO_CLI = "the Flagsmith CLI isn't installed. Run: leash install flagsmith-cli";

async function cmdSetup(args: Args): Promise<number> {
  const step = args.positionals[0];
  const cli = flagsmith(args);
  if (!cli) throw new Error(NO_CLI);
  if (step === "verify") {
    const identity = `leash-setup-check@${shortHostname()}`;
    const checks = verifySetup(cli, identity);
    const leash = [
      { command: 'psql "$PROD_DATABASE_URL" -c "drop table payments"', risky: true },
      { command: "git status", risky: false },
    ].map((t) => {
      const found = classify({ kind: "shell", toolName: "Bash", command: t.command });
      return {
        name: `leash check '${t.command}'`,
        ok: found.length > 0 === t.risky,
        detail: found.map((f) => f.capability).join(",") || "ordinary",
      };
    });
    const passed = [...checks, ...leash].every((x) => x.ok);
    if (args.flags.json) {
      await asJson({
        ok: passed,
        checks: [
          ...checks.map((x) => ({ check: x.name, ok: x.ok, got: x.detail })),
          ...leash.map((x) => ({ check: x.name, ok: x.ok, got: x.detail })),
        ],
      });
    } else {
      const lines = checks.map(
        (x) =>
          `${x.ok ? c.green("✓") : c.red("✖")} ${x.name.padEnd(38)} ${c.dim(x.detail)}\n    ${c.gray(`$ ${x.display}`)}`,
      );
      for (const x of leash)
        lines.push(`${x.ok ? c.green("✓") : c.red("✖")} ${x.name.padEnd(38)} ${c.dim(x.detail)}`);
      lines.push(passed ? c.green("all checks passed") : c.red("some checks failed"));
      await writeOut(lines.join("\n"));
    }
    return passed ? 0 : 1;
  }
  if (step !== "plan" && step !== "apply")
    throw new UsageError("usage: leash setup plan|apply|verify");
  const plan = planSetup(cli);
  const caps = plan.existing.filter((e) => e.startsWith("cap_")).length;
  const others = plan.existing.filter((e) => !e.startsWith("cap_"));
  if (step === "plan" || !args.flags.yes) {
    if (args.flags.json) {
      await asJson({
        existing: [`${caps} cap_* flags`, ...others],
        changes: plan.changes.map((ch) => ({ summary: ch.summary, command: ch.display })),
        warnings: plan.warnings,
      });
    } else {
      const lines = [
        `${c.bold("already there")}  ${caps} cap_* flags${others.length ? `, ${others.join(", ")}` : ""}`,
        `${c.bold("changes")}        ${plan.changes.length === 0 ? c.green("none — Flagsmith is set up") : plan.changes.length}`,
      ];
      plan.changes.forEach((ch, i) => {
        lines.push(`  ${i + 1}. ${ch.summary}`, `     ${c.gray(`$ ${ch.display}`)}`);
      });
      for (const w of plan.warnings) lines.push(c.amber(`! ${w}`));
      if (plan.changes.length)
        lines.push(c.dim("Nothing has changed. After a human approves: leash setup apply --yes"));
      await writeOut(lines.join("\n"));
    }
    return step === "apply" && plan.changes.length > 0 ? 1 : 0;
  }
  const applied = applySetup(cli, plan);
  const ok = applied.every((a) => a.ok);
  if (args.flags.json)
    await asJson({
      ok,
      applied: applied.map((a) => ({
        summary: a.summary,
        ok: a.ok,
        ...(a.error ? { error: a.error } : {}),
      })),
    });
  else {
    const lines = applied.map(
      (a) =>
        `${a.ok ? c.green("✓") : c.red("✖")} ${a.summary}${a.error ? `\n    ${c.red(a.error)}` : ""}`,
    );
    if (applied.length === 0) lines.push(c.green("nothing to apply — Flagsmith is set up"));
    await writeOut(lines.join("\n"));
  }
  return ok ? 0 : 1;
}

// ── gateway ──────────────────────────────────────────────────────────────────────────────────

function client(cwd?: string) {
  const config = loadConfig(cwd ? { cwd } : {});
  return { config, gateway: createGatewayClient({ url: config.gatewayUrl, token: config.token }) };
}

const tokenHint = (token: string | undefined) => (token ? `${token.slice(0, 10)}…` : "not set");

/** whoami, with the failure said in plain words: no token, gateway unreachable, or token refused. */
async function identify(config: LeashConfig, gateway: ReturnType<typeof createGatewayClient>) {
  if (!config.token) {
    return {
      ok: false as const,
      error:
        "no agent token: run the installer from the console (Agent tokens), or set LEASH_TOKEN",
    };
  }
  try {
    return { ok: true as const, me: await gateway.whoami() };
  } catch (error) {
    const e = error as GatewayError;
    const tokens = config.appUrl ? ` Create a new one in the console: ${config.appUrl}` : "";
    const error_ =
      e.kind === "unreachable" || e.kind === "timeout"
        ? `can't reach the Leash gateway at ${config.gatewayUrl} (${e.message}). Is it running, and is that the right URL?`
        : e.status === 401
          ? `the gateway at ${config.gatewayUrl} doesn't accept token ${tokenHint(config.token)}: it's unknown or revoked.${tokens}`
          : e.status === 404
            ? `the gateway at ${config.gatewayUrl} has no /v1/whoami; it's older than this leash (${VERSION}).`
            : `the gateway at ${config.gatewayUrl} answered: ${e.message}`;
    return { ok: false as const, error: error_, status: e.status };
  }
}

async function cmdWhoami(args: Args): Promise<number> {
  const { config, gateway } = client();
  const who = await identify(config, gateway);
  if (args.flags.json) {
    await asJson(who.ok ? { ...who.me, gatewayUrl: config.gatewayUrl } : { error: who.error });
    return who.ok ? 0 : 1;
  }
  if (!who.ok) {
    process.stderr.write(`${c.red("leash:")} ${who.error}\n`);
    return 1;
  }
  const { organization: org, token } = who.me;
  await writeOut(
    `${c.bold(org.name)} ${c.dim(`(${org.slug})`)} · token “${token.name}” ${c.dim(`${token.prefix}…`)} · ${c.dim(config.gatewayUrl)}`,
  );
  return 0;
}

/** What's waiting in the activity spool, for doctor. */
function spoolStatus() {
  const dir = spoolDir();
  let waiting = 0;
  let backoff = false;
  try {
    for (const name of readdirSync(dir)) {
      if (name === "flush.lock") {
        backoff = Date.now() - statSync(join(dir, name)).mtimeMs < 30_000;
      } else if (name.endsWith(".jsonl")) {
        waiting += readFileSync(join(dir, name), "utf8").split("\n").filter(Boolean).length;
      }
    }
  } catch {
    // No spool yet.
  }
  return { dir, waiting, backoff, off: activityOff(process.env) };
}

/**
 * `leash flush`: sends the spooled activity. Hooks start it detached with --quiet (it lingers a
 * moment for late lines); by hand it takes over a dead flusher's lock and reports what happened.
 */
async function cmdFlush(args: Args): Promise<number> {
  const background = Boolean(args.flags.quiet);
  const result = await flush({ force: !background, linger: background });
  if (background) return 0;
  if (args.flags.json) {
    await asJson(result);
    return result.kept > 0 ? 1 : 0;
  }
  if (result.busy) {
    await writeOut(`${c.dim("•")} another leash flush is running; it will send what's spooled`);
    return 0;
  }
  const parts = [
    `${result.sent} sent${result.requests ? ` in ${result.requests} request${result.requests === 1 ? "" : "s"}` : ""}`,
    ...(result.kept ? [c.amber(`${result.kept} kept for later`)] : []),
    ...(result.dropped ? [c.dim(`${result.dropped} dropped`)] : []),
  ];
  await writeOut(
    `${result.kept ? c.amber("•") : c.green("✓")} activity: ${parts.join(" · ")}${result.error ? c.dim(` (${result.error})`) : ""}`,
  );
  return result.kept > 0 ? 1 : 0;
}

/** Hooks per agent, user-level and (when given or not the home folder) the project's. */
function hookReport(project: string | undefined) {
  const expected = launcher();
  const rows: {
    agent: HookName;
    scope: "user" | "project";
    path: string;
    command?: string;
    current: boolean;
    prompts: boolean;
  }[] = [];
  for (const agent of hookNames) {
    const user = userConfigPath(agent, homedir());
    const local = project ? configPath(agent, project) : undefined;
    const scopes: ["user" | "project", string][] = [["user", user]];
    if (local && !samePath(local, user)) scopes.push(["project", local]);
    for (const [scope, path] of scopes) {
      const command = installedCommand(agent, path);
      const want = hookCommand(agent, expected.bunPath, expected.cliPath);
      const current = command === want;
      const prompts = capturesPrompts(agent, path);
      rows.push({ agent, scope, path, ...(command ? { command } : {}), current, prompts });
    }
  }
  return rows;
}

async function cmdDoctor(args: Args): Promise<number> {
  const projectFlag = flag(args, "project");
  const project = projectFlag
    ? resolve(projectFlag)
    : samePath(process.cwd(), homedir())
      ? undefined
      : process.cwd();
  const { config, gateway } = client(project);
  const [health, who] = await Promise.all([
    gateway.health().then(
      (h) => ({ ok: true as const, h }),
      (error: GatewayError) => ({ ok: false as const, error: error.message }),
    ),
    identify(config, gateway),
  ]);
  const hooks = hookReport(project);
  const spooled = spoolStatus();
  const hooked = hooks.filter((h) => h.command);
  const hookedAgents = new Set(hooked.map((h) => h.agent)).size;
  const ok = health.ok && who.ok && hooked.length > 0;
  if (args.flags.json) {
    await asJson({
      ok,
      version: VERSION,
      binary: COMPILED ? process.execPath : null,
      gatewayUrl: config.gatewayUrl,
      sources: config.sources,
      gateway: health.ok ? health.h : { ok: false, error: health.error },
      whoami: who.ok ? who.me : { error: who.error },
      hooks,
      activity: spooled,
    });
    return ok ? 0 : 1;
  }
  const mark = (good: boolean) => (good ? c.green("✓") : c.red("✖"));
  const homes = [homedir(), realpathSync(homedir())];
  const tidy = (p: string) => {
    const home = homes.find((h) => p.startsWith(`${h}/`));
    return home ? `~${p.slice(home.length)}` : p;
  };
  const lines = [
    `${c.dim("•")} ${"leash".padEnd(9)} ${VERSION} ${c.dim(COMPILED ? tidy(process.execPath) : `from source, ${tidy(CLI_PATH)}`)}`,
    `${c.dim("•")} ${"config".padEnd(9)} ${config.sources.map(tidy).join(c.dim(" > ")) || c.amber("none (defaults)")}`,
    `${mark(health.ok)} ${"gateway".padEnd(9)} ${config.gatewayUrl} ${
      health.ok
        ? `${c.green("up")} ${c.dim("· flagsmith")} ${health.h.flagsmith ? c.green("✓") : c.amber("unreachable")}`
        : c.red(`down: ${health.error}`)
    }`,
    `${mark(who.ok)} ${"token".padEnd(9)} ${
      who.ok
        ? `${c.bold(who.me.organization.name)} ${c.dim(`(${who.me.organization.slug}) · “${who.me.token.name}” ${who.me.token.prefix}…`)}`
        : c.red(who.error)
    }`,
    `${mark(hooked.length > 0)} ${"hooks".padEnd(9)} ${hooked.length > 0 ? `${hookedAgents} agent${hookedAgents === 1 ? "" : "s"} on a Leash` : c.red("none installed: leash install <agent> --global")}`,
    `${c.dim("•")} ${"activity".padEnd(9)} ${
      spooled.off
        ? c.dim("off (LEASH_ACTIVITY=off)")
        : `${spooled.waiting} waiting to send ${c.dim(`· ${tidy(spooled.dir)}${spooled.backoff ? " · backing off after a failed send; leash flush retries now" : ""}`)}`
    }`,
  ];
  for (const h of hooks) {
    if (!h.command && h.scope === "project") continue;
    const state = !h.command
      ? c.dim("not installed")
      : h.current
        ? c.green("on a Leash")
        : c.amber(
            `runs ${h.command.replace(/ hook \S+$/, "")}; re-run leash install ${h.agent}${h.scope === "user" ? " --global" : ""}`,
          );
    const prompts = h.prompts ? c.amber(" · prompts captured") : "";
    lines.push(
      `    ${agents[h.agent].label.padEnd(12)} ${h.scope.padEnd(7)} ${state}${prompts}  ${c.dim(tidy(h.path))}`,
    );
  }
  await writeOut(lines.join("\n"));
  return ok ? 0 : 1;
}

function killLine(state: KillSwitch, via: string): string {
  const label = state.on
    ? c.red(c.bold("ON — every risky agent action is refused"))
    : c.green("off");
  return `kill switch ${label}${state.reason ? c.dim(` · ${state.reason}`) : ""}${state.changedAt ? c.dim(` · changed ${ago(state.changedAt)}`) : ""} ${c.dim(`(${via})`)}`;
}

/** Flips `leash_kill_switch` in Flagsmith with the official CLI when it's there; else via the gateway. */
async function cmdKill(args: Args): Promise<number> {
  const want = args.positionals[0];
  if (want && want !== "on" && want !== "off")
    throw new UsageError("usage: leash kill [on|off] [--reason <text>] [--via flagsmith|gateway]");
  const via = flag(args, "via");
  const cli = via === "gateway" ? undefined : flagsmith(args);
  if (via === "flagsmith" && !cli) throw new Error(NO_CLI);
  if (cli) {
    try {
      if (!want) {
        await writeOut(killLine(getKill(cli), "Flagsmith CLI"));
        return 0;
      }
      const { kill, display } = setKill(cli, want === "on", flag(args, "reason"));
      await writeOut(`${killLine(kill, "Flagsmith CLI")}\n${c.gray(`  $ ${display}`)}`);
      return 0;
    } catch (error) {
      if (via === "flagsmith") throw error;
      await writeOut(
        c.amber(
          `• Flagsmith CLI failed (${(error as Error).message.split("\n")[0]}); using the gateway`,
        ),
      );
    }
  }
  const { gateway } = client();
  const state = want
    ? await gateway.setKill(want === "on", flag(args, "reason"))
    : await gateway.kill();
  await writeOut(killLine(state, "gateway"));
  return 0;
}

async function cmdGrant(args: Args): Promise<number> {
  const [agentId, capRaw] = args.positionals;
  const minutes = Number(flag(args, "minutes"));
  const cap = CapabilityIdSchema.safeParse(capRaw);
  if (!agentId || !cap.success || !Number.isInteger(minutes) || minutes <= 0) {
    throw new UsageError("usage: leash grant <agentId> <capability> --minutes <n>");
  }
  const capability = cap.data;
  const max = capabilities[capability].maxGrantMinutes;
  if (minutes > max)
    await writeOut(
      c.amber(`note: ${capability} allows at most ${max} min; the gateway may cap it.`),
    );
  const { config, gateway } = client();
  const by =
    flag(args, "by") ?? resolveAgent({ tool: "other", cwd: process.cwd(), config: {} }).owner;

  // Grants are made by approving a waiting request (POST /v1/approvals/:id).
  const pending = await gateway.approvals("pending");
  const match = pending.find(
    (a) => a.agent.id === agentId && a.findings.some((f) => f.capability === capability),
  );
  if (match) {
    const answered = await gateway.answerApproval(match.id, {
      decision: "approve",
      minutes,
      ...(by ? { by } : {}),
    });
    await writeOut(
      `${c.green("✓")} approved ${c.bold(match.id)}: ${capability} for ${agentId}, ${answered.grantMinutes ?? minutes} min ${c.dim(`(by ${answered.decidedBy ?? by ?? "you"})`)}`,
    );
    return 0;
  }
  try {
    const grant = await gateway.createGrant({
      agentId,
      capability,
      minutes,
      ...(by ? { by } : {}),
    });
    await writeOut(
      `${c.green("✓")} granted ${capability} to ${agentId} until ${grant.expiresAt} (${grant.id})`,
    );
    return 0;
  } catch (error) {
    if (
      error instanceof GatewayError &&
      error.kind === "http" &&
      [404, 405].includes(error.status ?? 0)
    ) {
      await writeOut(
        [
          `${c.amber("•")} no pending request from ${agentId} needs ${capability}, and ${config.gatewayUrl} has no direct grant route.`,
          c.dim(
            "  Grants are created by approving a request: run this while the agent is waiting,",
          ),
          c.dim("  or approve it in the console (Approvals)."),
        ].join("\n"),
      );
      return 1;
    }
    throw error;
  }
}

function flagsmithSection(cli: FlagsmithCli | undefined): string[] {
  if (!cli)
    return [
      `${c.bold("flagsmith")}    ${c.dim("CLI not installed (leash install flagsmith-cli)")}`,
    ];
  try {
    const flags = capFlags(cli);
    const where = cli.bin.startsWith(LEASH_REPO_ROOT)
      ? relative(LEASH_REPO_ROOT, cli.bin)
      : cli.bin;
    const lines = [
      `${c.bold("flagsmith")}    ${flags.length} cap_* flags ${c.dim(`via ${where} flag list --jq '…'`)}`,
    ];
    for (const f of flags) {
      const overrides = [
        f.segments && `${f.segments} segment`,
        f.identities && `${f.identities} identity`,
      ]
        .filter(Boolean)
        .join(", ");
      lines.push(
        `  ${f.flag.padEnd(24)} ${f.on ? c.green("on ") : c.dim("off")}  ${(f.mode ?? "").padEnd(4)}  ${c.dim(overrides ? `overrides: ${overrides}` : "")}`,
      );
    }
    return lines;
  } catch (error) {
    return [`${c.bold("flagsmith")}    ${c.red((error as Error).message.split("\n")[0] ?? "")}`];
  }
}

async function cmdStatus(args: Args): Promise<number> {
  const { config, gateway } = client();
  const cli = flagsmith(args);
  if (args.flags.json) {
    const [health, kill] = await Promise.allSettled([gateway.health(), gateway.kill()]);
    const flags = cli
      ? (() => {
          try {
            return capFlags(cli);
          } catch {
            return null;
          }
        })()
      : null;
    await asJson({
      gateway: health.status === "fulfilled" ? health.value : { ok: false },
      kill: kill.status === "fulfilled" ? kill.value : null,
      capFlags: flags,
      capFlagsJq: CAP_FLAGS_JQ,
    });
    return health.status === "fulfilled" ? 0 : 1;
  }
  const out: string[] = [];
  const [health, kill, approvals, grants] = await Promise.allSettled([
    gateway.health(),
    gateway.kill(),
    gateway.approvals("pending"),
    gateway.grants(true),
  ]);
  if (health.status === "rejected") {
    out.push(
      `${c.bold("gateway")}      ${config.gatewayUrl}  ${c.red(`✖ down — ${(health.reason as Error).message}`)}`,
    );
    out.push(c.dim("  While it's down, hooks deny critical actions and ask about high ones."));
    out.push(...flagsmithSection(cli));
    await writeOut(out.join("\n"));
    return 1;
  }
  out.push(
    `${c.bold("gateway")}      ${config.gatewayUrl}  ${health.value.ok ? c.green("✓ up") : c.red("✖ not ok")} ${c.dim("·")} flagsmith ${health.value.flagsmith ? c.green("✓") : c.red("✖ unreachable")}`,
  );
  if (kill.status === "fulfilled") {
    out.push(
      `${c.bold("kill switch")}  ${kill.value.on ? c.red(c.bold("ON")) : c.green("off")}${kill.value.reason ? c.dim(` · ${kill.value.reason}`) : ""}`,
    );
  }
  if (approvals.status === "fulfilled") {
    out.push(
      `${c.bold("pending")}      ${approvals.value.length} approval${approvals.value.length === 1 ? "" : "s"}`,
    );
    for (const a of approvals.value) {
      const what = a.action.command ?? a.action.path ?? a.action.url ?? a.action.toolName;
      out.push(
        `  ${c.amber(a.id)}  ${a.agent.id}  ${a.findings.map((f) => f.capability).join(",")}  ${c.dim(ago(a.createdAt))}  ${c.dim(what.slice(0, 70))}`,
      );
    }
  } else out.push(`${c.bold("pending")}      ${c.red((approvals.reason as Error).message)}`);
  if (grants.status === "fulfilled") {
    out.push(`${c.bold("grants")}       ${grants.value.length} active`);
    for (const g of grants.value) {
      out.push(
        `  ${c.green(g.id)}  ${g.agentId}  ${g.capability}  ${c.dim(`expires ${ago(g.expiresAt)}`)}`,
      );
    }
  } else out.push(`${c.bold("grants")}       ${c.red((grants.reason as Error).message)}`);
  out.push(...flagsmithSection(cli));
  await writeOut(out.join("\n"));
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const [command, ...rest] = args.positionals;
  const sub: Args = { positionals: rest, flags: args.flags };
  if (command === "version" || args.flags.version) {
    await writeOut(`leash ${VERSION}${COMPILED ? "" : " (from source)"}`);
    return 0;
  }
  if (!command || args.flags.help || command === "help") {
    await writeOut(USAGE);
    return command || args.flags.help ? 0 : 1;
  }
  switch (command) {
    case "hook": {
      const which = rest[0];
      if (!isHookName(which))
        throw new UsageError(`usage: leash hook <${AGENTS}> [--event <name>]`);
      const event = flag(sub, "event");
      let result: Awaited<ReturnType<typeof runHook>>;
      try {
        result = await runHook(which, await Bun.stdin.text(), {}, event);
      } catch (error) {
        // A lifecycle hook only reports, so it must never block a session or a prompt.
        if (event) return 0;
        throw error;
      }
      if (result.stderr) process.stderr.write(`${result.stderr}\n`);
      await writeOut(result.stdout);
      return result.exitCode;
    }
    case "flush":
      return cmdFlush(sub);
    case "install":
      return cmdInstall(sub);
    case "uninstall":
      return cmdUninstall(sub);
    case "doctor":
      return cmdDoctor(sub);
    case "whoami":
      return cmdWhoami(sub);
    case "detect":
      return cmdDetect(sub);
    case "setup":
      return cmdSetup(sub);
    case "check":
      return cmdCheck(sub);
    case "kill":
      return cmdKill(sub);
    case "grant":
      return cmdGrant(sub);
    case "status":
      return cmdStatus(sub);
    default:
      throw new UsageError(`unknown command "${command}"\n\n${USAGE}`);
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  main(argv).then(
    (code) => process.exit(code),
    (error) => {
      if (argv[0] === "hook") {
        // A crash inside the hook must not let the call through silently: exit 2 blocks it in
        // Claude Code, Codex, Gemini and Copilot; Cursor's failClosed and the OpenCode plugin block too.
        process.stderr.write(
          `Leash hook failed (${(error as Error)?.message ?? error}), so it blocked this call.\n`,
        );
        process.exit(2);
      }
      const message =
        error instanceof GatewayError ? `gateway: ${error.message}` : (error as Error)?.message;
      process.stderr.write(`${c.red("leash:")} ${message ?? error}\n`);
      process.exit(error instanceof UsageError ? 2 : 1);
    },
  );
}
