#!/usr/bin/env bun
/**
 * leash: put every dangerous AI-agent power behind a Flagsmith switch. Run `leash help`.
 */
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
import { agents, hookNames, isHookName } from "./agents";
import { c } from "./ansi";
import { LEASH_REPO_ROOT, loadConfig } from "./config";
import { detectAgents, inUse } from "./detect";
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
import { type InstallResult, installClaudeCode, installers } from "./install";

interface Args {
  positionals: string[];
  flags: Record<string, string | true>;
}

const BOOLEAN_FLAGS = new Set(["global", "json", "help", "yes"]);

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

  leash hook <agent>                   the agent's pre-tool hook (JSON on stdin)
  leash install <agent> [--project <dir>]     agent: ${AGENTS}
  leash install detected [--project <dir>]    every agent this repo uses
  leash install claude-code --global          ~/.claude/settings.json
  leash install flagsmith-cli          Flagsmith CLI v2 into <leash>/.tools/bin
  leash detect [--project <dir>] [--json]     which agents this repo uses
  leash setup plan|apply|verify [--json] [--yes] [--flagsmith-project <id>] [--flagsmith-environment <key>]
  leash check "<command>" [--read <path>] [--write <path>] [--fetch <url>] [--json]
  leash kill [on|off] [--reason <text>] [--via flagsmith|gateway]
  leash grant <agentId> <capability> --minutes <n> [--by <name>]
  leash status

Risky calls wait for a human up to LEASH_APPROVAL_TIMEOUT_SECONDS; each agent's hook timeout
is set 30 s longer. Agents without an "ask" (Codex, Gemini, Cursor reads/writes, OpenCode) get
allow or deny once the human answers in the console.
Config: env (LEASH_GATEWAY_URL, LEASH_TOKEN, LEASH_APPROVAL_TIMEOUT_SECONDS, LEASH_AGENT_ID),
then .leash/config.json, then .env.local (project, then the leash repo), then ~/.leash/config.json.`;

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
  if (args.flags.json) await asJson({ findings: findings.map((f) => `${f.capability}:${f.severity}:${f.rule}`) });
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

async function cmdInstall(args: Args): Promise<number> {
  const target = args.positionals[0];
  if (target === "flagsmith-cli") {
    const r = installFlagsmithCli();
    await writeOut(r.ok ? `${c.green("✓")} ${r.stdout.split("\n").filter(Boolean).slice(-2, -1)[0] ?? r.stdout}` : r.stderr);
    return r.ok ? 0 : 1;
  }
  const project = resolve(flag(args, "project") ?? process.cwd());
  const config = loadConfig({ cwd: project });
  const options = {
    projectDir: project,
    bunPath: process.execPath,
    timeoutSeconds: config.approvalTimeoutSeconds + 30,
  };
  let results: InstallResult[];
  if (target === "claude-code" && args.flags.global) {
    results = [installClaudeCode({ ...options, settingsPath: join(homedir(), ".claude", "settings.json") })];
  } else if (isHookName(target)) {
    if (args.flags.global) throw new UsageError("--global is only for claude-code; use --project <dir>");
    results = [installers[target](options)];
  } else if (target === "detected") {
    const found = inUse(detectAgents(project));
    if (found.length === 0) {
      await writeOut(`${c.amber("•")} no agent config found in ${project}; name one: leash install <${AGENTS}>`);
      return 1;
    }
    results = found.map((a) => installers[a.agent](options));
  } else {
    throw new UsageError(`usage: leash install <${AGENTS}|detected|flagsmith-cli> [--project <dir>]`);
  }
  if (args.flags.json) await asJson(results.map((r) => ({ path: relative(project, r.path), changed: r.changed })));
  else await writeOut(printInstall(results, config));
  return 0;
}

async function cmdDetect(args: Args): Promise<number> {
  const project = resolve(flag(args, "project") ?? process.cwd());
  const found = detectAgents(project);
  if (args.flags.json) {
    await asJson(
      found
        .filter((a) => a.signals.length || a.onPath || a.leash)
        .map(({ agent, signals, onPath, leash }) => ({ agent, signals, onPath, leash })),
    );
    return 0;
  }
  const lines = [`${c.bold("agents")} in ${project}`];
  for (const a of found) {
    const used = a.signals.length > 0 || a.leash;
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
    ...(flag(args, "flagsmith-project") ? ["--project", flag(args, "flagsmith-project") as string] : []),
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
      return { name: `leash check '${t.command}'`, ok: found.length > 0 === t.risky, detail: found.map((f) => f.capability).join(",") || "ordinary" };
    });
    const passed = [...checks, ...leash].every((x) => x.ok);
    if (args.flags.json) {
      await asJson({
        ok: passed,
        checks: [...checks.map((x) => ({ check: x.name, ok: x.ok, got: x.detail })), ...leash.map((x) => ({ check: x.name, ok: x.ok, got: x.detail }))],
      });
    } else {
      const lines = checks.map((x) => `${x.ok ? c.green("✓") : c.red("✖")} ${x.name.padEnd(38)} ${c.dim(x.detail)}\n    ${c.gray(`$ ${x.display}`)}`);
      for (const x of leash) lines.push(`${x.ok ? c.green("✓") : c.red("✖")} ${x.name.padEnd(38)} ${c.dim(x.detail)}`);
      lines.push(passed ? c.green("all checks passed") : c.red("some checks failed"));
      await writeOut(lines.join("\n"));
    }
    return passed ? 0 : 1;
  }
  if (step !== "plan" && step !== "apply") throw new UsageError("usage: leash setup plan|apply|verify");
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
      if (plan.changes.length) lines.push(c.dim("Nothing has changed. After a human approves: leash setup apply --yes"));
      await writeOut(lines.join("\n"));
    }
    return step === "apply" && plan.changes.length > 0 ? 1 : 0;
  }
  const applied = applySetup(cli, plan);
  const ok = applied.every((a) => a.ok);
  if (args.flags.json) await asJson({ ok, applied: applied.map((a) => ({ summary: a.summary, ok: a.ok, ...(a.error ? { error: a.error } : {}) })) });
  else {
    const lines = applied.map((a) => `${a.ok ? c.green("✓") : c.red("✖")} ${a.summary}${a.error ? `\n    ${c.red(a.error)}` : ""}`);
    if (applied.length === 0) lines.push(c.green("nothing to apply — Flagsmith is set up"));
    await writeOut(lines.join("\n"));
  }
  return ok ? 0 : 1;
}

// ── gateway ──────────────────────────────────────────────────────────────────────────────────

function client() {
  const config = loadConfig();
  return { config, gateway: createGatewayClient({ url: config.gatewayUrl, token: config.token }) };
}

function killLine(state: KillSwitch, via: string): string {
  const label = state.on ? c.red(c.bold("ON — every risky agent action is refused")) : c.green("off");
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
      await writeOut(c.amber(`• Flagsmith CLI failed (${(error as Error).message.split("\n")[0]}); using the gateway`));
    }
  }
  const { gateway } = client();
  const state = want ? await gateway.setKill(want === "on", flag(args, "reason")) : await gateway.kill();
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
    await writeOut(c.amber(`note: ${capability} allows at most ${max} min; the gateway may cap it.`));
  const { config, gateway } = client();
  const by = flag(args, "by") ?? resolveAgent({ tool: "other", cwd: process.cwd(), config: {} }).owner;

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
    const grant = await gateway.createGrant({ agentId, capability, minutes, ...(by ? { by } : {}) });
    await writeOut(`${c.green("✓")} granted ${capability} to ${agentId} until ${grant.expiresAt} (${grant.id})`);
    return 0;
  } catch (error) {
    if (error instanceof GatewayError && error.kind === "http" && [404, 405].includes(error.status ?? 0)) {
      await writeOut(
        [
          `${c.amber("•")} no pending request from ${agentId} needs ${capability}, and ${config.gatewayUrl} has no direct grant route.`,
          c.dim("  Grants are created by approving a request: run this while the agent is waiting,"),
          c.dim("  or approve it in the console (Approvals)."),
        ].join("\n"),
      );
      return 1;
    }
    throw error;
  }
}

function flagsmithSection(cli: FlagsmithCli | undefined): string[] {
  if (!cli) return [`${c.bold("flagsmith")}    ${c.dim("CLI not installed (leash install flagsmith-cli)")}`];
  try {
    const flags = capFlags(cli);
    const where = cli.bin.startsWith(LEASH_REPO_ROOT) ? relative(LEASH_REPO_ROOT, cli.bin) : cli.bin;
    const lines = [
      `${c.bold("flagsmith")}    ${flags.length} cap_* flags ${c.dim(`via ${where} flag list --jq '…'`)}`,
    ];
    for (const f of flags) {
      const overrides = [f.segments && `${f.segments} segment`, f.identities && `${f.identities} identity`]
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
    const flags = cli ? (() => { try { return capFlags(cli); } catch { return null; } })() : null;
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
      out.push(`  ${c.green(g.id)}  ${g.agentId}  ${g.capability}  ${c.dim(`expires ${ago(g.expiresAt)}`)}`);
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
  if (!command || args.flags.help || command === "help") {
    await writeOut(USAGE);
    return command || args.flags.help ? 0 : 1;
  }
  switch (command) {
    case "hook": {
      const which = rest[0];
      if (!isHookName(which)) throw new UsageError(`usage: leash hook <${AGENTS}>`);
      const result = await runHook(which, await Bun.stdin.text());
      if (result.stderr) process.stderr.write(`${result.stderr}\n`);
      await writeOut(result.stdout);
      return result.exitCode;
    }
    case "install":
      return cmdInstall(sub);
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
