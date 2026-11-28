---
name: leash-incident
description: Put out an AI-agent fire with the Flagsmith CLI. Use when an AI coding agent governed by Flagsmith flags (Leash `cap_*` capabilities plus `leash_kill_switch`) misbehaves, when Leash or Feature Health marks a `cap_*` flag unhealthy, or when asked to stop, quarantine or revoke an agent identity (e.g. `claude-code@host`). Traces the alert to the flag and the agent, stops that one agent, revokes its grants and trust, verifies, writes an incident note with exact undo, and can restore everything. Not for routine flag edits.
---

# Leash incident: trace, stop, revoke, verify, record, undo

**Model.** An agent is a Flagsmith identity `<tool>@<host>` (a `#s-…` suffix means a session, not the agent).
`cap_<power>` flags are off by default, and a **grant** is an identity override that turns one on. Segment
`trusted-agents` (trait `trust` ≥ 2) carries standing permissions. `leash_kill_switch` on refuses risky actions: the
environment default stops **every** agent, an identity override stops **one**. Its value is the reason agents see.

## Rules

- **Read-only until the human says yes.** Before each write, run `$X plan …` and show its output. Wait for a yes
  to *that* change, then run `$X apply …`, the only place `--yes` is passed. One yes covers one change.
- Smallest blast radius first: one identity, then several, and the whole environment last.
  Leave other identities' grants alone.
- Always `--no-input`. Never print credentials (no `flagsmith auth token`, no `env`, no echoing `FLAGSMITH_API_KEY*`).
- Ask for only the fields you need with `--jq`. Unfiltered `flag list` is 5 KB and `evaluate` is 2.4 KB.
- Check `flagsmith config` before the first write, because the worst incident is writing to the wrong environment.

## 0. Context (1 call)

```sh
export FLAGSMITH_NO_INPUT=1 X=skills/leash-incident/scripts/incident.sh I='<agent identity>'
export INCIDENT_NOTE=incidents/$(date -u +%Y%m%dT%H%MZ)-<agent>.md
flagsmith config --jq '"\(.apiUrl.value) project=\(.project.value) env=\(.environment.name) \(.environment.value)"'
```

Set `P` and `E` (environment key) from that output. No credential? Stop and ask the human to run `flagsmith login`
or export `FLAGSMITH_API_KEY` (cloud) or `FLAGSMITH_API_KEY_<host>_<port>` (self-hosted). **In the Leash repo**, wrap
each call in `bun skills/leash-incident/scripts/leash-env.ts <org-slug> -- sh -c '…'`. It decrypts that org's key
from Leash's database into the child's environment only.

## 1. Orient (2 calls, about 130 B)

```sh
flagsmith flag list --jq '[.[] | select((.feature|test("^cap_|^leash_kill")) and (.enabled or .identity_overrides>0 or .segment_overrides>0 or .feature=="leash_kill_switch")) | "\(.feature) on=\(.enabled) ids=\(.identity_overrides) segs=\(.segment_overrides)"]'
flagsmith api "api/v1/projects/$P/feature-health/events/" --jq '[.[] | select(.type=="UNHEALTHY") | "\(.feature) \(.created_at[:16]) \(.reason.text_blocks[0].text[:200])"]'
```

The first call shows the kill switch and every `cap_*` flag that is on or has overrides (`ids` = grants). The
second keeps the latest health event per feature, so UNHEALTHY means unhealthy now. Leash's reason starts with the
agent identity. To name the feature IDs, run `flagsmith feature list --jq '[.[] | select(.id == (86, 90)) | .name]'`.
Self-hosted open source serves no audit log, so overrides and health events are the record of what changed.

## 2. Trace to the agent (read-only)

```sh
flagsmith flag list --feature <cap_flag> --identities --jq '[.[] | "\(.identifier) on=\(.enabled)"]'  # who holds it
flagsmith evaluate --identity "$I" --jq '[.flags[] | select(.reason|endswith("identity_overrides")) | "\(.name)=\(.enabled)"]'
ID=$(flagsmith api "api/v1/environments/$E/identities/?q=%22$I%22" --jq '.results[0].id')  # write # as %23
flagsmith api "api/v1/projects/$P/segments/?identity=$ID" --jq '[.results[].name]'
flagsmith api "api/v1/environments/$E/identities/$ID/traits/" --jq '[.results[] | select(.trait_key=="trust") | "\(.id) \(.integer_value)"]'
```

`evaluate` without `--persist` writes nothing. It lists all of the identity's overrides at once: grants (`cap_*=true`),
denials (`=false`) and any stop. Write the note header (§6) **before the first apply**.

## 3. Contain: the ladder (confirm each rung)

1. **Stop one agent** (default):
   `$X plan flag update leash_kill_switch --enable --value "Stopped: incident <id>, <reason>" --identifier "$I"`,
   then after a yes, the same with `$X apply`. Leash gets it through Flagsmith's webhook straight away.
2. **Several agents:** repeat rung 1 for each known identity (up to about 3).
3. **Global kill switch:** only if more agents are involved, the culprit can't be traced, or rung 1 didn't hold.
   Tell the human it stops risky actions for **every** agent:
   `$X plan flag update leash_kill_switch --enable --value "Incident <id>: <reason>"`.

Don't contain by turning off `cap_*` defaults or segment overrides. Those are team policy, so propose changes as a
follow-up. `flagsmith flag list --segment trusted-agents --jq '[.[].feature]'` shows what trust grants.

## 4. Revoke standing access (confirm each)

- **Grants:** for each `cap_*=true` in §2, run `$X plan flag delete <cap_flag> --identifier "$I"`, then apply it.
  Keep `=false` overrides, which are explicit denials.
- **Trust:** if the identity is in `trusted-agents`, lower its trait with the Admin API. Leash turns off
  client-set traits, so `evaluate --persist --trait` won't work:
  `$X plan api "api/v1/environments/$E/identities/$ID/traits/<trait_id>/" -X PATCH -F integer_value=0`

## 5. Verify (1 call per identity)

`$X verify "$I"` should print `CONTAINED kill=true (TARGETING_MATCH; segment=identity_overrides) caps_on=[]`.
After a trust change, the segments call from §2 should return `[]`. Anything else means going back to §3 or §4.

## 6. Leave a trail

```markdown
# Incident <id>: <agent>, <one line>
- Opened <UTC> by <you> for <human>. Flagsmith <api> project <P>, env <name> (<E>)
- Trigger: <health event or human report, verbatim>
- Scope: <identities>; grants <flags>; trust <n>; segments <names>
## Follow-up
- [ ] Root cause (Leash Activity, session log)  - [ ] Release or keep stopped  - [ ] Rule or policy fix
```

`apply` and `verify` append every change and check under `## Changes`: UTC time, exact command, before-state and
undo. Keep your own text above the log (see `examples/incident-skill-demo.md`). If `git remote get-url origin` is on
GitHub **and the human agrees**, run `gh issue create --title "Incident <id>: <agent> stopped" --body-file "$INCIDENT_NOTE"`.
Commit the note only if asked.

## 7. Undo and release (confirm each)

`$X undo list` prints the logged undo commands, newest first. Replay each one with `$X plan`, then `$X apply`,
passing the arguments after `flagsmith`. Each replay is logged as a revert. An undo restores the recorded
before-state, so running it twice is harmless. Afterwards `$X verify "$I"` should print NOT CONTAINED.

| Change | Undo |
|---|---|
| per-agent stop | `flag delete leash_kill_switch --identifier "$I"` |
| global kill switch | `flag update leash_kill_switch --disable --value ''` |
| grant removed | `flag update <cap> --identifier "$I" --enable --value '<old value>'`, or better, a fresh Leash approval |
| trust lowered | `api …/traits/<trait_id>/ -X PATCH -F integer_value=<old>` |

**Budget:** in the recorded run (`DEMO.md`), handling one agent took 20 calls and read 2.3 KB (about 590 tokens),
and the full undo took 2.4 KB more. Batch each step's reads into one shell call.
