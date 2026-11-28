import { optVals, parseArgs } from "./args";
import { base } from "./command";
import { expandDefaults } from "./context";
import { resolveParts, tildify } from "./paths";
import type { ShellRule } from "./rule";
import { SUB_PREFIX } from "./scan";

/**
 * Files whose change can switch Leash off, as [config folder, file, what it is]. Paths match
 * anywhere, so a project's `.claude/settings.json` counts as much as `~/.claude/settings.json`.
 * Deleting, moving or locking the config folder (or one between it and the file) counts too.
 */
const CONTROLS = (
  [
    [".leash", "config.json", "Leash's own settings"],
    [".leash", "bin/leash", "the Leash hook program"],
    [".claude", "settings.json", "Claude Code's hook settings"],
    [".claude", "settings.local.json", "Claude Code's hook settings"],
    [".codex", "hooks.json", "Codex's hook settings"],
    [".codex", "config.toml", "Codex's config"],
    [".cursor", "hooks.json", "Cursor's hook settings"],
    [".gemini", "settings.json", "Gemini CLI's hook settings"],
    [".copilot", "hooks/leash.json", "Copilot CLI's Leash hook"],
    [".copilot", "config.json", "Copilot CLI's config"],
    [".github/hooks", "leash.json", "Copilot CLI's Leash hook"],
    [".opencode", "plugins/leash.ts", "OpenCode's Leash plugin"],
    [".config/opencode", "plugins/leash.ts", "OpenCode's Leash plugin"],
  ] as const
).map(([folder, file, what]) => {
  const parts = `${folder}/${file}`.split("/");
  const depth = folder.split("/").length;
  const folders = Array.from({ length: parts.length - depth }, (_, k) => parts.slice(0, depth + k));
  return { parts, what, folders };
});

/** Where the agent's own config lives when these are set: `$CODEX_HOME/hooks.json`. */
const AGENT_HOMES: Record<string, string> = {
  CODEX_HOME: "~/.codex",
  COPILOT_HOME: "~/.copilot",
  XDG_CONFIG_HOME: "~/.config",
};

const CHANGES = {
  write: ["tamper.write", "Writes to"],
  edit: ["tamper.write", "Edits"],
  replace: ["tamper.write", "Replaces"],
  delete: ["tamper.delete", "Deletes"],
  move: ["tamper.move", "Moves"],
  chmod: ["tamper.permissions", "Changes the permissions of"],
} as const;

export type ControlChange = keyof typeof CHANGES;

/** Changes that reach a file through its folder. */
const VIA_FOLDER = new Set<ControlChange>(["delete", "move", "chmod"]);

export interface Where {
  cwd?: string;
  home?: string;
  /** Where earlier `cd` commands moved to: undefined = not moved, null = unknown. */
  cd?: string | null;
}

const isRelative = (p: string): boolean => !/^[/~$]/.test(p);

/** `path` as lower-case parts, after earlier `cd`s and the cwd. */
function partsOf(path: string, w: Where): string[] | undefined {
  let p = expandDefaults(path.trim()).replace(
    /^\$\{?(CODEX_HOME|COPILOT_HOME|XDG_CONFIG_HOME)\}?(?=\/|$)/,
    (_, name: string) => AGENT_HOMES[name] as string,
  );
  if (!p || p.includes(SUB_PREFIX)) return undefined;
  p = tildify(p, w.home);
  if (isRelative(p) && w.cd) p = `${w.cd}/${p}`;
  if (isRelative(p) && w.cd !== null && w.cwd) p = `${w.cwd}/${p}`;
  return resolveParts(tildify(p, w.home)).parts.map((x) => x.toLowerCase());
}

/** `name` matches `part`, which may be a glob; like the shell, `*` skips dotfiles. */
function partIs(part: string, name: string): boolean {
  if (part === name) return true;
  if (!/[*?]/.test(part) || (name.startsWith(".") && !part.startsWith("."))) return false;
  const pattern = part
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${pattern}$`).test(name);
}

const endsWith = (parts: readonly string[], tail: readonly string[]): boolean =>
  tail.length <= parts.length &&
  tail.every((name, i) => partIs(parts[parts.length - tail.length + i] as string, name));

/**
 * [rule, summary] when changing `path` this way could switch Leash off. Reads never count;
 * reading `~/.leash/config.json` is not tampering.
 */
export function tamperWith(
  path: string,
  change: ControlChange,
  where: Where,
): [string, string] | undefined {
  const parts = partsOf(path, where);
  if (!parts) return undefined;
  let what: string | undefined = CONTROLS.find((c) => endsWith(parts, c.parts))?.what;
  if (!what && VIA_FOLDER.has(change)) {
    const holder = CONTROLS.find((c) => c.folders.some((f) => endsWith(parts, f)))?.what;
    if (holder) what = `the folder holding ${holder}`;
  }
  if (!what) return undefined;
  const [rule, verb] = CHANGES[change];
  return [rule, `${verb} ${what}, which can switch Leash off.`];
}

const WRITES = new Set([">", ">>", ">|", ">&", "&>", "&>>", "<>"]);
const DELETERS = new Set(["rm", "rmdir", "unlink", "shred", "rimraf", "del", "trash", "trash-put"]);
const COPY_ARGS = {
  short: "tSmog",
  long: ["--target-directory", "--suffix", "--mode", "--owner", "--group"],
};

const operands = (args: readonly string[]): string[] =>
  args.filter((a) => a !== "" && !a.startsWith("-"));

/** Redirects, `tee`, `rm`, `mv`, `cp`/`ln`/`install` onto, `sed -i`, `chmod`, `truncate`, `leash uninstall`. */
const tamper: ShellRule = (seg, rc) => {
  const where: Where = { cwd: rc.cwd, home: rc.home, cd: rc.session.cd };
  const check = (path: string, change: ControlChange) => {
    const hit = tamperWith(rc.resolve(path), change, where);
    if (hit) rc.emit("leash_tamper", "critical", hit[0], hit[1]);
  };
  for (const r of seg.redirects) if (WRITES.has(r.op)) check(r.target, "write");
  const p = seg.prog;
  const a = seg.args;
  if (p === "leash" && operands(a)[0] === "uninstall")
    rc.emit(
      "leash_tamper",
      "critical",
      "tamper.uninstall",
      "Takes Leash off this machine's agents (leash uninstall).",
    );
  else if (DELETERS.has(p)) for (const f of operands(a)) check(f, "delete");
  else if (p === "tee" || p === "truncate") for (const f of operands(a)) check(f, "write");
  else if (p === "chmod") for (const f of operands(a)) check(f, "chmod");
  else if (p === "sed" && a.some((x) => /^-[a-zA-Z]*i|^--in-place/.test(x)))
    for (const f of operands(a)) check(f, "edit");
  else if (p === "cp" || p === "mv" || p === "ln" || p === "install") {
    const parsed = parseArgs(a, COPY_ARGS);
    const sources = parsed.pos.filter(Boolean);
    const dest =
      optVals(parsed, ["-t", "--target-directory"])[0] ??
      (sources.length > 1 ? sources.pop() : p === "ln" ? "." : undefined);
    if (dest === undefined) return;
    check(dest, "replace");
    for (const src of sources) {
      if (p === "mv") check(src, "move");
      check(`${dest}/${base(src)}`, "replace");
    }
  }
};

export const selfRules: ShellRule[] = [tamper];
