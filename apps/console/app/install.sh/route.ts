/**
 * GET /install.sh: the one-line installer the Agent tokens page shows.
 *
 *   curl -fsSL <console>/install.sh | sh -s -- --token lsh_… [--agent <agent|all>] [--project <dir>]
 *
 * POSIX sh, with this console's URL (LEASH_APP_URL, else the request's origin) and the gateway
 * hooks should call (LEASH_PUBLIC_GATEWAY_URL, else http://127.0.0.1:8788) baked in. It downloads
 * the leash binary from /cli/<file> (scripts/build-cli.ts), checks its sha256 against
 * /cli/manifest.json, and lets the binary do the rest (whoami, install, doctor).
 */

export const dynamic = "force-dynamic";

const DEFAULT_GATEWAY_URL = "http://127.0.0.1:8788";

function baseUrl(value: string | undefined, fallback: string): string {
  try {
    const url = new URL(value ?? fallback);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("not http");
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return fallback.replace(/\/+$/, "");
  }
}

/** Single-quoted for sh. */
const sh = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

export function GET(request: Request) {
  const origin = new URL(request.url).origin;
  const appUrl = baseUrl(process.env.LEASH_APP_URL, origin);
  const gatewayUrl = baseUrl(process.env.LEASH_PUBLIC_GATEWAY_URL, DEFAULT_GATEWAY_URL);
  return new Response(script(appUrl, gatewayUrl), {
    headers: {
      "content-type": "text/x-shellscript; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

// The script avoids ${…} so it can live in this template; only the two URLs are interpolated.
const script = (appUrl: string, gatewayUrl: string) => String.raw`#!/bin/sh
# Leash installer, served by the Leash console at ${appUrl}/install.sh
#
#   curl -fsSL ${appUrl}/install.sh | sh -s -- --token lsh_... [--agent <agent|all>] [--project <dir>] [--capture-prompts]
#
# 1. downloads the leash binary for this OS and CPU to ~/.leash/bin/leash and checks its sha256
# 2. checks the token with the Leash gateway, then writes ~/.leash/config.json (mode 600)
# 3. installs the Leash hook for each agent (user-level; one project's with --project)
# 4. runs leash doctor
# Safe to re-run. Undo: ~/.leash/bin/leash uninstall
set -e

LEASH_APP_URL=${sh(appUrl)}
LEASH_GATEWAY_URL=${sh(gatewayUrl)}
AGENTS='claude-code cursor codex gemini copilot opencode'

if [ -t 1 ] && [ -z "$NO_COLOR" ]; then
  B=$(printf '\033[1m'); D=$(printf '\033[2m'); R=$(printf '\033[31m'); G=$(printf '\033[32m'); N=$(printf '\033[0m')
else
  B=''; D=''; R=''; G=''; N=''
fi
# UTF-8 bytes, so this script stays ASCII whatever serves or transpiles it.
CHECK=$(printf '\342\234\223'); ARROW=$(printf '\342\206\222'); DOT=$(printf '\302\267')
ok() { printf '%s%s%s %s\n' "$G" "$CHECK" "$N" "$*"; }
say() { printf '%s  %s%s\n' "$D" "$*" "$N"; }
fail() { printf '%sleash install: %s%s\n' "$R" "$*" "$N" >&2; exit 1; }

usage() {
  cat <<EOF
Install Leash: every dangerous AI-agent action goes through your team's Flagsmith first.

  curl -fsSL $LEASH_APP_URL/install.sh | sh -s -- --token lsh_... [options]

  --token lsh_...    an agent token from $LEASH_APP_URL (Agent tokens). Required.
  --agent <name>     claude-code, cursor, codex, gemini, copilot, opencode or all
                     (several with commas). Default: every agent found on this machine.
  --project <dir>    hook that project's agent config instead of your user config.
  --capture-prompts  also send your prompts (up to 2,000 chars each) to the session timeline.
                     Off by default; re-run without it to stop.
  --gateway <url>    the Leash gateway hooks call. Default: $LEASH_GATEWAY_URL

macOS or Linux. Installs ~/.leash/bin/leash. Undo: ~/.leash/bin/leash uninstall
EOF
}

token=''; agent=''; project=''; prompts=''
while [ $# -gt 0 ]; do
  case "$1" in
    --capture-prompts) prompts=--capture-prompts; shift; continue ;;
    --token|--agent|--project|--gateway)
      [ $# -ge 2 ] || fail "$1 needs a value"
      opt=$1; val=$2; shift 2 ;;
    --token=*|--agent=*|--project=*|--gateway=*)
      opt=$(printf '%s' "$1" | cut -d= -f1); val=$(printf '%s' "$1" | cut -d= -f2-); shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail "unknown option $1 (see: sh -s -- --help)" ;;
  esac
  case "$opt" in
    --token) token=$val ;;
    --agent) agent=$val ;;
    --project) project=$val ;;
    --gateway) LEASH_GATEWAY_URL=$(printf '%s' "$val" | sed 's#/*$##') ;;
  esac
done

if [ -z "$token" ]; then
  usage >&2
  fail "--token is required. Create an agent token at $LEASH_APP_URL (Agent tokens)."
fi
case "$token" in
  lsh_*) ;;
  *) fail "that isn't an agent token (they start with lsh_). Copy it from $LEASH_APP_URL (Agent tokens)." ;;
esac
printf '%s' "$token" | grep -Eq '^lsh_[A-Za-z0-9_-]+$' || fail "that token has characters agent tokens never have; copy it again."
{ [ -n "$HOME" ] && [ -d "$HOME" ]; } || fail "HOME isn't set to a folder."

agents=''
if [ -n "$agent" ]; then
  for a in $(printf '%s' "$agent" | tr ',' ' '); do
    if [ "$a" = all ]; then agents=$AGENTS; break; fi
    case " $AGENTS " in
      *" $a "*) agents="$agents $a" ;;
      *) fail "unknown agent '$a'. Use one of: $AGENTS, all." ;;
    esac
  done
fi
if [ -n "$project" ]; then
  [ -d "$project" ] || fail "--project $project isn't a folder."
  project=$(cd "$project" && pwd -P)
  set -- --project "$project"
else
  set -- --global
fi

case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) fail "Leash runs on macOS and Linux, not $(uname -s). On Windows, run this inside WSL." ;;
esac
case "$(uname -m)" in
  arm64|aarch64) arch=arm64 ;;
  x86_64|amd64) arch=x64 ;;
  *) fail "there's no Leash build for $(uname -m) CPUs yet (only arm64 and x64)." ;;
esac
# An x64 shell under Rosetta on Apple silicon: the native build is the right one.
if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then
  arch=arm64
fi
if [ "$os" = linux ] && ls /lib/ld-musl-* >/dev/null 2>&1; then
  fail "this Linux uses musl (Alpine, for example); Leash's Linux builds need glibc for now."
fi
asset="leash-$os-$arch"

command -v curl >/dev/null 2>&1 || fail "curl is required."
if command -v sha256sum >/dev/null 2>&1; then
  sha() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
  sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
  fail "sha256sum or shasum is needed to verify the download."
fi

printf '%sLeash%s installer %s%s %s %s %s-%s%s\n' "$B" "$N" "$D" "$DOT" "$LEASH_APP_URL" "$DOT" "$os" "$arch" "$N"

# 1. The binary, verified against the manifest.
manifest=$(curl -fsSL "$LEASH_APP_URL/cli/manifest.json" 2>/dev/null) ||
  fail "couldn't fetch $LEASH_APP_URL/cli/manifest.json. Is the console up, and were the binaries built there (bun run build:cli)?"
want=$(printf '%s\n' "$manifest" | grep "\"name\":\"$asset\"" | sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p' | head -n 1)
version=$(printf '%s\n' "$manifest" | sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' | head -n 1)
printf '%s' "$want" | grep -Eq '^[0-9a-f]{64}$' || fail "this Leash build has no $asset binary."

dir="$HOME/.leash"
bin="$dir/bin/leash"
mkdir -p "$dir/bin"
chmod 700 "$dir"
if [ -f "$bin" ] && [ "$(sha "$bin")" = "$want" ]; then
  ok "leash $version is already at $bin (sha256 matches)"
else
  tmp="$dir/bin/.leash-download.$$"
  trap 'rm -f "$tmp"' EXIT
  if [ -t 2 ]; then progress=--progress-bar; else progress=-sS; fi
  say "downloading $asset ($version)"
  curl -fL $progress -o "$tmp" "$LEASH_APP_URL/cli/$asset" || fail "the download of $LEASH_APP_URL/cli/$asset failed."
  got=$(sha "$tmp")
  [ "$got" = "$want" ] || fail "checksum mismatch for $asset (expected $want, got $got). Not installing it."
  chmod 755 "$tmp"
  if [ "$os" = darwin ] && command -v xattr >/dev/null 2>&1; then
    xattr -d com.apple.quarantine "$tmp" 2>/dev/null || true
  fi
  mv -f "$tmp" "$bin"
  trap - EXIT
  ok "leash $version $ARROW $bin (sha256 verified)"
fi
"$bin" version >/dev/null 2>&1 || fail "$bin doesn't run on this machine."

# 2. The token, checked before anything is written with it.
who=$(LEASH_GATEWAY_URL="$LEASH_GATEWAY_URL" LEASH_TOKEN="$token" LEASH_APP_URL="$LEASH_APP_URL" NO_COLOR=1 "$bin" whoami 2>&1) ||
  fail "$(printf '%s' "$who" | sed 's/^leash: //')"
ok "token works: $who"

cfg="$dir/config.json"
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
(
  umask 077
  printf '{\n  "appUrl": "%s",\n  "gatewayUrl": "%s",\n  "token": "%s"\n}\n' \
    "$(esc "$LEASH_APP_URL")" "$(esc "$LEASH_GATEWAY_URL")" "$token" >"$cfg.tmp"
)
chmod 600 "$cfg.tmp"
if [ -f "$cfg" ] && cmp -s "$cfg.tmp" "$cfg"; then
  rm -f "$cfg.tmp"
  chmod 600 "$cfg"
  ok "config $cfg is current (mode 600)"
else
  mv -f "$cfg.tmp" "$cfg"
  ok "config $ARROW $cfg (mode 600)"
fi

# 3. The hooks. The binary knows every agent's config format and leaves other entries alone.
printf '\n'
if [ -z "$agents" ]; then
  "$bin" install detected "$@" $prompts ||
    fail "found no agent to put on a Leash (looked for Claude Code, Cursor, Codex, Gemini CLI, Copilot CLI, OpenCode). Name one: --agent claude-code"
else
  # shellcheck disable=SC2086
  "$bin" install $agents "$@" $prompts || fail "installing the hooks failed (see above)."
fi

# 4. Check it all from the binary's point of view.
printf '\n'
"$bin" doctor "$@" || fail "leash doctor found a problem (above)."

# Quoted, so the commands still copy-paste when HOME or the project path has spaces.
if [ "$1" = --project ]; then undo="\"$bin\" uninstall --project \"$project\""; else undo="\"$bin\" uninstall"; fi
printf '\n%sLeash is on.%s Risky agent actions now ask your Flagsmith first; approvals appear at %s\n' "$B" "$N" "$LEASH_APP_URL"
say "undo:        $undo   (removes only Leash's hook entries)"
say "remove all:  $undo && rm -rf \"$dir\""
case ":$PATH:" in
  *":$dir/bin:"*) ;;
  *) say "optional:    export PATH=\"$dir/bin:\$PATH\"   to type leash doctor, leash whoami, leash status" ;;
esac
`;
