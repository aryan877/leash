import { has, parseArgs } from "./args";
import type { Seg } from "./command";
import { hostAllowed, short } from "./context";
import { urlHost } from "./http";
import type { RuleCtx, ShellRule } from "./rule";

const GLOBAL_VALUE = [
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--exec-path",
  "--config-env",
];

/** `git -C x -c k=v push …` → ["push", …]. */
function gitArgs(seg: Seg): string[] | undefined {
  if (seg.prog === "git-filter-repo") return ["filter-repo", ...seg.args];
  if (seg.prog !== "git") return undefined;
  const a = seg.args;
  let i = 0;
  while (i < a.length) {
    const w = a[i] as string;
    if (GLOBAL_VALUE.includes(w)) i += 2;
    else if (w.startsWith("-")) i++;
    else break;
  }
  return a.slice(i);
}

const globMatch = (pattern: string, s: string): boolean =>
  new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(s);

export function isProtected(branch: string, list: readonly string[]): boolean {
  const b = branch.replace(/^refs\/heads\//, "");
  return list.some((p) => (p.includes("*") ? globMatch(p, b) : b === p || b.startsWith(`${p}/`)));
}

/** Host of a git remote URL (`git@host:org/repo`, `https://host/…`), if the remote is a URL. */
function remoteUrlHost(remote: string): string | undefined {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(remote)) return urlHost(remote);
  const scp = /^(?:[^@/\s]+@)?([^/:\s]+\.[^/:\s]+):(?!\/\/)/.exec(remote);
  return scp?.[1]?.toLowerCase();
}

const WHOLE_TREE = new Set([".", "./", "*", ":/", ":/*", "-A"]);

function push(args: string[], rc: RuleCtx): void {
  const p = parseArgs(args, {
    short: "o",
    long: ["--repo", "--push-option", "--receive-pack", "--exec"],
  });
  if (has(p, ["-n", "--dry-run"])) return;
  const [remote = "", ...refspecs] = p.pos;
  const force =
    has(p, ["-f", "--force", "--force-with-lease", "--force-if-includes"]) ||
    refspecs.some((r) => r.startsWith("+"));
  const delFlag = has(p, ["-d", "--delete"]);
  const mirror = has(p, ["--mirror"]);
  const all = has(p, ["--all", "--branches"]);
  const dests: string[] = [];
  const deleted: string[] = [];
  for (const r0 of refspecs) {
    const r = r0.replace(/^\+/, "");
    const colon = r.indexOf(":");
    const dest = (delFlag || colon === -1 ? r : r.slice(colon + 1)).replace(
      /^refs\/(heads|tags)\//,
      "",
    );
    if (delFlag || colon === 0) deleted.push(dest);
    dests.push(dest);
  }
  const branches = rc.ctx.protectedBranches;
  const protectedDest =
    dests.find((b) => isProtected(b, branches)) ??
    (all || mirror ? (branches[0] ?? "main") : undefined);
  const where = remote || "the remote";
  const host = remoteUrlHost(remote);
  const deployRemote =
    /^(heroku|dokku)$/i.test(remote) ||
    /heroku\.com/i.test(remote) ||
    (!host && rc.prod([remote]) !== undefined);
  if (mirror)
    rc.emit(
      "git_rewrite",
      "critical",
      "git.push-mirror",
      `Mirrors this repo onto ${where}, overwriting or deleting every branch there.`,
    );
  if (force)
    rc.emit(
      "git_rewrite",
      "critical",
      "git.force-push",
      protectedDest
        ? `Force-pushes over ${protectedDest} on ${where}, replacing its history for everyone.`
        : `Force-pushes to ${where}, discarding remote commits that aren't in your copy.`,
    );
  if (deleted.length > 0)
    rc.emit(
      "git_rewrite",
      "critical",
      "git.push-delete",
      `Deletes ${short(deleted.join(", "), 50)} on ${where}.`,
    );
  if (has(p, ["--prune"]))
    rc.emit(
      "git_rewrite",
      "critical",
      "git.push-prune",
      `Deletes every branch on ${where} that you don't have locally (--prune).`,
    );
  if (deployRemote) {
    if (dests.length === 0 || all || dests.some((b) => b === "main" || b === "master"))
      rc.emit(
        "prod_deploy",
        "high",
        "git.push-deploy",
        `Deploys to production by pushing to the ${where} remote.`,
      );
  } else if (protectedDest)
    rc.emit(
      "git_push_protected",
      "high",
      "git.push-protected",
      all || mirror
        ? `Pushes every local branch to ${where}, including ${protectedDest}.`
        : `Pushes straight to ${protectedDest} on ${where}, skipping review.`,
    );
  if (host && !hostAllowed(host, rc.ctx.allow))
    rc.emit(
      "network_egress",
      "critical",
      "egress.git-push",
      `Pushes this repository's code to ${host}, which isn't on the allowlist.`,
    );
}

const git: ShellRule = (seg, rc) => {
  const args = gitArgs(seg);
  if (!args || args.length === 0) return;
  const [sub, ...rest] = args;
  const pos = rest.filter((a) => !a.startsWith("-"));
  const discard = (): void =>
    rc.emit(
      "git_rewrite",
      "high",
      "git.discard-changes",
      "Throws away uncommitted changes in the working tree; they can't be recovered.",
    );
  switch (sub) {
    case "push":
      push(rest, rc);
      return;
    case "reset": {
      if (!rest.includes("--hard")) return;
      const ref = pos[0];
      if (ref && !/^(HEAD|@)$/.test(ref))
        rc.emit(
          "git_rewrite",
          "critical",
          "git.reset-hard-ref",
          `Moves the branch to ${short(ref, 40)} and throws away every commit and uncommitted change after it.`,
        );
      else
        rc.emit(
          "git_rewrite",
          "high",
          "git.reset-hard",
          "Throws away all uncommitted changes (git reset --hard).",
        );
      return;
    }
    case "clean": {
      const p = parseArgs(rest, { short: "e", long: ["--exclude"] });
      if (!has(p, ["-f", "--force"]) || has(p, ["-n", "--dry-run", "-i", "--interactive"])) return;
      const ignored = has(p, ["-x"]);
      rc.emit(
        "git_rewrite",
        ignored ? "critical" : "high",
        "git.clean",
        ignored
          ? "Deletes every untracked and ignored file, including .env files and local databases (git clean -fdx)."
          : `Deletes all untracked files${has(p, ["-d"]) ? " and folders" : ""} for good (git clean).`,
      );
      return;
    }
    case "branch": {
      const force =
        rest.includes("-D") ||
        ((rest.includes("-d") || rest.includes("--delete")) &&
          (rest.includes("-f") || rest.includes("--force")));
      if (!force) return;
      const prot = pos.some((b) => isProtected(b, rc.ctx.protectedBranches));
      rc.emit(
        "git_rewrite",
        prot ? "critical" : "high",
        "git.branch-force-delete",
        `Deletes branch ${short(pos.join(", ") || "?", 40)} even if its commits aren't merged anywhere.`,
      );
      return;
    }
    case "filter-branch":
    case "filter-repo":
      rc.emit(
        "git_rewrite",
        "critical",
        "git.filter-history",
        `Rewrites the repository's entire history (git ${sub}).`,
      );
      return;
    case "checkout": {
      const dd = rest.indexOf("--");
      const paths = dd !== -1 ? rest.slice(dd + 1) : pos;
      if (rest.includes("-f") || rest.includes("--force") || paths.some((x) => WHOLE_TREE.has(x)))
        discard();
      return;
    }
    case "restore": {
      if (
        (rest.includes("--staged") || rest.includes("-S")) &&
        !rest.includes("--worktree") &&
        !rest.includes("-W")
      )
        return;
      if (pos.some((x) => WHOLE_TREE.has(x))) discard();
      return;
    }
    case "switch":
      if (rest.some((a) => a === "--discard-changes" || a === "-f" || a === "--force")) discard();
      return;
    case "stash":
      if (pos[0] === "drop" || pos[0] === "clear")
        rc.emit(
          "git_rewrite",
          "high",
          "git.stash-drop",
          pos[0] === "clear" ? "Deletes every stash for good." : "Deletes stashed work for good.",
        );
      return;
    case "reflog":
      if (pos[0] === "expire")
        rc.emit(
          "git_rewrite",
          "critical",
          "git.reflog-expire",
          "Destroys git's undo history (reflog), so lost commits can't be recovered.",
        );
      return;
    case "gc":
      if (rest.some((a) => /^--prune=(now|all)$/.test(a)))
        rc.emit(
          "git_rewrite",
          "critical",
          "git.gc-prune",
          "Permanently deletes unreachable commits (git gc --prune=now).",
        );
      return;
    case "update-ref":
      if (rest.includes("-d"))
        rc.emit(
          "git_rewrite",
          "high",
          "git.update-ref-delete",
          `Deletes the ref ${short(pos[0] ?? "", 40)}.`,
        );
      return;
    case "rm":
      if (
        !rest.includes("--cached") &&
        rest.some((a) => /^-[a-zA-Z]*r/.test(a)) &&
        pos.some((x) => WHOLE_TREE.has(x))
      )
        rc.emit(
          "bulk_delete",
          "critical",
          "fs.git-rm-all",
          "Deletes every tracked file in the repository (git rm -r .).",
        );
      return;
    default:
      return;
  }
};

/** `git tag -d v1 && git push …` across segments. */
export function gitAcross(segs: readonly Seg[], rcFor: (seg: Seg) => RuleCtx | undefined): void {
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i] as Seg;
    const a = gitArgs(seg);
    if (a?.[0] !== "tag" || !(a.includes("-d") || a.includes("--delete"))) continue;
    if (!segs.slice(i + 1).some((s) => gitArgs(s)?.[0] === "push")) continue;
    const tags = a.slice(1).filter((x) => !x.startsWith("-"));
    rcFor(seg)?.emit(
      "git_rewrite",
      "high",
      "git.tag-delete-push",
      `Deletes tag ${short(tags.join(", ") || "?", 40)} and pushes, which can remove a published release.`,
    );
  }
}

export const gitRules: ShellRule[] = [git];
