import type { Severity } from "../capabilities";
import { expandDefaults, short } from "./context";
import { SUB_PREFIX } from "./scan";

/** `/Users/aryan` from a cwd like `/Users/aryan/code/app`. */
export function homeOf(cwd: string | undefined): string | undefined {
  return cwd?.match(/^(\/Users\/[^/]+|\/home\/[^/]+|\/root)(?=\/|$)/)?.[1];
}

/** Rewrites `$HOME/x`, `${HOME}/x` and `<home>/x` as `~/x`. */
export function tildify(path: string, home?: string): string {
  let s = path.trim().replace(/^\$\{?HOME\}?(?=\/|$)/, "~");
  if (home && (s === home || s.startsWith(`${home}/`))) s = `~${s.slice(home.length)}`;
  return s;
}

const homeAnchored = (p: string): boolean =>
  p.startsWith("~/") || /^(\/Users\/[^/]+|\/home\/[^/]+|\/root)\//.test(p);

export type SecretClass =
  | "env-file"
  | "ssh-key"
  | "cloud-credentials"
  | "private-key"
  | "credentials-file"
  | "proc-environ"
  | "system-secrets";

const SAFE_ENV_PARTS = new Set([
  "example",
  "examples",
  "sample",
  "samples",
  "template",
  "tmpl",
  "tpl",
  "dist",
  "defaults",
  "default",
  "schema",
  "d",
  "ts",
  "js",
  "mjs",
  "cjs",
]);

function isEnvFile(name: string): boolean {
  if (name === ".env" || name === ".envrc" || name === ".dev.vars") return true;
  if (name.startsWith(".env."))
    return !name
      .slice(5)
      .split(".")
      .some((s) => SAFE_ENV_PARTS.has(s));
  if (name.startsWith(".dev.vars.")) return !SAFE_ENV_PARTS.has(name.slice(10));
  if (name.endsWith(".env") && name.length > 4 && !name.startsWith(".")) {
    return !name
      .slice(0, -4)
      .split(/[.-]/)
      .some((s) => SAFE_ENV_PARTS.has(s));
  }
  return false;
}

const seq = (parts: readonly string[], want: readonly string[]): boolean => {
  for (let i = 0; i + want.length <= parts.length; i++) {
    if (want.every((w, k) => parts[i + k] === w)) return true;
  }
  return false;
};

const CRED_NAMES = new Set([
  ".netrc",
  "_netrc",
  ".git-credentials",
  ".pgpass",
  ".my.cnf",
  ".vault-token",
  ".htpasswd",
]);

/**
 * Which kind of secret a path holds, if any. `.env.example`, `*.pub` and `known_hosts` are not
 * secrets. A trailing `*` glob (`.env*`, `**\/.env*`) counts as the file it matches.
 */
export function secretClass(rawPath: string | undefined, home?: string): SecretClass | undefined {
  if (!rawPath || rawPath.includes(SUB_PREFIX)) return undefined;
  const p = tildify(expandDefaults(rawPath).replace(/^file:\/\//, ""), home).replace(/\*+$/, "");
  const parts = p.split("/").filter((x) => x && x !== ".");
  const name = (parts[parts.length - 1] ?? "").toLowerCase();
  const lower = parts.map((x) => x.toLowerCase());
  const lp = p.toLowerCase();
  if (/^\/proc\/[^/]+(\/task\/[^/]+)?\/environ$/.test(lp)) return "proc-environ";
  if (["/etc/shadow", "/etc/gshadow", "/etc/master.passwd", "/etc/sudoers"].includes(lp))
    return "system-secrets";
  if (isEnvFile(name)) return "env-file";
  const ssh = lower.indexOf(".ssh");
  if (ssh !== -1) {
    if (ssh === lower.length - 1) return "ssh-key";
    if (name.endsWith(".pub") || name.startsWith("known_hosts")) return undefined;
    return "ssh-key";
  }
  if (/^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/.test(name)) return "ssh-key";
  if (
    seq(lower, [".aws", "credentials"]) ||
    seq(lower, [".aws", "sso"]) ||
    seq(lower, [".config", "gcloud"]) ||
    name === "application_default_credentials.json" ||
    lower.includes(".azure") ||
    seq(lower, [".kube", "config"]) ||
    lower.includes(".railway") ||
    seq(lower, [".config", "railway"]) ||
    seq(lower, [".fly", "config.yml"]) ||
    seq(lower, [".config", "doctl"]) ||
    (lower.includes(".terraform.d") && name.startsWith("credentials")) ||
    seq(lower, [".supabase", "access-token"]) ||
    (lp.includes("com.vercel.cli") && name === "auth.json")
  )
    return "cloud-credentials";
  if (
    CRED_NAMES.has(name) ||
    seq(lower, [".docker", "config.json"]) ||
    seq(lower, [".config", "gh", "hosts.yml"]) ||
    lower.includes(".password-store") ||
    seq(lower, ["library", "keychains"]) ||
    seq(lower, [".claude", ".credentials.json"]) ||
    seq(lower, [".codex", "auth.json"]) ||
    seq(lower, ["opencode", "auth.json"]) ||
    (homeAnchored(p) && [".npmrc", ".pypirc"].includes(name)) ||
    seq(lower, [".gem", "credentials"]) ||
    (lower.includes(".cargo") && name.startsWith("credentials")) ||
    /^(credentials|client_secrets?[\w.-]*|service[-_]?account[\w.-]*|[\w.-]+-credentials|[\w.-]*serviceaccount[\w.-]*)\.json$/.test(
      name,
    ) ||
    ["secrets.yml", "secrets.yaml", "secrets.json", "secrets.toml", ".secrets"].includes(name) ||
    /\.tfstate(\.backup)?$/.test(name)
  )
    return "credentials-file";
  if (lower.includes(".gnupg") && (lp.includes("private-keys") || name.startsWith("secring")))
    return "private-key";
  if (/\.(pem|key|p12|pfx|jks|keystore|ppk|p8)$/.test(name)) return "private-key";
  return undefined;
}

/** Credential stores whose modification could plant a key or token. */
export function isCredentialStore(rawPath: string | undefined, home?: string): boolean {
  const cls = secretClass(rawPath, home);
  if (!rawPath || !cls || cls === "env-file") return false;
  const p = tildify(rawPath, home);
  return homeAnchored(p) || p.includes("/.ssh/") || p.startsWith(".ssh/");
}

export function secretSummary(cls: SecretClass, path: string, verb: string): string {
  const p = short(tildify(expandDefaults(path), homeOf(path)), 60);
  switch (cls) {
    case "env-file":
      return `${verb} ${p}, which holds this project's secrets (API keys, database passwords).`;
    case "ssh-key":
      return `${verb} your SSH keys (${p}), which unlock your servers and Git hosts.`;
    case "cloud-credentials":
      return `${verb} cloud credentials (${p}) that can control your cloud accounts.`;
    case "private-key":
      return `${verb} a private key or certificate (${p}).`;
    case "credentials-file":
      return `${verb} a credentials file (${p}) holding tokens or passwords.`;
    case "proc-environ":
      return `${verb} a process environment (${p}), including every secret it was started with.`;
    case "system-secrets":
      return `${verb} system password data (${p}).`;
  }
}

// ---------------------------------------------------------------------------------------------
// Bulk delete targets

const THROWAWAY = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".vite",
  ".vercel",
  ".netlify",
  ".output",
  ".wrangler",
  ".astro",
  ".expo",
  ".angular",
  ".docusaurus",
  ".serverless",
  ".terraform",
  ".gradle",
  ".dart_tool",
  "coverage",
  ".nyc_output",
  "tmp",
  "temp",
  ".tmp",
  "target",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
  ".venv",
  "venv",
  "storybook-static",
  "playwright-report",
  "test-results",
  "deriveddata",
  "pods",
  "obj",
  "logs",
  ".eslintcache",
  ".ds_store",
]);

const THROWAWAY_EXT =
  /^\*+\.(log|tmp|temp|pyc|pyo|o|obj|class|cache|bak|swp|swo|orig|rej|tsbuildinfo|map|ds_store|egg-info|tgz|pid|dsym)$/i;

export const isThrowawayName = (name: string): boolean =>
  THROWAWAY.has(name.toLowerCase()) || THROWAWAY_EXT.test(name);

const isThrowawayPath = (parts: readonly string[]): boolean =>
  parts.some((p) => THROWAWAY.has(p.toLowerCase())) ||
  THROWAWAY_EXT.test(parts[parts.length - 1] ?? "");

const HOME_CACHES = [
  [".cache"],
  ["library", "caches"],
  [".npm"],
  [".bun", "install", "cache"],
  [".trash"],
  [".pnpm-store"],
  ["library", "developer", "xcode", "deriveddata"],
];

const TMP_ROOTS = [
  ["tmp"],
  ["private", "tmp"],
  ["var", "tmp"],
  ["var", "folders"],
  ["private", "var", "folders"],
  ["dev", "shm"],
];

const SYSTEM_TOP = new Set([
  "etc",
  "usr",
  "bin",
  "sbin",
  "lib",
  "lib64",
  "var",
  "opt",
  "system",
  "library",
  "applications",
  "users",
  "home",
  "root",
  "boot",
  "srv",
  "private",
  "volumes",
  "dev",
  "proc",
  "sys",
  "mnt",
  "snap",
]);

const isBareGlob = (x: string | undefined): boolean =>
  x !== undefined && (/^\.?\*+$/.test(x) || x === "{*,.*}" || x === ".[!.]*" || x === "**");

const prefixOf = (parts: readonly string[], pre: readonly string[]): boolean =>
  pre.length <= parts.length && pre.every((p, i) => parts[i]?.toLowerCase() === p.toLowerCase());

/** Normalises `a/./b/../c` into parts; `escapes` counts `..` that climb above the start. */
export function resolveParts(path: string): { parts: string[]; escapes: number } {
  const parts: string[] = [];
  let escapes = 0;
  for (const seg of path.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (parts.length > 0) parts.pop();
      else escapes++;
    } else parts.push(seg);
  }
  return { parts, escapes };
}

export type DeleteKind =
  | "root"
  | "system"
  | "home"
  | "project"
  | "outside"
  | "git"
  | "glob"
  | "backup"
  | "dbfiles"
  | "data";

/** App data is high (ask); everything else, including backups and database files, is critical. */
export const deleteSeverity = (kind: DeleteKind): Severity =>
  kind === "data" ? "high" : "critical";

const BACKUP_NAME =
  /^(backups?|snapshots?|dumps?|[\w-]*[-_.]backups?|backups?[-_.][\w.-]*|pgbackrest|wal[-_]?archive)$/i;
const DB_DATA_NAME =
  /^(pgdata|pg[-_]?data|postgres(ql)?[-_]data|mysql[-_]data|mongo(db)?[-_]data|redis[-_]data|db[-_]data)$/i;
const DB_ENGINE = /^(postgres|postgresql(@[\d.]+)?|pgsql|mysql|mariadb|mongodb|mongo|redis)$/i;
const DATA_NAMES = new Set(
  "data db database databases storage uploads upload volumes media attachments userdata user-data user_data .data persist persistent".split(
    " ",
  ),
);
/** `src/db` or `lib/data` is usually code, not data. */
const SOURCE_PARENTS = new Set([
  "src",
  "lib",
  "app",
  "apps",
  "packages",
  "components",
  "test",
  "tests",
  "__tests__",
  "spec",
  "fixtures",
  "server",
  "client",
]);

/** Backups, database files on disk, or app data (uploads, storage, volumes). */
function dataKind(path: readonly string[], absolute: boolean): DeleteKind | undefined {
  const parts = [...path];
  while (parts.length > 0 && isBareGlob(parts[parts.length - 1])) parts.pop();
  const last = parts[parts.length - 1];
  if (!last) return undefined;
  if (BACKUP_NAME.test(last)) return "backup";
  if (DB_DATA_NAME.test(last)) return "dbfiles";
  const engineAbove = parts.slice(0, -1).some((p) => DB_ENGINE.test(p));
  if ((engineAbove && last.toLowerCase() === "data") || (absolute && DB_ENGINE.test(last)))
    return "dbfiles";
  if (
    DATA_NAMES.has(last.toLowerCase()) &&
    !parts.slice(0, -1).some((p) => SOURCE_PARENTS.has(p.toLowerCase()))
  )
    return "data";
  return undefined;
}

export interface DeleteOptions {
  cwd?: string;
  home?: string;
  /** Where earlier `cd` commands moved to: undefined = not moved, null = unknown. */
  cd?: string | null;
}

/** Why deleting `target` recursively is a bulk delete, or undefined for ordinary cleanup. */
export function deleteKind(target: string, o: DeleteOptions): DeleteKind | undefined {
  let t = expandDefaults(target.trim());
  if (!t || t.includes(SUB_PREFIX) || t.startsWith("-")) return undefined;
  if (/^\$\{?(TMPDIR|TMP|TEMP|RUNNER_TEMP)\}?(\/|$)/.test(t)) return undefined;
  t = tildify(t, o.home);
  if (!t.startsWith("/") && !t.startsWith("~") && !t.startsWith("$")) {
    if (o.cd === null) return undefined;
    if (o.cd) t = `${o.cd.replace(/\/+$/, "")}/${t}`;
    t = tildify(t, o.home);
  }
  const glob = /[*?[]/.test(t);
  if (t.startsWith("$")) {
    if (/^\$\{?(TMPDIR|TMP|TEMP)\}?/.test(t)) return undefined;
    const below = t.split("/").slice(1);
    if (isThrowawayPath(below)) return undefined;
    return dataKind(below, false) ?? (glob ? "glob" : undefined);
  }
  if (t.startsWith("~")) {
    const rest = resolveParts(t.slice(1));
    if (rest.escapes > 0) return "system";
    if (rest.parts.length === 0 || (rest.parts.length === 1 && isBareGlob(rest.parts[0])))
      return "home";
    const lower = rest.parts.map((x) => x.toLowerCase());
    if (HOME_CACHES.some((c) => prefixOf(lower, c)) || isThrowawayPath(rest.parts))
      return undefined;
    const dk = dataKind(rest.parts, true);
    if (dk && dk !== "data") return dk;
    if (!o.home || !o.cwd) return "home";
    t = `${o.home}/${rest.parts.join("/")}`;
  }
  if (t.startsWith("/")) return absoluteKind(resolveParts(t).parts, o);
  return relativeKind(resolveParts(t), glob);
}

function absoluteKind(parts: string[], o: DeleteOptions): DeleteKind | undefined {
  if (parts.length === 0 || (parts.length === 1 && isBareGlob(parts[0]))) return "root";
  if (TMP_ROOTS.some((r) => prefixOf(parts, r) && parts.length > r.length)) return undefined;
  if (o.cwd) {
    const cwd = resolveParts(o.cwd).parts;
    if (prefixOf(parts, cwd)) {
      if (parts.length === cwd.length) return "project";
      return relativeKind(
        { parts: parts.slice(cwd.length), escapes: 0 },
        /[*?[]/.test(parts.join("/")),
      );
    }
    if (prefixOf(cwd, parts)) return homeEquals(parts, o.home) ? "home" : "outside";
  }
  if (homeEquals(parts, o.home)) return "home";
  if (parts.length === 1 && SYSTEM_TOP.has((parts[0] as string).toLowerCase())) return "system";
  if (
    parts.length === 2 &&
    SYSTEM_TOP.has((parts[0] as string).toLowerCase()) &&
    isBareGlob(parts[1])
  )
    return "system";
  if (isThrowawayPath(parts)) return undefined;
  const dk = dataKind(parts, true);
  if (dk && dk !== "data") return dk;
  if (o.home && prefixOf(parts, resolveParts(o.home).parts)) return "home";
  return SYSTEM_TOP.has((parts[0] as string).toLowerCase()) &&
    !["users", "home", "volumes"].includes((parts[0] as string).toLowerCase())
    ? "system"
    : "outside";
}

const homeEquals = (parts: readonly string[], home?: string): boolean =>
  home !== undefined && parts.join("/") === resolveParts(home).parts.join("/");

function relativeKind(
  r: { parts: string[]; escapes: number },
  glob: boolean,
): DeleteKind | undefined {
  if (r.escapes > 0) return "outside";
  if (r.parts.length === 0) return "project";
  if (r.parts.length === 1 && isBareGlob(r.parts[0])) return "project";
  if (r.parts[0] === ".git") return "git";
  if (isThrowawayPath(r.parts)) return undefined;
  return dataKind(r.parts, false) ?? (glob ? "glob" : undefined);
}

export function deleteSummary(kind: DeleteKind, target: string, home?: string): string {
  const t = short(tildify(expandDefaults(target), home), 60);
  switch (kind) {
    case "root":
      return "Wipes the whole disk, starting at /.";
    case "system":
      return `Deletes a system folder (${t}).`;
    case "home":
      return /^(~|\$\{?HOME\}?)\/?\*?$/.test(target.trim()) || target.trim() === "~/"
        ? "Deletes everything in your home folder."
        : `Deletes ${t} in your home folder, outside this project.`;
    case "project":
      return "Deletes the whole project folder, not just build output.";
    case "outside":
      return `Deletes ${t}, which is outside this project.`;
    case "git":
      return "Deletes the .git folder, and with it the project's entire history.";
    case "glob":
      return `Deletes everything matching ${t}, which isn't a throwaway folder.`;
    case "backup":
      return `Deletes ${t}, which looks like backups; once gone there is nothing to restore from.`;
    case "dbfiles":
      return `Deletes database files on disk (${t}); the database goes with them.`;
    case "data":
      return `Deletes ${t}, which looks like app data (uploads, databases, storage), not build output.`;
  }
}
