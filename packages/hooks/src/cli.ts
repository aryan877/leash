#!/usr/bin/env bun
/**
 * leash: put every dangerous AI-agent power behind a Flagsmith switch.
 *
 *   leash hook claude-code               Claude Code PreToolUse hook (stdin → stdout)
 *   leash hook opencode                  backend for the OpenCode plugin
 *   leash install claude-code [--project <dir>] [--global]
 *   leash install opencode [--project <dir>]
 *   leash check "<command>" [--read <path>] [--write <path>] [--fetch <url>] [--json]
 *   leash kill [on|off] [--reason <text>]
 *   leash grant <agentId> <capability> --minutes <n> [--by <name>]
 *   leash status
 */
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  type ActionInput,
  CapabilityIdSchema,
  capabilities,
  classify,
  type Finding,
} from "@leash/core";
import { c } from "./ansi";
import { loadConfig } from "./config";
import { createGatewayClient, GatewayError } from "./gateway-client";
import { runClaudeCodeHook, runOpenCodeHook } from "./hook";
import { resolveAgent } from "./identity";
import { installClaudeCode, installOpenCode } from "./install";

interface Args {
  positionals: string[];
  flags: Record<string, string | true>;
}

const BOOLEAN_FLAGS = new Set(["global", "json", "help"]);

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

const USAGE = `${c.bold("leash")} — every dangerous agent power behind a Flagsmith switch

  leash hook claude-code               Claude Code PreToolUse hook (reads JSON on stdin)
  leash hook opencode                  backend for the OpenCode plugin
  leash install claude-code [--project <dir>] [--global]
  leash install opencode [--project <dir>]
  leash check "<command>"              classify locally and print findings
        [--read <path>] [--write <path>] [--fetch <url>] [--json]
  leash kill [on|off] [--reason <text>]
  leash grant <agentId> <capability> --minutes <n> [--by <name>]
  leash status                         gateway health, kill switch, approvals, grants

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
  if (args.flags.json) await writeOut(JSON.stringify({ action, findings }, null, 2));
  else await writeOut(printFindings(findings));
  return 0;
}

async function cmdInstall(args: Args): Promise<number> {
  const target = args.positionals[0];
  const project = resolve(flag(args, "project") ?? process.cwd());
  const config = loadConfig({ cwd: project });
  let result: ReturnType<typeof installClaudeCode>;
  if (target === "claude-code") {
    const settingsPath = args.flags.global
      ? join(homedir(), ".claude", "settings.json")
      : join(project, ".claude", "settings.json");
    result = installClaudeCode({
      settingsPath,
      bunPath: process.execPath,
      timeoutSeconds: config.approvalTimeoutSeconds + 30,
    });
  } else if (target === "opencode") {
    result = installOpenCode({ projectDir: project, bunPath: process.execPath });
  } else {
    throw new UsageError("usage: leash install claude-code|opencode [--project <dir>] [--global]");
  }
  const mark = result.changed ? c.green("✓") : c.dim("•");
  const lines = result.notes.map((n) => `${mark} ${n}`);
  lines.push(
    c.dim(
      `  gateway ${config.gatewayUrl} · token ${config.token ? "set" : c.amber("not set (LEASH_TOKEN)")} · approvals wait ${config.approvalTimeoutSeconds}s`,
    ),
  );
  if (result.changed && target === "claude-code")
    lines.push(
      c.dim("  Claude Code picks up settings changes on its own; /hooks shows the entry."),
    );
  if (result.changed && target === "opencode")
    lines.push(c.dim("  Restart OpenCode to load the plugin."));
  await writeOut(lines.join("\n"));
  return 0;
}

function client() {
  const config = loadConfig();
  return { config, gateway: createGatewayClient({ url: config.gatewayUrl, token: config.token }) };
}

async function cmdKill(args: Args): Promise<number> {
  const { gateway } = client();
  const want = args.positionals[0];
  if (want && want !== "on" && want !== "off")
    throw new UsageError("usage: leash kill [on|off] [--reason <text>]");
  const state = want
    ? await gateway.setKill(want === "on", flag(args, "reason"))
    : await gateway.kill();
  const label = state.on
    ? c.red(c.bold("ON — every risky agent action is refused"))
    : c.green("off");
  await writeOut(
    `kill switch ${label}${state.reason ? c.dim(` · ${state.reason}`) : ""}${state.changedAt ? c.dim(` · changed ${ago(state.changedAt)}`) : ""}`,
  );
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

async function cmdStatus(): Promise<number> {
  const { config, gateway } = client();
  const out: string[] = [];
  const settled = await Promise.allSettled([
    gateway.health(),
    gateway.kill(),
    gateway.approvals("pending"),
    gateway.grants(true),
  ]);
  const [health, kill, approvals, grants] = settled;
  if (health.status === "rejected") {
    out.push(
      `${c.bold("gateway")}      ${config.gatewayUrl}  ${c.red(`✖ down — ${(health.reason as Error).message}`)}`,
    );
    out.push(c.dim("  While it's down, hooks deny critical actions and ask about high ones."));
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
      if (which !== "claude-code" && which !== "opencode")
        throw new UsageError("usage: leash hook claude-code|opencode");
      const stdin = await Bun.stdin.text();
      const result =
        which === "claude-code" ? await runClaudeCodeHook(stdin) : await runOpenCodeHook(stdin);
      if (result.stderr) process.stderr.write(`${result.stderr}\n`);
      await writeOut(result.stdout);
      return result.exitCode;
    }
    case "install":
      return cmdInstall(sub);
    case "check":
      return cmdCheck(sub);
    case "kill":
      return cmdKill(sub);
    case "grant":
      return cmdGrant(sub);
    case "status":
      return cmdStatus();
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
        // A crash inside the hook must not let the call through silently: exit 2 blocks it.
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
