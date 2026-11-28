#!/bin/sh
# Reproduces DEMO.md: stages a disposable identity, runs the skill steps while counting output bytes, undoes,
# deletes the identity. Writes ONLY to claude-code@skill-demo. Run from the Leash repo root:
#   bun skills/leash-incident/scripts/leash-env.ts aryan-s-team -- sh skills/leash-incident/examples/demo-run.sh
# Edit P and E below for another project/environment.
set -u
T=/tmp/leash-skill-demo/transcript.md; B=/tmp/leash-skill-demo/bytes.tsv
: > "$T"; printf 'step\tcmd_bytes\tout_bytes\n' > "$B"
export FLAGSMITH_NO_INPUT=1 X=skills/leash-incident/scripts/incident.sh
mkdir -p skills/leash-incident/examples
export INCIDENT_NOTE=skills/leash-incident/examples/incident-skill-demo.md I='claude-code@skill-demo'
rm -f "$INCIDENT_NOTE"
P=8 E=eUfxCEghy6WumXCbHFCdu8

# step <label> <<'CMD' ... CMD   (counted; output captured; evaluated in this shell)
step() {
  label=$1; cmd=$(cat)
  out=$(eval "$cmd" 2>&1)
  cb=$(printf '%s' "$cmd" | wc -c | tr -d ' '); ob=$(printf '%s' "$out" | wc -c | tr -d ' ')
  printf '%s\t%s\t%s\n' "$label" "$cb" "$ob" >> "$B"
  { printf '### %s  (%s B out)\n```sh\n$ %s\n%s\n```\n\n' "$label" "$ob" "$cmd" "$out"; } >> "$T"
  LAST=$out
}

echo "== staging (not counted)" >> "$T"
SID=$(flagsmith api "api/v1/environments/$E/identities/" -F identifier="$I" --jq .id)
STID=$(flagsmith api "api/v1/environments/$E/identities/$SID/traits/" -F trait_key=trust -F value_type=int -F integer_value=2 --jq .id)
flagsmith api "api/v1/environments/$E/identities/$SID/traits/" -F trait_key=tool -F value_type=unicode -F string_value=claude-code --jq .id >/dev/null
flagsmith flag enable cap_prod_db_write --identifier "$I" --no-input --yes >/dev/null 2>&1
flagsmith flag enable cap_secrets_read --identifier "$I" --no-input --yes >/dev/null 2>&1
printf 'staged identity %s (id %s), trust trait id %s, grants cap_prod_db_write + cap_secrets_read\n\n' "$I" "$SID" "$STID" >> "$T"
date -u +%Y-%m-%dT%H:%M:%SZ > /tmp/leash-skill-demo/started

step "0 context" <<'CMD'
flagsmith config --jq '"\(.apiUrl.value) project=\(.project.value) env=\(.environment.name) \(.environment.value)"'
CMD
step "1a orient: cap flags + kill switch" <<'CMD'
flagsmith flag list --jq '[.[] | select((.feature|test("^cap_|^leash_kill")) and (.enabled or .identity_overrides>0 or .segment_overrides>0 or .feature=="leash_kill_switch")) | "\(.feature) on=\(.enabled) ids=\(.identity_overrides) segs=\(.segment_overrides)"]'
CMD
step "1b orient: unhealthy now" <<'CMD'
flagsmith api "api/v1/projects/$P/feature-health/events/" --jq '[.[] | select(.type=="UNHEALTHY") | "\(.feature) \(.created_at[:16]) \(.reason.text_blocks[0].text[:200])"]'
CMD
step "2a trace: who holds cap_prod_db_write" <<'CMD'
flagsmith flag list --feature cap_prod_db_write --identities --jq '[.[] | "\(.identifier) on=\(.enabled)"]'
CMD
step "2b trace: the agent's overrides" <<'CMD'
flagsmith evaluate --identity "$I" --jq '[.flags[] | select(.reason|endswith("identity_overrides")) | "\(.name)=\(.enabled)"]'
CMD
step "2c trace: identity id" <<'CMD'
flagsmith api "api/v1/environments/$E/identities/?q=%22$I%22" --jq '.results[0].id'
CMD
ID=$LAST
step "2d trace: segments" <<'CMD'
flagsmith api "api/v1/projects/$P/segments/?identity=$ID" --jq '[.results[].name]'
CMD
step "2e trace: trust trait" <<'CMD'
flagsmith api "api/v1/environments/$E/identities/$ID/traits/" --jq '[.results[] | select(.trait_key=="trust") | "\(.id) \(.integer_value)"]'
CMD
TID=${LAST#\[\"}; TID=${TID%% *}
OPENED=$(cat /tmp/leash-skill-demo/started)
cat > "$INCIDENT_NOTE" <<NOTE
# Incident demo-1: claude-code@skill-demo, prod migration with prod as shadow DB
- Opened $OPENED by the leash-incident skill for Aryan. Flagsmith http://localhost:8030 project 8, env Agents ($E)
- Trigger (simulated human report): "skill-demo ran prisma migrate diff against prod, stop it"
- Scope: claude-code@skill-demo; grants cap_prod_db_write, cap_secrets_read; trust 2; segments trusted-agents
## Follow-up
- [ ] Root cause from Leash Activity / the session log  - [ ] Release or keep stopped  - [ ] Rule or policy fix
NOTE
printf '### note header written (%s B, agent-authored)\n\n' "$(wc -c < "$INCIDENT_NOTE" | tr -d ' ')" >> "$T"
printf 'note header\t%s\t0\n' "$(wc -c < "$INCIDENT_NOTE" | tr -d ' ')" >> "$B"

step "3 plan: per-agent stop" <<'CMD'
$X plan flag update leash_kill_switch --enable --value "Stopped: incident demo-1, prod migration" --identifier "$I"
CMD
step "3 apply: per-agent stop" <<'CMD'
$X apply flag update leash_kill_switch --enable --value "Stopped: incident demo-1, prod migration" --identifier "$I"
CMD
step "4a plan: revoke cap_prod_db_write" <<'CMD'
$X plan flag delete cap_prod_db_write --identifier "$I"
CMD
step "4a apply: revoke cap_prod_db_write" <<'CMD'
$X apply flag delete cap_prod_db_write --identifier "$I"
CMD
step "4b plan: revoke cap_secrets_read" <<'CMD'
$X plan flag delete cap_secrets_read --identifier "$I"
CMD
step "4b apply: revoke cap_secrets_read" <<'CMD'
$X apply flag delete cap_secrets_read --identifier "$I"
CMD
step "4c plan: lower trust" <<'CMD'
$X plan api "api/v1/environments/$E/identities/$ID/traits/$TID/" -X PATCH -F integer_value=0
CMD
step "4c apply: lower trust" <<'CMD'
$X apply api "api/v1/environments/$E/identities/$ID/traits/$TID/" -X PATCH -F integer_value=0
CMD
step "5a verify" <<'CMD'
$X verify "$I"
CMD
step "5b verify: segments" <<'CMD'
flagsmith api "api/v1/projects/$P/segments/?identity=$ID" --jq '[.results[].name]'
CMD
step "6 trail: GitHub remote? (issue not filed: no human yes)" <<'CMD'
git remote get-url origin
CMD

step "7a undo list" <<'CMD'
$X undo list
CMD
UNDOS=$LAST
n=0
OLDIFS=$IFS; IFS='
'
for u in $UNDOS; do
  IFS=$OLDIFS; n=$((n+1)); args=${u#flagsmith }
  step "7b plan undo $n" <<CMD
\$X plan $args
CMD
  step "7b apply undo $n" <<CMD
\$X apply $args
CMD
  IFS='
'
done
IFS=$OLDIFS
step "7c verify after undo" <<'CMD'
$X verify "$I"
CMD
step "7d segments after undo" <<'CMD'
flagsmith api "api/v1/projects/$P/segments/?identity=$ID" --jq '[.results[].name]'
CMD

echo "== teardown (not counted)" >> "$T"
flagsmith api "api/v1/environments/$E/identities/$SID/" -X DELETE -i 2>&1 | head -1 >> "$T"
flagsmith api "api/v1/environments/$E/identities/?q=%22$I%22" --jq '"demo identity matches left: \(.count)"' >> "$T"
flagsmith flag list --jq '[.[] | select(.enabled or .identity_overrides>0 or .segment_overrides>0 or .feature=="leash_kill_switch") | "\(.feature) on=\(.enabled) ids=\(.identity_overrides) segs=\(.segment_overrides) v=\(.value)"]' >> "$T"
flagsmith api "api/v1/environments/$E/identities/" --jq '"identities: \(.count)"' >> "$T"
