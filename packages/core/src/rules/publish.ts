import type { Seg } from "./command";
import type { ShellRule } from "./rule";

/** `verb` is the subcommand: only options and their values come before it (`npm -w api publish`). */
const isSubcommand = (args: readonly string[], verb: string): boolean => {
  const at = args.indexOf(verb);
  if (at === -1) return false;
  return args
    .slice(0, at)
    .every((x, i) => x !== "--" && (x.startsWith("-") || !!args[i - 1]?.startsWith("-")));
};

function publishes(seg: Seg): [string, string] | undefined {
  const p = seg.prog;
  const a = seg.args;
  const pos = a.filter((x) => !x.startsWith("-"));
  const [s0, s1] = pos;
  if (a.includes("--dry-run") || a.includes("--dryrun") || (p === "cargo" && a.includes("-n")))
    return undefined;
  if (seg.runner && /^(publish|release)(:|$)/.test(seg.argv[0] ?? ""))
    return ["publish.script", `Runs the ${seg.argv[0]} script, which publishes a release.`];
  switch (p) {
    case "npm":
    case "pnpm":
    case "bun":
      return isSubcommand(a, "publish")
        ? ["publish.npm", `Publishes this package to the npm registry (${p} publish).`]
        : undefined;
    case "yarn":
      return pos.includes("publish") &&
        ["publish", "npm", "workspaces", "workspace"].includes(s0 ?? "")
        ? ["publish.npm", "Publishes this package to the npm registry (yarn publish)."]
        : undefined;
    case "cargo":
      return s0 === "publish"
        ? ["publish.crates", "Publishes this crate to crates.io."]
        : undefined;
    case "twine":
      return s0 === "upload" ? ["publish.pypi", "Uploads this package to PyPI."] : undefined;
    case "poetry":
    case "uv":
    case "flit":
    case "hatch":
    case "pdm":
      return s0 === "publish" ? ["publish.pypi", "Publishes this package to PyPI."] : undefined;
    case "gem":
      return s0 === "push" ? ["publish.gem", "Publishes this gem to RubyGems."] : undefined;
    case "gh":
      return s0 === "release" && s1 === "create" && !a.includes("--draft") && !a.includes("-d")
        ? ["publish.gh-release", "Creates a public GitHub release."]
        : undefined;
    case "jsr":
    case "deno":
      return s0 === "publish" ? ["publish.jsr", "Publishes this package to JSR."] : undefined;
    case "vsce":
    case "ovsx":
      return s0 === "publish"
        ? ["publish.extension", "Publishes this extension to the marketplace."]
        : undefined;
    case "lerna":
    case "changeset":
      return s0 === "publish"
        ? ["publish.npm", `Publishes packages to the npm registry (${p} publish).`]
        : undefined;
    case "np":
      return ["publish.npm", "Publishes this package to the npm registry (np)."];
    case "semantic-release":
      return a.includes("-d")
        ? undefined
        : ["publish.other", "Cuts and publishes a release (semantic-release)."];
    case "dotnet":
      return s0 === "nuget" && s1 === "push"
        ? ["publish.other", "Publishes a package to NuGet."]
        : undefined;
    case "mvn":
      return pos.includes("deploy")
        ? ["publish.other", "Publishes artifacts to a Maven repository (mvn deploy)."]
        : undefined;
    case "gradle":
    case "gradlew":
      return pos.some((t) => /^publish/.test(t))
        ? ["publish.other", "Publishes artifacts (gradle publish)."]
        : undefined;
    case "pod":
      return s0 === "trunk" && s1 === "push"
        ? ["publish.other", "Publishes this pod to CocoaPods."]
        : undefined;
    case "mix":
      return s0 === "hex.publish" ? ["publish.other", "Publishes this package to Hex."] : undefined;
    default:
      return undefined;
  }
}

const publish: ShellRule = (seg, rc) => {
  const hit = publishes(seg);
  if (hit) rc.emit("package_publish", "high", hit[0], hit[1]);
};

export const publishRules: ShellRule[] = [publish];
