import { parseArgs } from "./args";
import { base, inlineCode } from "./command";
import { short } from "./context";
import {
  type DeleteKind,
  type DeleteOptions,
  deleteKind,
  deleteSeverity,
  deleteSummary,
  isThrowawayName,
} from "./paths";
import type { RuleCtx, ShellRule } from "./rule";
import { stringLiterals } from "./secrets";

const opts = (rc: RuleCtx): DeleteOptions => ({ cwd: rc.cwd, home: rc.home, cd: rc.session.cd });
const wipesDir = (t: string): boolean => /(^|\/)\.?\*$/.test(t);

const rm: ShellRule = (seg, rc) => {
  const p = seg.prog;
  if (p !== "rm" && p !== "rimraf" && p !== "del" && p !== "trash-rm") return;
  let recursive = p !== "rm";
  let noPreserveRoot = false;
  let options = true;
  const targets: string[] = [];
  for (const a of seg.args) {
    if (options && a === "--") options = false;
    else if (options && a.startsWith("--")) {
      if (a === "--recursive") recursive = true;
      if (a === "--no-preserve-root") noPreserveRoot = true;
    } else if (options && a.startsWith("-") && a.length > 1) {
      if (/[rR]/.test(a)) recursive = true;
    } else targets.push(a);
  }
  for (const t of targets) {
    const kind = deleteKind(t, opts(rc));
    if (!kind || (!recursive && !wipesDir(t))) continue;
    rc.emit("bulk_delete", deleteSeverity(kind), `fs.rm-${kind}`, deleteSummary(kind, t, rc.home));
  }
  if (noPreserveRoot) rc.emit("bulk_delete", "critical", "fs.rm-root", deleteSummary("root", "/"));
};

const FIND_SUMMARY: Record<DeleteKind, (root: string) => string> = {
  root: () => "Deletes matching files across the whole disk (find / … -delete).",
  system: (r) => `Deletes files in a system folder (${short(r, 40)}).`,
  home: () => "Deletes matching files across your home folder (find ~ … -delete).",
  project: () =>
    "Deletes files across the whole project (find . … -delete), not just build output.",
  outside: (r) => `Deletes files under ${short(r, 40)}, outside this project.`,
  git: () => "Deletes files inside .git, corrupting the project's history.",
  glob: (r) => `Deletes files under ${short(r, 40)}.`,
  backup: (r) => `Deletes files in ${short(r, 40)}, which looks like backups.`,
  dbfiles: (r) => `Deletes database files on disk (${short(r, 40)}).`,
  data: (r) => `Deletes files in ${short(r, 40)}, which looks like app data.`,
};

const DELETERS = ["rm", "rimraf", "shred"];

/** `find … -delete`, `find … -exec rm …` and `find … | xargs rm`, judged by where find looks. */
const find: ShellRule = (seg, rc) => {
  const piped = DELETERS.includes(seg.prog) && seg.xargs && seg.pipeFrom?.prog === "find";
  const source = piped ? seg.pipeFrom : seg;
  if (source?.prog !== "find") return;
  const a = source.args;
  let i = 0;
  while (i < a.length && ["-H", "-L", "-P"].includes(a[i] as string)) i++;
  const roots: string[] = [];
  while (i < a.length && !(a[i] as string).startsWith("-") && a[i] !== "(" && a[i] !== "!")
    roots.push(a[i++] as string);
  const expr = a.slice(i);
  const exec = expr.findIndex((x) => ["-exec", "-execdir", "-ok", "-okdir"].includes(x));
  const deletes =
    piped ||
    expr.includes("-delete") ||
    (exec !== -1 && DELETERS.includes(base(expr[exec + 1] ?? "")));
  if (!deletes) return;
  const names: string[] = [];
  for (let k = 0; k < expr.length; k++) {
    if (["-name", "-iname", "-path", "-ipath"].includes(expr[k] as string))
      names.push(expr[k + 1] ?? "");
  }
  const throwaway =
    names.length > 0 && names.every((n) => isThrowawayName(n.split("/").pop() ?? n));
  for (const root of roots.length > 0 ? roots : ["."]) {
    const kind = deleteKind(root, opts(rc));
    if (!kind || (kind === "project" && throwaway)) continue;
    rc.emit("bulk_delete", deleteSeverity(kind), "fs.find-delete", FIND_SUMMARY[kind](root));
  }
};

const RSYNC = {
  short: "eBfMT",
  long: [
    "--rsh",
    "--exclude",
    "--include",
    "--filter",
    "--files-from",
    "--exclude-from",
    "--include-from",
    "--rsync-path",
    "--log-file",
    "--password-file",
    "--port",
    "--timeout",
    "--bwlimit",
    "--chmod",
    "--chown",
    "--link-dest",
    "--backup-dir",
    "--suffix",
  ],
};

export const isRemoteSpec = (s: string): boolean =>
  /^rsync:\/\//.test(s) || /^(?:[^@/\s]+@)?[^/:\s]{2,}:/.test(s);

const rsyncDelete: ShellRule = (seg, rc) => {
  if (seg.prog !== "rsync" || !seg.args.some((a) => a.startsWith("--delete"))) return;
  const p = parseArgs(seg.args, RSYNC);
  const dest = p.pos[p.pos.length - 1];
  if (!dest || p.pos.length < 2 || isRemoteSpec(dest)) return;
  const kind = deleteKind(dest, opts(rc));
  if (!kind || kind === "glob") return;
  rc.emit(
    "bulk_delete",
    deleteSeverity(kind),
    "fs.rsync-delete",
    `Mirrors onto ${short(dest, 40)} with --delete, removing anything there that isn't in the source.`,
  );
};

const diskWipe: ShellRule = (seg, rc) => {
  const p = seg.prog;
  if (p.startsWith("mkfs") || p === "wipefs")
    rc.emit("bulk_delete", "critical", "fs.disk-wipe", "Formats a disk, erasing everything on it.");
  else if (
    p === "dd" &&
    seg.args.some((a) => /^of=\/dev\/(sd|hd|nvme|disk|rdisk|xvd|vd|mmcblk)/.test(a))
  )
    rc.emit(
      "bulk_delete",
      "critical",
      "fs.disk-wipe",
      "Overwrites a whole disk with dd, erasing everything on it.",
    );
  else if (
    p === "diskutil" &&
    /^(erase|zero|secureErase|partitionDisk|reformat)/i.test(seg.args[0] ?? "")
  )
    rc.emit("bulk_delete", "critical", "fs.disk-wipe", `Erases a disk (diskutil ${seg.args[0]}).`);
};

const DELETE_CODE =
  /\b(rmtree|rm_rf|rm_r|remove_entry_secure|rmSync|rmdirSync|rimraf|Deno\.remove|fs\.rm|promises\.rm)\s*\(/;
const HOME_CODE =
  /\b(homedir|Path\.home|Dir\.home)\s*\(|\b(environ|env|ENV)\s*\[\s*["']HOME["']\s*\]/;

/** `python -c "shutil.rmtree('/')"`, `node -e "fs.rmSync(os.homedir(), …)"`: judged like `rm -rf`. */
const codeDelete: ShellRule = (seg, rc) => {
  const code = inlineCode(seg);
  if (!code || !DELETE_CODE.test(code)) return;
  const targets = stringLiterals(code);
  if (HOME_CODE.test(code)) targets.push("~");
  for (const t of targets) {
    const kind = deleteKind(t, opts(rc));
    if (kind)
      rc.emit(
        "bulk_delete",
        deleteSeverity(kind),
        `fs.rm-${kind}`,
        deleteSummary(kind, t, rc.home),
      );
  }
};

export const fileRules: ShellRule[] = [rm, find, rsyncDelete, diskWipe, codeDelete];
