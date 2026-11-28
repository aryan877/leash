#!/bin/sh
# Safe, logged Flagsmith changes for an incident. Never prints credentials.
#
#   incident.sh plan   <flagsmith args...>  read-only: target's state now, the exact command, its undo
#   incident.sh apply  <flagsmith args...>  after a human "yes": runs it, prints one line, and appends
#                                           UTC time, command, before-state and undo to the note
#   incident.sh verify <identity>           one line, CONTAINED or NOT CONTAINED, also logged
#   incident.sh undo   list                 read-only: the note's undo commands, newest first
#                                           (replaying one through apply is logged as a revert)
#
# Understands: flag update|enable|disable|delete <feature> [--identifier X | --segment S], and
# api <path> -X PATCH|PUT -F key=value... (e.g. a trait). Other commands are run and logged as given.
# Env: INCIDENT_NOTE (./incident.md), FLAGSMITH_BIN (flagsmith), KILL_FLAG (leash_kill_switch), CAP_PREFIX (cap_)
set -u
[ $# -ge 2 ] || { sed -n '4,10p' "$0" >&2; exit 2; }
mode=$1; shift
fs=${FLAGSMITH_BIN:-flagsmith} note=${INCIDENT_NOTE:-incident.md}
kill=${KILL_FLAG:-leash_kill_switch} cap=${CAP_PREFIX:-cap_}
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
q() { case $1 in *[!A-Za-z0-9@%+=:,./_#-]*|'') printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")" ;; *) printf %s "$1" ;; esac; }
cmdline() { out=flagsmith; for a in "$@"; do out="$out $(q "$a")"; done; printf %s "$out"; }
log() { { [ -f "$note" ] && grep -q '^## Changes' "$note"; } || printf '\n## Changes (UTC, oldest first)\n\n' >>"$note"; printf '%s\n' "$@" >>"$note"; }

if [ "$mode" = undo ]; then # each line: run it as `incident.sh apply <args after "flagsmith">`
  sed -n 's/^  - undo: `\(.*\)`$/\1/p' "$note" | grep -Ev '^(see the undo table|unknown|none$)' | awk '{ l[NR] = $0 } END { for (i = NR; i > 0; i--) print l[i] }'; exit 0
fi
if [ "$mode" = verify ]; then
  jq="[.flags[] | select((.name|startswith(\"$cap\")) and .enabled) | .name] as \$on | .flags[\"$kill\"] as \$k
    | (if \$k.enabled and (\$on|length) == 0 then \"CONTAINED\" else \"NOT CONTAINED\" end)
      + \" kill=\(\$k.enabled) (\(\$k.reason)) caps_on=[\(\$on|join(\",\"))]\""
  r=$("$fs" evaluate --identity "$1" --no-input --jq "$jq" 2>&1 | head -1); t=$(now)
  echo "$t $1 $r"; log "- $t verify \`$1\`: $r"; exit 0
fi

# What is being changed?
kind=other feature= tflag= tval= keys= prev= method=
case "$1 ${2:-}" in "flag update"|"flag enable"|"flag disable"|"flag delete") kind=flag feature=${3:-} ;; esac
for a in "$@"; do
  case $prev in
    --identifier|-i) tflag=--identifier tval=$a ;;
    --segment) tflag=--segment tval=$a ;;
    -X|--method) method=$a ;;
    -F|--field|-f|--raw-field) keys="$keys ${a%%=*}" ;;
  esac
  prev=$a
done
[ "$1" = api ] && case $method in PATCH|PUT|patch|put) [ -n "$keys" ] && kind=patch ;; esac
tab=$(printf '\t')

case $kind in
  flag) # "<enabled>\t<value>\t<value is null>", empty when the override doesn't exist
    if [ -n "$tflag" ]; then before=$("$fs" flag get "$feature" "$tflag" "$tval" --no-input --jq '"\(.enabled)\t\(.value)\t\(.value==null)"' 2>/dev/null)
    else before=$("$fs" flag get "$feature" --no-input --jq '"\(.enabled)\t\(.value)\t\(.value==null)"' 2>/dev/null); fi
    if [ -z "$before" ] && [ -n "$tflag" ]; then desc="no override"; undo=$(cmdline flag delete "$feature" "$tflag" "$tval")
    elif [ -z "$before" ]; then desc="feature not found"; undo=none
    else
      on=${before%%"$tab"*} rest=${before#*"$tab"}; val=${rest%"$tab"*} isnull=${rest##*"$tab"}
      desc="on=$on value=$(q "$val")"; [ "$on" = true ] && sw=--enable || sw=--disable
      undo="flagsmith flag update $(q "$feature")"; [ -n "$tflag" ] && undo="$undo $tflag $(q "$tval")"
      undo="$undo $sw"; [ "$isnull" = true ] || undo="$undo --value $(q "$val")"
    fi ;;
  patch) # the same fields, read from the same path before the write
    jq=; for k in $keys; do jq="$jq${jq:+, }\"$k=\\(.$k)\""; done
    before=$("$fs" api "$2" --no-input --jq "[$jq] | join(\"\\t\")" 2>&1 | head -1)
    desc="$(printf %s "$before" | tr '\t' ' ')"; undo="flagsmith api $(q "$2") -X $method"
    case $before in Error*|'') desc="could not read before-state: $desc"; undo="unknown (read $2 first)" ;;
      *) IFS=$tab; for kv in $before; do undo="$undo -F $(q "$kv")"; done; unset IFS ;; esac ;;
  *) desc="(no preview for this command)"; undo="see the undo table in SKILL.md" ;;
esac

ran="$(cmdline "$@") --no-input"; [ $kind = flag ] && ran="$ran --yes"
if [ "$mode" = plan ]; then
  echo "NOW   ${feature:-${2:-}}${tval:+ @ $tval}: $desc"; echo "RUN   $ran"; echo "UNDO  $undo"; exit 0
fi
[ "$mode" = apply ] || { echo "mode must be plan, apply or verify" >&2; exit 2; }

t=$(now)
if [ $kind = flag ]; then out=$("$fs" "$@" --no-input --yes 2>&1); rc=$?
else out=$("$fs" "$@" --no-input 2>&1 >/dev/null); rc=$?; fi
line=$(printf '%s\n' "$out" | grep -m1 -E '^(✓|Error)' || printf '%s\n' "$out" | head -1)
[ $rc -eq 0 ] && status=ok || status="FAILED (exit $rc)"
# Replaying a logged undo is a revert: its own inverse is logged as "redo" so `undo list` skips it.
label=undo; [ -f "$note" ] && grep -qxF "  - undo: \`$(cmdline "$@")\`" "$note" && label=redo status="$status, revert"
echo "$status $t ${line:-done}"
log "- $t **$status** \`$ran\`" "  - before: $desc" "  - $label: \`$undo\`"
exit $rc
