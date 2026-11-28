/**
 * The official Flagsmith CLI v2 (https://github.com/Flagsmith/flagsmith-cli), used where the
 * Flagsmith team would expect: flipping the kill switch, listing flags, provisioning and verifying.
 * Repo-local install: `leash install flagsmith-cli` puts it in `<leash>/.tools/bin` (gitignored).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { capabilities, capabilityIds, KILL_SWITCH_FLAG, type KillSwitch } from "@leash/core";
import { LEASH_REPO_ROOT, nearest, parseEnvFile } from "./config";

export const FLAGSMITH_CLI_VERSION = "v2.0.0";
export const TOOLS_BIN = join(LEASH_REPO_ROOT, ".tools", "bin");
export const TRUSTED_SEGMENT = "trusted-agents";
export const AUTONOMY_FLAG = "autonomy_prod_db_read";

export interface CliResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
  /** The command as a human would type it (credentials stay in the environment). */
  display: string;
}

export interface FlagsmithCli {
  bin: string;
  /** Extra global flags, e.g. `--project 7`. */
  scope: string[];
  run(args: string[]): CliResult;
}

/**
 * Self-hosted credentials are host-scoped: `http://localhost:8010` reads
 * `FLAGSMITH_API_KEY_localhost_8010` (hyphens doubled, `.` and `:` as `_`).
 */
export function apiKeyVar(apiUrl: string | undefined): string {
  if (!apiUrl) return "FLAGSMITH_API_KEY";
  const url = new URL(apiUrl);
  if (url.hostname === "api.flagsmith.com") return "FLAGSMITH_API_KEY";
  const host = `${url.hostname}${url.port ? `:${url.port}` : ""}`;
  return `FLAGSMITH_API_KEY_${host.replace(/-/g, "__").replace(/[.:]/g, "_")}`;
}

/**
 * The CLI's environment from what bootstrap wrote (`FLAGSMITH_API_URL`, `FLAGSMITH_ADMIN_KEY`,
 * `FLAGSMITH_ENVIRONMENT_KEY`, `FLAGSMITH_PROJECT_ID`). Without those, the CLI falls back to its
 * own `flagsmith login` / `flagsmith.json`.
 */
export function flagsmithEnv(cwd: string, env: Record<string, string | undefined> = process.env) {
  const files = [nearest(cwd, ".env.local"), join(LEASH_REPO_ROOT, ".env.local")].filter(
    (f): f is string => Boolean(f && existsSync(f)),
  );
  const fromFiles = Object.assign(
    {},
    ...files.reverse().map((f) => parseEnvFile(readFileSync(f, "utf8"), "FLAGSMITH_")),
  ) as Record<string, string>;
  const pick = (key: string) => env[key] ?? fromFiles[key];
  const apiUrl = pick("FLAGSMITH_API_URL");
  const out: Record<string, string> = { FLAGSMITH_NO_INPUT: "1" };
  if (apiUrl) out.FLAGSMITH_API_URL = apiUrl;
  const key = pick("FLAGSMITH_ADMIN_KEY") ?? pick("FLAGSMITH_API_KEY");
  if (key) out[apiKeyVar(apiUrl)] = key;
  const environment = pick("FLAGSMITH_ENVIRONMENT") ?? pick("FLAGSMITH_ENVIRONMENT_KEY");
  if (environment) out.FLAGSMITH_ENVIRONMENT = environment;
  const project = pick("FLAGSMITH_PROJECT") ?? pick("FLAGSMITH_PROJECT_ID");
  if (project) out.FLAGSMITH_PROJECT = project;
  return out;
}

const quote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

export function findFlagsmithCli(
  options: { cwd?: string; env?: Record<string, string | undefined>; scope?: string[] } = {},
): FlagsmithCli | undefined {
  const env = options.env ?? process.env;
  // LEASH_FLAGSMITH_CLI=off forces the gateway path; a path picks a specific binary.
  if (env.LEASH_FLAGSMITH_CLI === "off") return undefined;
  const candidates = [
    env.LEASH_FLAGSMITH_CLI,
    join(TOOLS_BIN, "flagsmith"),
    Bun.which("flagsmith"),
  ];
  const bin = candidates.find((c): c is string => Boolean(c && existsSync(c)));
  if (!bin) return undefined;
  const cliEnv = {
    ...(env as Record<string, string>),
    ...flagsmithEnv(options.cwd ?? process.cwd(), env),
  };
  const scope = options.scope ?? [];
  return {
    bin,
    scope,
    run(args) {
      const argv = [...args, ...scope];
      const p = Bun.spawnSync([bin, ...argv], {
        env: cliEnv,
        stdout: "pipe",
        stderr: "pipe",
        timeout: 30_000,
      });
      return {
        ok: p.exitCode === 0,
        code: p.exitCode ?? 1,
        stdout: p.stdout.toString().trim(),
        stderr: p.stderr.toString().trim(),
        display: `flagsmith ${argv.map(quote).join(" ")}`,
      };
    },
  };
}

/** Installs the pinned CLI with Flagsmith's own installer, into `.tools/bin` only. */
export function installFlagsmithCli(): CliResult {
  mkdirSync(TOOLS_BIN, { recursive: true });
  const ignore = join(LEASH_REPO_ROOT, ".tools", ".gitignore");
  if (!existsSync(ignore))
    writeFileSync(
      ignore,
      "# Repo-local tools (leash install flagsmith-cli). Never committed.\n*\n",
    );
  const script = `https://raw.githubusercontent.com/Flagsmith/flagsmith-cli/${FLAGSMITH_CLI_VERSION}/install.sh`;
  const shell = `curl -fsSL ${script} | sh -s -- --version ${FLAGSMITH_CLI_VERSION} --bin-dir ${quote(TOOLS_BIN)} --no-modify-path`;
  const p = Bun.spawnSync(["sh", "-c", shell], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: 120_000,
  });
  return {
    ok: p.exitCode === 0,
    code: p.exitCode ?? 1,
    stdout: p.stdout.toString().trim(),
    stderr: p.stderr.toString().trim(),
    display: shell,
  };
}

function fail(r: CliResult, what: string): never {
  throw new Error(`${what}: ${r.stderr || r.stdout || `exit ${r.code}`} (${r.display})`);
}

function jsonOf<T>(cli: FlagsmithCli, args: string[], what: string): T {
  const r = cli.run(args);
  if (!r.ok) fail(r, what);
  return JSON.parse(r.stdout) as T;
}

// ── kill switch ──────────────────────────────────────────────────────────────────────────────

export function getKill(cli: FlagsmithCli): KillSwitch {
  const s = jsonOf<{ on: boolean; reason: string | null }>(
    cli,
    ["flag", "get", KILL_SWITCH_FLAG, "--jq", "{on: .enabled, reason: .value}"],
    "read the kill switch",
  );
  return { on: s.on, ...(s.reason ? { reason: s.reason } : {}) };
}

/** Same convention as the gateway: the flag's value is the reason shown to agents. */
export function setKill(
  cli: FlagsmithCli,
  on: boolean,
  reason?: string,
): { kill: KillSwitch; display: string } {
  const value = on ? (reason ?? "Stopped from the leash CLI") : (reason ?? "");
  const r = cli.run([
    "flag",
    "update",
    KILL_SWITCH_FLAG,
    on ? "--enable" : "--disable",
    "--value",
    value,
    "--yes",
  ]);
  if (!r.ok) fail(r, "flip the kill switch");
  return { kill: { ...getKill(cli), changedAt: new Date().toISOString() }, display: r.display };
}

// ── flags ────────────────────────────────────────────────────────────────────────────────────

export interface CapFlag {
  flag: string;
  on: boolean;
  mode: string | null;
  segments: number;
  identities: number;
}

/** The cap_* flags, filtered by the CLI's own --jq so only a few hundred bytes come back. */
export const CAP_FLAGS_JQ =
  '[.[] | select(.feature | startswith("cap_")) | {flag: .feature, on: .enabled, mode: ((.value // "{}") | fromjson? | .mode), segments: .segment_overrides, identities: .identity_overrides}]';

export const capFlags = (cli: FlagsmithCli) =>
  jsonOf<CapFlag[]>(cli, ["flag", "list", "--jq", CAP_FLAGS_JQ], "list the cap_* flags");

// ── setup: plan → human approval → apply → verify ────────────────────────────────────────────

export interface Change {
  summary: string;
  argv: string[];
}

export interface SetupPlan {
  existing: string[];
  changes: (Change & { display: string })[];
  warnings: string[];
}

const capDescription = (id: (typeof capabilityIds)[number]) => {
  const c = capabilities[id];
  const off =
    c.defaultMode === "deny" ? "Off means Leash refuses." : "Off means Leash asks a human.";
  return `${c.label}: ${c.description} ${off} Severity: ${c.severity}.`;
};

export const TRUSTED_RULES = JSON.stringify({
  type: "ALL",
  rules: [
    {
      type: "ANY",
      conditions: [{ property: "trust", operator: "GREATER_THAN_INCLUSIVE", value: "2" }],
    },
  ],
});

const displayOf = (cli: FlagsmithCli, argv: string[]) =>
  `flagsmith ${[...argv, ...cli.scope].map(quote).join(" ")}`;

/** Reads what exists (four small --jq calls) and lists exactly what `apply` would run. */
export function planSetup(cli: FlagsmithCli): SetupPlan {
  const features = new Set(
    jsonOf<string[]>(cli, ["feature", "list", "--jq", "[.[].name]"], "list features"),
  );
  const segments = new Set(
    jsonOf<string[]>(cli, ["segment", "list", "--jq", "[.[].name]"], "list segments"),
  );
  const existing: string[] = [];
  const changes: Change[] = [];
  const warnings: string[] = [];

  for (const id of capabilityIds) {
    const c = capabilities[id];
    if (features.has(c.flag)) {
      existing.push(c.flag);
      continue;
    }
    changes.push({
      summary: `create ${c.flag} (off; when off Leash will ${c.defaultMode === "deny" ? "refuse" : "ask a human"})`,
      argv: [
        "feature",
        "create",
        c.flag,
        "--description",
        capDescription(id),
        "--value",
        JSON.stringify({ mode: c.defaultMode, maxGrantMinutes: c.maxGrantMinutes }),
        "--yes",
      ],
    });
  }

  if (features.has(KILL_SWITCH_FLAG)) {
    existing.push(KILL_SWITCH_FLAG);
    if (getKill(cli).on)
      warnings.push(`${KILL_SWITCH_FLAG} is ON right now: every risky agent action is refused.`);
  } else {
    changes.push({
      summary: `create ${KILL_SWITCH_FLAG} (off; ON stops every risky action by every agent)`,
      argv: [
        "feature",
        "create",
        KILL_SWITCH_FLAG,
        "--description",
        "ON stops every risky action by every agent. The value is the reason shown to agents.",
        "--value",
        "",
        "--yes",
      ],
    });
  }

  if (segments.has(TRUSTED_SEGMENT)) existing.push(`segment ${TRUSTED_SEGMENT}`);
  else {
    changes.push({
      summary: `create segment ${TRUSTED_SEGMENT} (agents whose trust trait is 2 or more)`,
      argv: [
        "segment",
        "create",
        TRUSTED_SEGMENT,
        "--rules",
        TRUSTED_RULES,
        "--description",
        "Agents whose trust trait is 2 or more.",
        "--yes",
      ],
    });
  }

  const readFlag = capabilities.prod_db_read.flag;
  const override =
    features.has(readFlag) && segments.has(TRUSTED_SEGMENT)
      ? cli.run(["flag", "get", readFlag, "--segment", TRUSTED_SEGMENT, "--jq", ".enabled"])
      : undefined;
  if (override?.ok && override.stdout === "true")
    existing.push(`${readFlag} on for ${TRUSTED_SEGMENT}`);
  else {
    changes.push({
      summary: `turn ${readFlag} on for segment ${TRUSTED_SEGMENT} (standing read-only prod access for trusted agents)`,
      argv: ["flag", "update", readFlag, "--enable", "--segment", TRUSTED_SEGMENT, "--yes"],
    });
  }

  const variants = features.has(AUTONOMY_FLAG)
    ? jsonOf<string[]>(
        cli,
        ["feature", "get", AUTONOMY_FLAG, "--jq", "[.variants[]?.key]"],
        "read variants",
      )
    : [];
  if (features.has(AUTONOMY_FLAG)) existing.push(AUTONOMY_FLAG);
  else {
    changes.push({
      summary: `create ${AUTONOMY_FLAG} (earned-autonomy experiment flag; control value "ask")`,
      argv: [
        "feature",
        "create",
        AUTONOMY_FLAG,
        "--enabled",
        "--value",
        "ask",
        "--description",
        "Earned-autonomy experiment arm per agent session: ask (control) keeps asking a human for prod_db_read; auto lets the session read production without asking.",
        "--yes",
      ],
    });
  }
  if (!variants.includes("auto")) {
    changes.push({
      summary: `add variant "auto" to ${AUTONOMY_FLAG} at 0% (the experiment sets the split)`,
      argv: [
        "feature",
        "variant",
        "add",
        AUTONOMY_FLAG,
        "--key",
        "auto",
        "--value",
        "auto",
        "--weight",
        "0",
        "--yes",
      ],
    });
  }

  return {
    existing,
    warnings,
    changes: changes.map((c) => ({ ...c, display: displayOf(cli, c.argv) })),
  };
}

export interface Applied {
  summary: string;
  display: string;
  ok: boolean;
  error?: string;
}

/** Runs the plan in order and stops at the first failure. */
export function applySetup(cli: FlagsmithCli, plan: SetupPlan): Applied[] {
  const out: Applied[] = [];
  for (const change of plan.changes) {
    const r = cli.run(change.argv);
    out.push({
      summary: change.summary,
      display: r.display,
      ok: r.ok,
      ...(r.ok ? {} : { error: r.stderr || r.stdout }),
    });
    if (!r.ok) break;
  }
  return out;
}

export interface Check {
  name: string;
  display: string;
  expected: "pass" | "fail" | "value";
  ok: boolean;
  detail: string;
}

/**
 * `flagsmith eval … --test` exits non-zero when a flag is off. Evaluations are transient (no
 * --persist), so nothing is written to Flagsmith.
 */
export function verifySetup(cli: FlagsmithCli, identity: string): Check[] {
  const read = capabilities.prod_db_read.flag;
  const cases: { name: string; argv: string[]; expected: Check["expected"] }[] = [
    {
      name: "prod writes are off by default",
      argv: ["eval", capabilities.prod_db_write.flag, "--identity", identity, "--test"],
      expected: "fail",
    },
    {
      name: "an untrusted agent can't read prod",
      argv: ["eval", read, "--identity", identity, "--trait", "trust=0", "--test"],
      expected: "fail",
    },
    {
      name: `${TRUSTED_SEGMENT} (trust ≥ 2) reads prod`,
      argv: ["eval", read, "--identity", identity, "--trait", "trust=2", "--test"],
      expected: "pass",
    },
    {
      name: "the kill switch is off",
      argv: ["eval", KILL_SWITCH_FLAG, "--test"],
      expected: "fail",
    },
    {
      name: "earned-autonomy arm for this agent",
      argv: ["eval", AUTONOMY_FLAG, "--identity", identity, "--jq", ".value"],
      expected: "value",
    },
  ];
  return cases.map((c) => {
    const r = cli.run(c.argv);
    // A disabled flag fails `--test` with "<flag> is disabled"; any other error is a real problem.
    const disabled = r.code !== 0 && /is disabled/.test(r.stderr);
    const ok = c.expected === "fail" ? disabled : r.ok;
    const reason = /^Reason\s+(.+)$/m.exec(r.stdout)?.[1]?.trim();
    const detail =
      c.expected === "value"
        ? r.ok
          ? r.stdout.replace(/"/g, "")
          : (r.stderr.split("\n")[0] ?? "")
        : `${r.ok ? "on" : disabled ? "off" : (r.stderr.split("\n")[0] ?? "error")}${reason ? ` (${reason})` : ""}`;
    return { name: c.name, display: r.display, expected: c.expected, ok, detail };
  });
}
