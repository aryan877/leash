#!/usr/bin/env bun
/**
 * `bun run build:cli`: standalone `leash` binaries (Bun runtime included, nothing else to install)
 * for every platform the installer supports, plus a manifest with their sha256.
 *
 *   dist/cli/leash-<os>-<arch>   darwin-arm64, darwin-x64, linux-x64, linux-arm64
 *   dist/cli/manifest.json       {name, version (git short sha), builtAt, files: [{name, sha256, bytes}]}
 *
 * The console serves them at /cli/<file>, and /install.sh downloads and verifies the right one.
 * The manifest keeps one file per line, so the POSIX installer can read it without jq.
 */
import { mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const entry = join(root, "packages", "hooks", "src", "cli.ts");
const out = join(root, "dist", "cli");
const targets = [
  ["darwin", "arm64"],
  ["darwin", "x64"],
  ["linux", "x64"],
  ["linux", "arm64"],
] as const;

const git = (...args: string[]) =>
  Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "ignore" })
    .stdout.toString()
    .trim();
const version = git("rev-parse", "--short", "HEAD") || "dev";
const dirty = git("status", "--porcelain", "--untracked-files=no").length > 0;

mkdirSync(out, { recursive: true });
console.log(`building leash ${version}${dirty ? " (uncommitted changes)" : ""} → ${out}`);

async function build(os: string, arch: string) {
  const name = `leash-${os}-${arch}`;
  const tmp = join(out, `.${name}.tmp`);
  const proc = Bun.spawn(
    [
      process.execPath,
      "build",
      entry,
      "--compile",
      `--target=bun-${os}-${arch}`,
      "--minify",
      "--define",
      `LEASH_VERSION=${JSON.stringify(version)}`,
      "--outfile",
      tmp,
    ],
    { cwd: root, stdout: "pipe", stderr: "pipe" },
  );
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) {
    rmSync(tmp, { force: true });
    throw new Error(`bun build for ${os}-${arch} failed:\n${stderr}`);
  }
  renameSync(tmp, join(out, name));
  const bytes = statSync(join(out, name)).size;
  const sha256 = new Bun.CryptoHasher("sha256")
    .update(await Bun.file(join(out, name)).arrayBuffer())
    .digest("hex");
  console.log(`  ✓ ${name.padEnd(20)} ${(bytes / 1024 / 1024).toFixed(1)} MB  sha256 ${sha256}`);
  return { name, os, arch, bytes, sha256 };
}

const files = [];
// One at a time: each target pulls its Bun runtime on first use, and they share a cache.
for (const [os, arch] of targets) files.push(await build(os, arch));

const manifest = [
  "{",
  `  "name": "leash",`,
  `  "version": ${JSON.stringify(version)},`,
  `  "dirty": ${dirty},`,
  `  "builtAt": ${JSON.stringify(new Date().toISOString())},`,
  `  "files": [`,
  files.map((f) => `    ${JSON.stringify(f)}`).join(",\n"),
  "  ]",
  "}",
  "",
].join("\n");
JSON.parse(manifest);
await Bun.write(join(out, "manifest.json"), manifest);
console.log(`  ✓ manifest.json`);
