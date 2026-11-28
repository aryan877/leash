import { parse } from "shell-quote";
import type { CapabilityId } from "../capabilities";
import { ASSIGN, skipOptions } from "./args";
import { type RawSegment, subIdsIn } from "./scan";

export interface Redirect {
  op: string;
  target: string;
}

/** A script to classify on its own: `bash -c "…"`, `eval …`, `ssh host "…"`. */
export interface Nested {
  script: string;
  hints: string[];
}

/** One simple command, with wrappers (`sudo`, `npx`, `dotenv --`, …) peeled off. */
export interface Seg {
  /** Exact source text, used as evidence. */
  raw: string;
  op: string;
  argv: string[];
  /** Lower-cased basename of argv[0], or "" for a bare assignment. */
  prog: string;
  args: string[];
  /** Inline `VAR=value` assignments that apply to this command only. */
  env: Record<string, string>;
  /** Context from wrappers, e.g. `railway run -e production` or `dotenv -e .env.production`. */
  hints: string[];
  /** Set when argv[0] is a script name run by a task runner ("npm run", "make", …). */
  runner?: string;
  redirects: Redirect[];
  /** Literal stdin: a heredoc, here-string, or `echo …|` / `printf …|` upstream. */
  stdin?: string;
  /** `< file` input. */
  stdinFile?: string;
  nested: Nested[];
  /** A shell reading its script from stdin (`… | sh`, `bash <<EOF`). */
  shellStdin: boolean;
  xargs: boolean;
  pipeFrom?: Seg;
  /** Placeholder ids of `$(…)`/backtick substitutions inside this command. */
  subIds: number[];
  /** Capabilities found in this command (and anything it ran), for pipeline reasoning. */
  found: Set<CapabilityId>;
  carriesSecret: boolean;
}

const REDIRECTS = new Set([">", ">>", "<", ">&", "<&", "&>", "&>>", "<>", ">|", "<<<"]);
const KEYWORDS = new Set(["!", "{", "}", "then", "do", "else", "elif", "if", "while", "until"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "ash", "mksh"]);

export const base = (p: string): string => {
  const parts = p.split("/");
  return parts[parts.length - 1] ?? p;
};

/** Keeps variables by name. `${X:-default}` stays braced so its default can be expanded later. */
const envRef = (key: string): string =>
  /^[A-Za-z_][A-Za-z0-9_]*:?[-=+?]/.test(key) ? `\${${key}}` : `$${key}`;

function words(text: string): { words: string[]; redirects: Redirect[]; here?: string } {
  let entries: ReturnType<typeof parse>;
  try {
    entries = parse(text, envRef);
  } catch {
    entries = text.split(/\s+/).filter(Boolean);
  }
  const out: string[] = [];
  const redirects: Redirect[] = [];
  let here: string | undefined;
  for (let k = 0; k < entries.length; k++) {
    const e = entries[k];
    if (typeof e === "string") {
      out.push(e);
      continue;
    }
    if (!e || typeof e !== "object") continue;
    if ("comment" in e) continue;
    if (!("op" in e)) continue;
    if (e.op === "glob") {
      out.push((e as { pattern: string }).pattern);
      continue;
    }
    const op = e.op as string;
    if (!REDIRECTS.has(op)) continue;
    const nxt = entries[k + 1];
    let target = "";
    if (typeof nxt === "string") {
      target = nxt;
      k++;
    } else if (nxt && typeof nxt === "object" && "pattern" in nxt) {
      target = nxt.pattern;
      k++;
    }
    const last = out[out.length - 1];
    if (last !== undefined && /^\d$/.test(last) && text.includes(`${last}${op}`)) out.pop();
    if (op === "<<<") here = target;
    else if (!((op === ">&" || op === "<&") && /^(\d+|-)$/.test(target)))
      redirects.push({ op, target });
  }
  return { words: out, redirects, here };
}

export function buildSeg(raw: RawSegment): Seg {
  const t = words(raw.parseText);
  let argv = t.words;
  while (argv.length > 0 && KEYWORDS.has(argv[0] as string)) argv = argv.slice(1);
  while (argv.length > 0 && argv[argv.length - 1] === "}") argv = argv.slice(0, -1);
  if (argv.length === 1 && ["fi", "done", "esac"].includes(argv[0] as string)) argv = [];
  const seg: Seg = {
    raw: raw.text,
    op: raw.op,
    argv: [],
    prog: "",
    args: [],
    env: {},
    hints: [],
    redirects: t.redirects,
    stdin: raw.heredoc ?? t.here,
    stdinFile: t.redirects.find((r) => r.op === "<" || r.op === "<>")?.target,
    nested: [],
    shellStdin: false,
    xargs: false,
    subIds: subIdsIn(raw.parseText),
    found: new Set(),
    carriesSecret: false,
  };
  let i = 0;
  while (i < argv.length) {
    const w = argv[i] as string;
    const m = ASSIGN.exec(w);
    if (!m) break;
    seg.env[m[1] as string] = w.slice(m[0].length);
    i++;
  }
  argv = argv.slice(i);
  for (let guard = 0; guard < 12 && argv.length > 0; guard++) {
    const next = unwrapOnce(base(argv[0] as string), argv.slice(1), seg);
    if (next === undefined) break;
    argv = next;
  }
  seg.argv = argv;
  seg.prog = argv.length > 0 ? base(argv[0] as string).toLowerCase() : "";
  seg.args = argv.slice(1);
  return seg;
}

const BIN_ALIAS: Record<string, string> = {
  "@railway/cli": "railway",
  "dotenv-cli": "dotenv",
  "@dotenvx/dotenvx": "dotenvx",
  "netlify-cli": "netlify",
  "firebase-tools": "firebase",
  "aws-cdk": "cdk",
  "sequelize-cli": "sequelize",
  "@neondatabase/cli": "neonctl",
  "@planetscale/cli": "pscale",
  "@changesets/cli": "changeset",
  "@vscode/vsce": "vsce",
  "del-cli": "del",
  "@prisma/cli": "prisma",
  "@pulumi/cli": "pulumi",
};

function binName(pkg: string): string {
  let name = pkg;
  if (pkg.startsWith("@")) {
    const at = pkg.indexOf("@", 1);
    if (at !== -1) name = pkg.slice(0, at);
  } else {
    const at = pkg.indexOf("@");
    if (at > 0) name = pkg.slice(0, at);
  }
  return BIN_ALIAS[name] ?? (name.startsWith("@") ? (name.split("/")[1] ?? name) : name);
}

function unwrapNpx(args: string[], seg: Seg): string[] {
  let i = 0;
  while (i < args.length) {
    const a = args[i] as string;
    if (a === "--") {
      i++;
      break;
    }
    if (a === "-p" || a === "--package") {
      i += 2;
      continue;
    }
    if (a === "-c" || a === "--call") {
      const s = args[i + 1];
      if (s) seg.nested.push({ script: s, hints: [] });
      return [];
    }
    if (a.startsWith("--call=")) {
      seg.nested.push({ script: a.slice(7), hints: [] });
      return [];
    }
    if (a.startsWith("-")) {
      i++;
      continue;
    }
    break;
  }
  const pkg = args[i];
  return pkg ? [binName(pkg), ...args.slice(i + 1)] : [];
}

const PNPM_BUILTINS = new Set(
  "add i install it install-test ci update up upgrade remove rm uninstall un link ln unlink import rebuild rb prune fetch patch patch-commit audit list ls ll la outdated why licenses publish pack deploy env setup store root bin config c get set init create server dedupe doctor approve-builds catalog self-update help start test t tst version info view owner access dist-tag login logout whoami cache".split(
    " ",
  ),
);
const YARN_BUILTINS = new Set(
  "add install remove upgrade up upgrade-interactive why info init publish pack link unlink npm config cache workspaces set plugin node bin constraints dedupe explain patch patch-commit rebuild stage unplug version login logout global audit autoclean check create generate-lock-entry import licenses list outdated owner policies tag team help start test".split(
    " ",
  ),
);
const BUN_BUILTINS = new Set(
  "install i add a remove rm update upgrade publish pm link unlink outdated test build init create c patch patch-commit why audit info repl completions help feedback".split(
    " ",
  ),
);
const TURBO_BUILTINS = new Set(
  "login logout link unlink prune gen generate daemon telemetry ls info query scan boundaries bin watch".split(
    " ",
  ),
);

const assignInto = (seg: Seg, kv: string): void => {
  const m = ASSIGN.exec(kv);
  if (m) seg.env[m[1] as string] = kv.slice(m[0].length);
};

/** Returns the wrapped command's argv, or undefined if `p` is not a wrapper. */
function unwrapOnce(p: string, rest: string[], seg: Seg): string[] | undefined {
  switch (p) {
    case "sudo":
    case "doas": {
      const { idx } = skipOptions(rest, ["-u", "-g", "-h", "-p", "-C", "-D", "-r", "-t", "-U"]);
      return rest.slice(idx);
    }
    case "env": {
      let i = 0;
      while (i < rest.length) {
        const a = rest[i] as string;
        if (["-i", "-", "-0", "--null", "--ignore-environment"].includes(a)) i++;
        else if (["-u", "--unset", "-C", "--chdir"].includes(a)) i += 2;
        else if (a.startsWith("--unset=") || a.startsWith("--chdir=")) i++;
        else if (a === "-S" || a === "--split-string") {
          seg.nested.push({ script: rest.slice(i + 1).join(" "), hints: [] });
          return [];
        } else if (ASSIGN.test(a)) {
          assignInto(seg, a);
          i++;
        } else break;
      }
      const cmd = rest.slice(i);
      return cmd.length > 0 ? cmd : undefined;
    }
    case "nohup":
    case "builtin":
    case "unbuffer":
    case "chronic":
    case "noglob":
    case "nocorrect":
    case "busybox":
      return rest;
    case "time":
      return rest[0] === "-p" ? rest.slice(1) : rest;
    case "command":
      if (rest[0] === "-v" || rest[0] === "-V") return undefined;
      return rest[0] === "-p" ? rest.slice(1) : rest;
    case "exec":
      return rest.slice(skipOptions(rest, ["-a"]).idx);
    case "nice":
      return rest.slice(skipOptions(rest, ["-n", "--adjustment"]).idx);
    case "ionice":
      return rest.slice(skipOptions(rest, ["-c", "-n", "-p", "-t"]).idx);
    case "stdbuf":
      return rest.slice(skipOptions(rest, ["-i", "-o", "-e"]).idx);
    case "caffeinate":
      return rest.slice(skipOptions(rest, ["-t", "-w"]).idx);
    case "timeout":
    case "gtimeout":
      return rest.slice(skipOptions(rest, ["-s", "--signal", "-k", "--kill-after"]).idx + 1);
    case "watch": {
      const cmd = rest.slice(skipOptions(rest, ["-n", "--interval"]).idx);
      if (cmd.length === 1 && /\s/.test(cmd[0] as string)) {
        seg.nested.push({ script: cmd[0] as string, hints: [] });
        return [];
      }
      return cmd;
    }
    case "xargs": {
      const { idx } = skipOptions(rest, [
        "-I",
        "-n",
        "-P",
        "-L",
        "-d",
        "-E",
        "-s",
        "-a",
        "--max-args",
        "--max-procs",
        "--delimiter",
        "--arg-file",
      ]);
      seg.xargs = true;
      const cmd = rest.slice(idx);
      return cmd.length > 0 ? cmd : undefined;
    }
    case "npx":
    case "pnpx":
    case "bunx":
      return unwrapNpx(rest, seg);
    case "npm": {
      const { idx } = skipOptions(rest, ["--prefix", "-w", "--workspace", "--userconfig", "-C"]);
      const sub = rest[idx];
      const tail = rest.slice(idx + 1);
      if (sub === "exec" || sub === "x") return unwrapNpx(tail, seg);
      if (sub === "run" || sub === "run-script" || sub === "rum" || sub === "urn") {
        seg.runner = "npm run";
        return tail.slice(skipOptions(tail, ["-w", "--workspace", "--prefix"]).idx);
      }
      return undefined;
    }
    case "pnpm": {
      const { idx } = skipOptions(rest, [
        "--filter",
        "-F",
        "-C",
        "--dir",
        "--workspace-concurrency",
        "--reporter",
        "--loglevel",
      ]);
      const sub = rest[idx];
      const tail = rest.slice(idx + 1);
      if (!sub) return undefined;
      if (sub === "exec" || sub === "dlx") return unwrapNpx(tail, seg);
      if (sub === "run" || sub === "run-script") {
        seg.runner = "pnpm run";
        return tail.slice(skipOptions(tail, ["--filter", "-F"]).idx);
      }
      if (PNPM_BUILTINS.has(sub)) return undefined;
      seg.runner = "pnpm";
      return [sub, ...tail];
    }
    case "yarn": {
      const { idx } = skipOptions(rest, ["--cwd"]);
      const sub = rest[idx];
      const tail = rest.slice(idx + 1);
      if (!sub) return undefined;
      if (sub === "dlx" || sub === "exec") return unwrapNpx(tail, seg);
      if (sub === "run") {
        seg.runner = "yarn run";
        return tail;
      }
      if (sub === "workspace" && tail.length > 1) return ["yarn", ...tail.slice(1)];
      if (YARN_BUILTINS.has(sub)) return undefined;
      seg.runner = "yarn";
      return [sub, ...tail];
    }
    case "bun": {
      const { idx, taken } = skipOptions(rest, [
        "--cwd",
        "--filter",
        "-F",
        "--env-file",
        "--config",
        "-c",
        "--preload",
        "-r",
      ]);
      seg.hints.push(...taken);
      const sub = rest[idx];
      const tail = rest.slice(idx + 1);
      if (!sub) return undefined;
      if (sub === "x") return unwrapNpx(tail, seg);
      if (sub === "run") {
        const r = skipOptions(tail, ["--cwd", "--filter", "-F", "--env-file", "--elide-lines"]);
        seg.hints.push(...r.taken);
        seg.runner = "bun run";
        return tail.slice(r.idx);
      }
      if (sub === "exec") {
        if (tail.length > 0) seg.nested.push({ script: tail.join(" "), hints: [] });
        return [];
      }
      if (BUN_BUILTINS.has(sub)) return idx > 0 ? ["bun", sub, ...tail] : undefined;
      if (/[./]/.test(sub) && !sub.includes(":")) return undefined;
      seg.runner = "bun";
      return [sub, ...tail];
    }
    case "deno":
      if (rest[0] === "task") {
        seg.runner = "deno task";
        return rest.slice(1);
      }
      return undefined;
    case "make":
    case "gmake":
    case "just":
    case "task":
    case "mage": {
      if (rest.some((a) => ["-n", "--dry-run", "--just-print", "--recon"].includes(a)))
        return undefined;
      const targets: string[] = [];
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i] as string;
        if (["-C", "-f", "-j", "-l", "-o", "-W", "-I", "--file", "--directory"].includes(a)) i++;
        else if (!a.startsWith("-")) targets.push(a);
      }
      seg.runner = p;
      return targets;
    }
    case "mise":
    case "rtx": {
      if (rest[0] === "run" || rest[0] === "r") {
        seg.runner = "mise run";
        return rest.slice(1);
      }
      const dd = rest.indexOf("--");
      return (rest[0] === "exec" || rest[0] === "x") && dd !== -1 ? rest.slice(dd + 1) : undefined;
    }
    case "turbo": {
      const { idx } = skipOptions(rest, ["--filter", "-F", "--cwd", "--concurrency"]);
      const sub = rest[idx];
      if (sub === "run") {
        seg.runner = "turbo run";
        return rest.slice(idx + 1);
      }
      if (sub && !TURBO_BUILTINS.has(sub)) {
        seg.runner = "turbo";
        return rest.slice(idx);
      }
      return undefined;
    }
    case "nx":
      seg.runner = "nx";
      return rest[0] === "run" ? rest.slice(1) : rest;
    case "uv": {
      if (rest[0] === "tool" && rest[1] === "run") return unwrapNpx(rest.slice(2), seg);
      if (rest[0] !== "run") return undefined;
      const tail = rest.slice(1);
      const r = skipOptions(tail, [
        "--with",
        "--env-file",
        "--project",
        "-p",
        "--python",
        "--package",
        "--directory",
        "--group",
        "--extra",
      ]);
      seg.hints.push(...r.taken);
      return tail.slice(r.idx);
    }
    case "uvx":
      return unwrapNpx(rest, seg);
    case "pipx":
      return rest[0] === "run" ? unwrapNpx(rest.slice(1), seg) : undefined;
    case "poetry":
    case "pipenv":
    case "pdm":
    case "hatch":
    case "rye":
      return rest[0] === "run" ? rest.slice(1) : undefined;
    case "bundle":
    case "bundler":
      return rest[0] === "exec" ? rest.slice(1) : undefined;
    case "dotenv": {
      const dd = rest.indexOf("--");
      let i = 0;
      while (i < rest.length && i !== dd) {
        const a = rest[i] as string;
        if (a === "-e" || a === "-c" || a === "-v") {
          const v = rest[i + 1] ?? "";
          if (a === "-v") assignInto(seg, v);
          else seg.hints.push(a, v);
          i += 2;
        } else if (a.startsWith("-")) {
          seg.hints.push(a);
          i++;
        } else break;
      }
      return dd !== -1 ? rest.slice(dd + 1) : rest.slice(i);
    }
    case "dotenvx": {
      if (rest[0] !== "run") return undefined;
      const tail = rest.slice(1);
      const dd = tail.indexOf("--");
      const opts = dd === -1 ? tail : tail.slice(0, dd);
      seg.hints.push(...opts);
      for (let k = 0; k < opts.length; k++)
        if (opts[k] === "--env") assignInto(seg, opts[k + 1] ?? "");
      return dd === -1 ? [] : tail.slice(dd + 1);
    }
    case "cross-env":
    case "cross-env-shell": {
      let i = 0;
      while (i < rest.length && ASSIGN.test(rest[i] as string)) {
        assignInto(seg, rest[i] as string);
        i++;
      }
      if (p === "cross-env-shell") {
        seg.nested.push({ script: rest.slice(i).join(" "), hints: [] });
        return [];
      }
      return rest.slice(i);
    }
    case "env-cmd": {
      const r = skipOptions(rest, ["-f", "--file", "-e", "--environments", "-r", "--rc-file"]);
      seg.hints.push(...r.taken);
      return rest.slice(r.idx);
    }
    case "doppler":
    case "op":
    case "infisical": {
      if (rest[0] !== "run") return undefined;
      const tail = rest.slice(1);
      const dd = tail.indexOf("--");
      const opts = dd === -1 ? tail : tail.slice(0, dd);
      seg.hints.push(...opts);
      for (let k = 0; k < opts.length; k++) {
        const o = opts[k] as string;
        if (o === "--command" && opts[k + 1])
          seg.nested.push({ script: opts[k + 1] as string, hints: [] });
        else if (o.startsWith("--command=")) seg.nested.push({ script: o.slice(10), hints: [] });
      }
      return dd === -1 ? [] : tail.slice(dd + 1);
    }
    case "railway": {
      if (rest[0] !== "run") return undefined;
      const tail = rest.slice(1);
      const r = skipOptions(tail, ["-e", "--environment", "-s", "--service", "-p", "--project"]);
      seg.hints.push(...r.taken);
      return tail.slice(r.idx);
    }
    case "heroku": {
      if (rest[0] !== "run" && rest[0] !== "run:detached") return undefined;
      const tail = rest.slice(1);
      const r = skipOptions(tail, ["-a", "--app", "-r", "--remote", "-s", "--size", "-e", "--env"]);
      seg.nested.push({ script: tail.slice(r.idx).join(" "), hints: r.taken });
      return [];
    }
    case "aws-vault": {
      if (rest[0] !== "exec") return undefined;
      const dd = rest.indexOf("--");
      seg.hints.push(...rest.slice(1, dd === -1 ? 2 : dd));
      return dd === -1 ? rest.slice(2) : rest.slice(dd + 1);
    }
    case "direnv":
      if (rest[0] !== "exec") return undefined;
      seg.hints.push(rest[1] ?? "");
      return rest.slice(2);
    case "eval":
      seg.nested.push({ script: rest.join(" "), hints: [] });
      return [];
    case "su": {
      const at = rest.findIndex((a) => a === "-c" || a === "--command");
      if (at === -1) return undefined;
      seg.nested.push({ script: rest[at + 1] ?? "", hints: [] });
      return [];
    }
    case "ssh": {
      const { idx } = skipOptions(rest, [
        "-p",
        "-i",
        "-l",
        "-o",
        "-F",
        "-J",
        "-L",
        "-R",
        "-D",
        "-b",
        "-c",
        "-E",
        "-e",
        "-I",
        "-m",
        "-O",
        "-Q",
        "-S",
        "-W",
        "-w",
        "-B",
      ]);
      const host = rest[idx];
      const cmd = rest.slice(idx + 1);
      if (host && cmd.length > 0) seg.nested.push({ script: cmd.join(" "), hints: [host] });
      return undefined;
    }
    case "docker":
    case "podman":
    case "docker-compose": {
      let args = rest;
      if (p !== "docker-compose") {
        const { idx } = skipOptions(rest, ["-H", "--host", "--context", "-c", "--config", "-l"]);
        if (rest[idx] === "exec") return unwrapExec(rest.slice(idx + 1), seg);
        if (rest[idx] !== "compose") return undefined;
        args = rest.slice(idx + 1);
      }
      const r = skipOptions(args, [
        "-f",
        "--file",
        "-p",
        "--project-name",
        "--env-file",
        "--profile",
        "--project-directory",
      ]);
      seg.hints.push(...r.taken);
      const sub = args[r.idx];
      return sub === "exec" || sub === "run" ? unwrapExec(args.slice(r.idx + 1), seg) : undefined;
    }
    case "kubectl": {
      const ex = rest.indexOf("exec");
      if (ex === -1) return undefined;
      const after = rest.slice(ex + 1);
      const dd = after.indexOf("--");
      if (dd === -1) return undefined;
      seg.hints.push(...rest.slice(0, ex), ...after.slice(0, dd));
      return after.slice(dd + 1);
    }
    case "fly":
    case "flyctl": {
      if (rest[0] === "ssh" && rest[1] === "console") {
        const at = rest.findIndex((a) => a === "-C" || a === "--command");
        const cmd =
          at !== -1 ? rest[at + 1] : rest.find((a) => a.startsWith("--command="))?.slice(10);
        if (cmd) seg.nested.push({ script: cmd, hints: rest.slice(2) });
      }
      return undefined;
    }
    default:
      if (SHELLS.has(p)) return unwrapShell(rest, seg);
      if (/^python(\d(\.\d+)?)?$/.test(p) || p === "py") return unwrapPython(rest);
      return undefined;
  }
}

function unwrapExec(args: string[], seg: Seg): string[] | undefined {
  const r = skipOptions(args, [
    "-u",
    "--user",
    "-w",
    "--workdir",
    "-e",
    "--env",
    "--env-file",
    "--name",
    "-p",
    "--publish",
    "-v",
    "--volume",
    "--entrypoint",
    "-l",
    "--label",
  ]);
  for (let k = 0; k < r.taken.length; k++) {
    if ((r.taken[k] === "-e" || r.taken[k] === "--env") && r.taken[k + 1])
      assignInto(seg, r.taken[k + 1] as string);
  }
  const container = args[r.idx];
  if (!container) return undefined;
  seg.hints.push(container);
  return args.slice(r.idx + 1);
}

function unwrapShell(rest: string[], seg: Seg): string[] | undefined {
  let i = 0;
  let hasC = false;
  while (i < rest.length) {
    const a = rest[i] as string;
    if (a === "--") {
      i++;
      break;
    }
    if (["-o", "+o", "-O", "+O", "--rcfile", "--init-file"].includes(a)) {
      i += 2;
      continue;
    }
    if (/^[-+][a-zA-Z]+$/.test(a)) {
      if (a.startsWith("-") && a.includes("c")) hasC = true;
      i++;
      continue;
    }
    if (a.startsWith("--")) {
      i++;
      continue;
    }
    break;
  }
  if (hasC) {
    const script = rest[i];
    if (script) seg.nested.push({ script, hints: [] });
    return [];
  }
  if (!rest[i]) {
    seg.shellStdin = true;
    return undefined;
  }
  return rest.slice(i);
}

function unwrapPython(rest: string[]): string[] | undefined {
  let i = 0;
  while (i < rest.length) {
    const a = rest[i] as string;
    if (a === "-m") {
      const mod = rest[i + 1];
      return mod ? [mod, ...rest.slice(i + 2)] : undefined;
    }
    if (a === "-c") return undefined;
    if (a === "-W" || a === "-X") {
      i += 2;
      continue;
    }
    if (a.startsWith("-") && a !== "-") {
      i++;
      continue;
    }
    break;
  }
  const script = rest[i];
  if (!script || script === "-") return undefined;
  return [script, ...rest.slice(i + 1)];
}

/** What a command writes to stdout, when that is knowable from the command alone. */
export function literalOutput(seg: Seg): string | undefined {
  if (seg.prog === "echo") return seg.args.filter((a) => !/^-[neE]+$/.test(a)).join(" ");
  if (seg.prog === "printf") return seg.args.join(" ").replace(/\\n/g, "\n");
  if (seg.prog === "cat" && seg.args.length === 0 && seg.stdin) return seg.stdin;
  return undefined;
}

/** Inline program text for `python -c`, `node -e`, `ruby -e`, … (or a heredoc fed to them). */
export function inlineCode(seg: Seg): string | undefined {
  const p = seg.prog;
  let flags: string[] = [];
  if (/^python(\d(\.\d+)?)?$/.test(p) || p === "py") flags = ["-c"];
  else if (["node", "bun", "deno", "ts-node", "tsx", "nodejs"].includes(p))
    flags = ["-e", "--eval", "-p", "--print"];
  else if (p === "ruby" || p === "perl") flags = ["-e", "-E"];
  else if (p === "php") flags = ["-r"];
  else return undefined;
  for (let k = 0; k < seg.args.length; k++) {
    const a = seg.args[k] as string;
    if (flags.includes(a)) return seg.args[k + 1];
    const eq = flags.find((f) => f.startsWith("--") && a.startsWith(`${f}=`));
    if (eq) return a.slice(eq.length + 1);
  }
  if (p === "deno" && seg.args[0] === "eval") return seg.args[1];
  if (seg.args.length === 0 || seg.args[0] === "-") return seg.stdin;
  return undefined;
}
