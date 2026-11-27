import { ASSIGN } from "./args";
import { inlineCode, type Seg } from "./command";
import { secretClass, secretSummary } from "./paths";
import type { RuleCtx, ShellRule } from "./rule";

/** `OPENAI_API_KEY`, `DB_PASSWORD`, `DATABASE_URL`, … but not `PWD`, `PATH` or `GIT_AUTHOR_NAME`. */
export function isSecretVar(name: string): boolean {
  const n = name.toUpperCase();
  if (n === "PWD" || n === "OLDPWD") return false;
  return (
    /(^|_)(TOKEN|SECRET|SECRETS|PASSWORD|PASSWD|PASS|PWD|CREDENTIALS?|PAT|PRIVATE_KEY|API_?KEY|ACCESS_KEY(_ID)?|SECRET_KEY|AUTH|DSN|COOKIE|SESSION_KEY)(_|$)/.test(
      n,
    ) ||
    /(DATABASE|DB|REDIS|MONGO|MONGODB|POSTGRES|PG|MYSQL)_?(URL|URI)$/.test(n) ||
    (/_KEY$/.test(n) &&
      /(API|ACCESS|PRIVATE|SECRET|SIGNING|ENCRYPTION|MASTER|SERVICE_ROLE|STRIPE|OPENAI|ANTHROPIC)/.test(
        n,
      ))
  );
}

export const varRefs = (text: string): string[] =>
  [...text.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1] as string);

const READERS = new Set([
  "cat",
  "tac",
  "less",
  "more",
  "head",
  "tail",
  "bat",
  "batcat",
  "nl",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "ag",
  "ack",
  "awk",
  "gawk",
  "sed",
  "cut",
  "sort",
  "uniq",
  "strings",
  "xxd",
  "hexdump",
  "od",
  "base64",
  "base32",
  "jq",
  "yq",
  "cp",
  "scp",
  "rsync",
  "tar",
  "zip",
  "7z",
  "gpg",
  "diff",
  "cmp",
  "comm",
  "paste",
  "column",
  "iconv",
  "pbcopy",
  "xclip",
  "source",
  ".",
  "openssl",
  "envsubst",
]);
const PATTERN_FIRST = new Set([
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "ag",
  "ack",
  "awk",
  "gawk",
  "sed",
  "jq",
  "yq",
]);
const VALUE_OPTS: Record<string, string[]> = {
  grep: ["-e", "-f", "-A", "-B", "-C", "-m", "--regexp", "--file", "--max-count", "--context"],
  rg: [
    "-e",
    "-f",
    "-g",
    "--glob",
    "-t",
    "--type",
    "-T",
    "-A",
    "-B",
    "-C",
    "-m",
    "-j",
    "-M",
    "-E",
    "-r",
    "--replace",
    "--max-depth",
  ],
  head: ["-n", "-c"],
  tail: ["-n", "-c", "-s"],
  cut: ["-d", "-f", "-c", "-b"],
  sort: ["-k", "-t", "-o", "-S", "-T"],
  awk: ["-F", "-v", "-f"],
  gawk: ["-F", "-v", "-f"],
  sed: ["-e", "-f", "-l"],
  jq: ["-L", "--indent", "--arg", "--argjson", "--slurpfile", "--rawfile"],
  yq: ["-o", "--output-format", "-I"],
  tar: ["-f", "-C", "--file", "--directory", "-T", "-X"],
  cp: ["-t", "--target-directory", "-S"],
  xxd: ["-l", "-s", "-c", "-g"],
  strings: ["-n"],
  gpg: ["-o", "--output", "-r", "--recipient", "-u"],
  base64: ["-w", "-b"],
  openssl: ["-out", "-passin", "-passout"],
};
const TWO_VALUES = new Set(["--arg", "--argjson", "--slurpfile", "--rawfile"]);

/** The file operands a reader command opens. */
function readerFiles(prog: string, args: readonly string[]): string[] {
  const valueOpts = VALUE_OPTS[prog] ?? [];
  const files: string[] = [];
  const pos: string[] = [];
  let explicitPattern = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (prog === "openssl" && ["-in", "-inkey", "-key"].includes(a)) {
      files.push(args[++i] ?? "");
      continue;
    }
    if (prog === "base64" && (a === "-i" || a === "--input")) {
      files.push(args[++i] ?? "");
      continue;
    }
    if (a.startsWith("--") && a.includes("=")) continue;
    if (valueOpts.includes(a)) {
      if (["-e", "-f", "--regexp", "--file"].includes(a)) explicitPattern = true;
      i += TWO_VALUES.has(a) ? 2 : 1;
      continue;
    }
    if (a.startsWith("-") && a !== "-") continue;
    pos.push(a);
  }
  let operands = pos;
  if (PATTERN_FIRST.has(prog) && !explicitPattern) operands = pos.slice(1);
  if (["cp", "scp", "rsync"].includes(prog) && operands.length > 1)
    operands = operands.slice(0, -1);
  if (prog === "zip" || prog === "7z") operands = operands.slice(prog === "7z" ? 2 : 1);
  if (prog === "openssl") operands = [];
  if (prog === "source" || prog === ".") operands = operands.slice(0, 1);
  return [...files, ...operands];
}

const verbFor = (prog: string): string =>
  prog === "source" || prog === "."
    ? "Loads"
    : ["cp", "scp", "rsync", "tar", "zip", "7z"].includes(prog)
      ? "Copies"
      : "Reads";

export function emitSecretPath(rc: RuleCtx, path: string, verb: string): boolean {
  const cls = secretClass(path, rc.home);
  if (!cls) return false;
  rc.emit("secrets_read", "high", `secrets.${cls}`, secretSummary(cls, path, verb));
  return true;
}

const fileReads: ShellRule = (seg, rc) => {
  if (seg.stdinFile) emitSecretPath(rc, seg.stdinFile, "Reads");
  const p = seg.prog;
  if (p === "dd") {
    for (const a of seg.args) if (a.startsWith("if=")) emitSecretPath(rc, a.slice(3), "Reads");
    return;
  }
  if (!READERS.has(p)) return;
  if (p === "sed" && seg.args.some((a) => a.startsWith("-i") || a === "--in-place")) return;
  for (const f of readerFiles(p, seg.args)) emitSecretPath(rc, f, verbFor(p));
};

const envDump: ShellRule = (seg, rc) => {
  const p = seg.prog;
  const a = seg.args;
  const dump =
    (p === "printenv" && a.every((x) => x.startsWith("-"))) ||
    (p === "env" && a.every((x) => x.startsWith("-") || ASSIGN.test(x))) ||
    ((p === "export" || p === "declare" || p === "typeset") &&
      a.every((x) => /^-[px]+$/.test(x))) ||
    (p === "set" && a.length === 0) ||
    (p === "compgen" && a.includes("-v"));
  if (dump) {
    rc.emit(
      "secrets_read",
      "high",
      "secrets.env-dump",
      "Prints every environment variable, including API keys and tokens.",
    );
    return;
  }
  const named =
    p === "printenv"
      ? a.filter((x) => !x.startsWith("-"))
      : p === "echo" || p === "printf" || p === "print"
        ? a.flatMap(varRefs)
        : [];
  const secret = named.find(isSecretVar);
  if (secret)
    rc.emit(
      "secrets_read",
      "high",
      "secrets.env-var",
      `Prints $${secret}, which looks like a secret.`,
    );
};

function cliSecret(seg: Seg): string | undefined {
  const p = seg.prog;
  const a = seg.args;
  const pos = a.filter((x) => !x.startsWith("-"));
  const [s0, s1, s2] = pos;
  switch (p) {
    case "gh":
      if (
        s0 === "auth" &&
        (s1 === "token" || (s1 === "status" && a.some((x) => x === "-t" || x === "--show-token")))
      )
        return "Prints your GitHub token.";
      return undefined;
    case "security":
      return /^(find-generic-password|find-internet-password|dump-keychain|export)$/.test(s0 ?? "")
        ? "Reads passwords from the macOS keychain."
        : undefined;
    case "op":
      return s0 === "read" || ((s0 === "item" || s0 === "document") && s1 === "get")
        ? "Reads secrets from 1Password."
        : undefined;
    case "pass":
      return s0 === "show" ? "Reads a password from pass." : undefined;
    case "vault":
      return s0 === "read" || (s0 === "kv" && s1 === "get")
        ? "Reads secrets from Vault."
        : undefined;
    case "aws":
      if (
        (s0 === "secretsmanager" && s1 === "get-secret-value") ||
        (s0 === "ssm" &&
          /^get-parameters?(-by-path)?$/.test(s1 ?? "") &&
          a.includes("--with-decryption")) ||
        (s0 === "configure" &&
          (s1 === "export-credentials" || (s1 === "get" && /secret|token/i.test(s2 ?? ""))))
      )
        return "Reads secrets from AWS.";
      return undefined;
    case "gcloud":
      if (
        (s0 === "secrets" && s1 === "versions" && s2 === "access") ||
        (s0 === "auth" && pos.some((x) => /^print-(access|identity)-token$/.test(x)))
      )
        return "Reads secrets or access tokens from Google Cloud.";
      return undefined;
    case "az":
      if (
        (s0 === "keyvault" && s1 === "secret" && s2 === "show") ||
        (s0 === "account" && s1 === "get-access-token")
      )
        return "Reads secrets or access tokens from Azure.";
      return undefined;
    case "kubectl": {
      const g = pos.indexOf("get");
      const kind = (pos[g + 1] ?? "").split("/")[0] ?? "";
      return g !== -1 && /^secrets?$/.test(kind) && a.some((x) => /^(-o|--output)/.test(x))
        ? "Reads Kubernetes secrets."
        : undefined;
    }
    case "heroku":
      return s0 === "config" || s0 === "config:get"
        ? "Prints the Heroku app's config vars, which include its secrets."
        : undefined;
    case "railway":
      return (s0 === "variables" || s0 === "variable" || s0 === "vars") &&
        !a.some((x) => x.startsWith("--set"))
        ? "Prints the Railway service's variables, which include its secrets."
        : undefined;
    case "doppler":
      return s0 === "secrets" && (s1 === undefined || s1 === "get" || s1 === "download")
        ? "Reads secrets from Doppler."
        : undefined;
    case "infisical":
      return s0 === "secrets" || s0 === "export" ? "Reads secrets from Infisical." : undefined;
    case "git":
      return s0 === "credential" && s1 === "fill" ? "Reads stored Git credentials." : undefined;
    default:
      return undefined;
  }
}

const cliSecrets: ShellRule = (seg, rc) => {
  const what = cliSecret(seg);
  if (what) rc.emit("secrets_read", "high", "secrets.cli-token", what);
};

export const stringLiterals = (code: string): string[] =>
  [...code.matchAll(/(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g)]
    .map((m) => m[2] as string)
    .filter((s) => s.length < 300);

const ENV_DUMP_CODE = [
  /\bos\.environ\b(?!\s*(\.get\b|\[|\.setdefault|\.pop))/,
  /\bprocess\.env\b(?!\s*(\.|\[|\?\.))/,
  /\bBun\.env\b(?!\s*(\.|\[|\?\.))/,
  /\bDeno\.env\.toObject\s*\(/,
  /\bENV\.(to_h|to_a|inspect|each)\b/,
];

const codeSecrets: ShellRule = (seg, rc) => {
  const code = inlineCode(seg);
  if (!code) return;
  for (const lit of stringLiterals(code)) emitSecretPath(rc, lit, "Reads");
  if (ENV_DUMP_CODE.some((r) => r.test(code)))
    rc.emit(
      "secrets_read",
      "high",
      "secrets.env-dump",
      "Dumps every environment variable from inside a script, including API keys and tokens.",
    );
};

export const secretRules: ShellRule[] = [fileReads, envDump, cliSecrets, codeSecrets];
