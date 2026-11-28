# Demo run: leash-incident

One real run of the skill against Leash's self-hosted Flagsmith. Everything ran on a disposable identity made for
the run, and the run left the org as it found it.

- **When:** 2026-11-28, 19:23:31 to 19:24:06 UTC (35 s). Flagsmith CLI v2.0.0 (`.tools/bin/flagsmith`).
- **Where:** `http://localhost:8030`, org "Leash · aryan-s-team" (Leash slug `aryan-s-team`), project 8 "Leash",
  environment "Agents" (`eUfxCEghy6WumXCbHFCdu8`).
- **Target:** `claude-code@skill-demo`, created for this run with `trust=2` (so it was in `trusted-agents`) and two
  grants (`cap_prod_db_write`, `cap_secrets_read`), then deleted. No real agent identity was written to.
- **Credentials:** `bun skills/leash-incident/scripts/leash-env.ts aryan-s-team -- sh <driver>`. The org's admin key
  was decrypted from Leash's Postgres into the child's `FLAGSMITH_API_KEY_localhost_8030` and never printed.
  `flagsmith auth status` showed that variable as the credential source, scoped to that one organisation.
- **Confirmations:** the lead's brief approved each write on the disposable identity in advance. Every `apply`
  came after its `plan`, in the order the skill prescribes. **The global kill switch was not touched.**
- **Trigger:** no feature was UNHEALTHY at run time, so the trigger was a simulated human report naming the agent.
- **Reproduce:** `bun skills/leash-incident/scripts/leash-env.ts aryan-s-team -- sh skills/leash-incident/examples/demo-run.sh`
  from the repo root. It writes only to the disposable identity.

## Token count

The count is the bytes of stdout and stderr the agent reads from each command, with tokens taken as bytes/4,
rounded up per step. Staging and teardown are not counted.

| Part | CLI calls | Output read | ≈ tokens |
|---|---|---|---|
| Incident: orient, trace, stop, revoke 2 grants and trust, verify, trail | 20 | 2,322 B | **589** |
| Full undo and re-verify | 11 | 2,401 B | 604 |
| **Whole run** | **31** | **4,723 B** | **1,193** |

The commands the agent typed came to 3,388 B (about 850 tokens), including the 559 B note header. `SKILL.md` is
7.6 KB (about 1,900 tokens) when loaded.

For comparison, the unfiltered versions of the same reads, measured on this org:

| Read | Unfiltered | Skill's `--jq` |
|---|---|---|
| `flag list --json` | 5,242 B | 126 B |
| `evaluate --identity … --json` | 2,403 B | 50 B (overrides) / 120 B (verify) |
| `api …/feature-health/events/` | 1,831 B | 2 B |
| `api …/identities/` (one page) | 9,371 B | 3 B (`?q=` exact match, id only) |

The `plan` and `apply` lines make up most of the remaining output (about 300 B and 150 B each). They are the
safety record: the before-state, the exact command and the undo.

### Per step

| Step | Command bytes | Output bytes | ≈ tokens |
|---|---|---|---|
| 0 context | 115 | 65 | 17 |
| 1a orient: cap flags + kill switch | 261 | 126 | 32 |
| 1b orient: unhealthy now | 172 | 2 | 1 |
| 2a trace: who holds cap_prod_db_write | 107 | 77 | 20 |
| 2b trace: the agent's overrides | 126 | 50 | 13 |
| 2c trace: identity id | 83 | 3 | 1 |
| 2d trace: segments | 82 | 18 | 5 |
| 2e trace: trust trait | 140 | 9 | 3 |
| note header | 559 | 0 | 0 |
| 3 plan: per-agent stop | 115 | 302 | 76 |
| 3 apply: per-agent stop | 116 | 180 | 45 |
| 4a plan: revoke cap_prod_db_write | 55 | 337 | 85 |
| 4a apply: revoke cap_prod_db_write | 56 | 147 | 37 |
| 4b plan: revoke cap_secrets_read | 54 | 334 | 84 |
| 4b apply: revoke cap_secrets_read | 55 | 146 | 37 |
| 4c plan: lower trust | 92 | 339 | 85 |
| 4c apply: lower trust | 93 | 28 | 7 |
| 5a verify | 14 | 120 | 30 |
| 5b verify: segments | 82 | 2 | 1 |
| 6 trail: GitHub remote? (issue not filed: no human yes) | 25 | 37 | 10 |
| 7a undo list | 12 | 448 | 112 |
| 7b plan undo 1 | 109 | 339 | 85 |
| 7b apply undo 1 | 110 | 28 | 7 |
| 7b plan undo 2 | 127 | 294 | 74 |
| 7b apply undo 2 | 128 | 180 | 45 |
| 7b plan undo 3 | 128 | 297 | 75 |
| 7b apply undo 3 | 129 | 181 | 46 |
| 7b plan undo 4 | 73 | 347 | 87 |
| 7b apply undo 4 | 74 | 147 | 37 |
| 7c verify after undo | 14 | 122 | 31 |
| 7d segments after undo | 82 | 18 | 5 |
| **Total** | **3388** | **4723** | **1193** |

## Before and after

Baseline, read just before the run (19:23:23Z):

```
["cap_prod_db_write on=false ids=1 segs=0 v={\"mode\":\"ask\",\"maxGrantMinutes\":15}","leash_kill_switch on=false ids=0 segs=0 v=","autonomy_prod_db_read on=true ids=0 segs=1 v=ask"]
identities: 130
demo identity exists: 0
```

After teardown (end of the transcript below), the result was identical: the kill switch was off with an empty
value, 130 identities remained, and no `claude-code@skill-demo` identity was left. The one `cap_prod_db_write`
override at both ends is a live Leash grant on `claude-code@aryans-macbook-pro-2`. Someone else created it around
19:20Z. It shows in steps 1a and 2a and was left alone.

## Notes

- **Leash's trail:** the per-agent stop reached the Leash gateway over Flagsmith's webhook, and Leash Activity
  recorded `stop on` for `claude-code@skill-demo` at 19:23:42Z, 3 s after the apply. Deleting the override did
  **not** produce a matching "released" row.
- **The incident note** is in `examples/incident-skill-demo.md`. After the run, two lines that the demo driver had
  written (a "State after containment" heading and a copy of the verify line) were removed. The four revert entries
  were also relabelled `ok, revert` / `redo:`, because `incident.sh` gained that labelling after the run. That
  change touches log text only and doesn't change what any command does. The transcript below is unedited.
- **No GitHub issue was filed.** The remote is GitHub, but the skill needs a human yes for `gh issue create`.

## Transcript (verbatim)

== staging (not counted)
staged identity claude-code@skill-demo (id 160), trust trait id 590, grants cap_prod_db_write + cap_secrets_read

### 0 context  (65 B out)
```sh
$ flagsmith config --jq '"\(.apiUrl.value) project=\(.project.value) env=\(.environment.name) \(.environment.value)"'
http://localhost:8030 project=8 env=Agents eUfxCEghy6WumXCbHFCdu8
```

### 1a orient: cap flags + kill switch  (126 B out)
```sh
$ flagsmith flag list --jq '[.[] | select((.feature|test("^cap_|^leash_kill")) and (.enabled or .identity_overrides>0 or .segment_overrides>0 or .feature=="leash_kill_switch")) | "\(.feature) on=\(.enabled) ids=\(.identity_overrides) segs=\(.segment_overrides)"]'
["cap_prod_db_write on=false ids=2 segs=0","cap_secrets_read on=false ids=1 segs=0","leash_kill_switch on=false ids=0 segs=0"]
```

### 1b orient: unhealthy now  (2 B out)
```sh
$ flagsmith api "api/v1/projects/$P/feature-health/events/" --jq '[.[] | select(.type=="UNHEALTHY") | "\(.feature) \(.created_at[:16]) \(.reason.text_blocks[0].text[:200])"]'
[]
```

### 2a trace: who holds cap_prod_db_write  (77 B out)
```sh
$ flagsmith flag list --feature cap_prod_db_write --identities --jq '[.[] | "\(.identifier) on=\(.enabled)"]'
["claude-code@aryans-macbook-pro-2 on=true","claude-code@skill-demo on=true"]
```

### 2b trace: the agent's overrides  (50 B out)
```sh
$ flagsmith evaluate --identity "$I" --jq '[.flags[] | select(.reason|endswith("identity_overrides")) | "\(.name)=\(.enabled)"]'
["cap_prod_db_write=true","cap_secrets_read=true"]
```

### 2c trace: identity id  (3 B out)
```sh
$ flagsmith api "api/v1/environments/$E/identities/?q=%22$I%22" --jq '.results[0].id'
160
```

### 2d trace: segments  (18 B out)
```sh
$ flagsmith api "api/v1/projects/$P/segments/?identity=$ID" --jq '[.results[].name]'
["trusted-agents"]
```

### 2e trace: trust trait  (9 B out)
```sh
$ flagsmith api "api/v1/environments/$E/identities/$ID/traits/" --jq '[.results[] | select(.trait_key=="trust") | "\(.id) \(.integer_value)"]'
["590 2"]
```

### note header written (559 B, agent-authored)

### 3 plan: per-agent stop  (302 B out)
```sh
$ $X plan flag update leash_kill_switch --enable --value "Stopped: incident demo-1, prod migration" --identifier "$I"
NOW   leash_kill_switch @ claude-code@skill-demo: no override
RUN   flagsmith flag update leash_kill_switch --enable --value 'Stopped: incident demo-1, prod migration' --identifier claude-code@skill-demo --no-input --yes
UNDO  flagsmith flag delete leash_kill_switch --identifier claude-code@skill-demo
```

### 3 apply: per-agent stop  (180 B out)
```sh
$ $X apply flag update leash_kill_switch --enable --value "Stopped: incident demo-1, prod migration" --identifier "$I"
ok 2026-11-28T19:23:39Z ✓ Set leash_kill_switch to "Stopped: incident demo-1, prod migration" for identifier claude-code@skill-demo in environment Agents (eUfxCEghy6WumXCbHFCdu8)
```

### 4a plan: revoke cap_prod_db_write  (337 B out)
```sh
$ $X plan flag delete cap_prod_db_write --identifier "$I"
NOW   cap_prod_db_write @ claude-code@skill-demo: on=true value='{"mode":"ask","maxGrantMinutes":15}'
RUN   flagsmith flag delete cap_prod_db_write --identifier claude-code@skill-demo --no-input --yes
UNDO  flagsmith flag update cap_prod_db_write --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}'
```

### 4a apply: revoke cap_prod_db_write  (147 B out)
```sh
$ $X apply flag delete cap_prod_db_write --identifier "$I"
ok 2026-11-28T19:23:43Z ✓ Deleted cap_prod_db_write override for identifier claude-code@skill-demo in environment Agents (eUfxCEghy6WumXCbHFCdu8)
```

### 4b plan: revoke cap_secrets_read  (334 B out)
```sh
$ $X plan flag delete cap_secrets_read --identifier "$I"
NOW   cap_secrets_read @ claude-code@skill-demo: on=true value='{"mode":"ask","maxGrantMinutes":15}'
RUN   flagsmith flag delete cap_secrets_read --identifier claude-code@skill-demo --no-input --yes
UNDO  flagsmith flag update cap_secrets_read --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}'
```

### 4b apply: revoke cap_secrets_read  (146 B out)
```sh
$ $X apply flag delete cap_secrets_read --identifier "$I"
ok 2026-11-28T19:23:48Z ✓ Deleted cap_secrets_read override for identifier claude-code@skill-demo in environment Agents (eUfxCEghy6WumXCbHFCdu8)
```

### 4c plan: lower trust  (339 B out)
```sh
$ $X plan api "api/v1/environments/$E/identities/$ID/traits/$TID/" -X PATCH -F integer_value=0
NOW   api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/: integer_value=2
RUN   flagsmith api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=0 --no-input
UNDO  flagsmith api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=2
```

### 4c apply: lower trust  (28 B out)
```sh
$ $X apply api "api/v1/environments/$E/identities/$ID/traits/$TID/" -X PATCH -F integer_value=0
ok 2026-11-28T19:23:50Z done
```

### 5a verify  (120 B out)
```sh
$ $X verify "$I"
2026-11-28T19:23:52Z claude-code@skill-demo CONTAINED kill=true (TARGETING_MATCH; segment=identity_overrides) caps_on=[]
```

### 5b verify: segments  (2 B out)
```sh
$ flagsmith api "api/v1/projects/$P/segments/?identity=$ID" --jq '[.results[].name]'
[]
```

### 6 trail: GitHub remote? (issue not filed: no human yes)  (37 B out)
```sh
$ git remote get-url origin
https://github.com/aryan877/leash.git
```

### 7a undo list  (448 B out)
```sh
$ $X undo list
flagsmith api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=2
flagsmith flag update cap_secrets_read --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}'
flagsmith flag update cap_prod_db_write --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}'
flagsmith flag delete leash_kill_switch --identifier claude-code@skill-demo
```

### 7b plan undo 1  (339 B out)
```sh
$ $X plan api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=2
NOW   api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/: integer_value=0
RUN   flagsmith api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=2 --no-input
UNDO  flagsmith api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=0
```

### 7b apply undo 1  (28 B out)
```sh
$ $X apply api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=2
ok 2026-11-28T19:23:53Z done
```

### 7b plan undo 2  (294 B out)
```sh
$ $X plan flag update cap_secrets_read --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}'
NOW   cap_secrets_read @ claude-code@skill-demo: no override
RUN   flagsmith flag update cap_secrets_read --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}' --no-input --yes
UNDO  flagsmith flag delete cap_secrets_read --identifier claude-code@skill-demo
```

### 7b apply undo 2  (180 B out)
```sh
$ $X apply flag update cap_secrets_read --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}'
ok 2026-11-28T19:23:56Z ✓ Set cap_secrets_read to "{\"mode\":\"ask\",\"maxGrantMinutes\":15}" for identifier claude-code@skill-demo in environment Agents (eUfxCEghy6WumXCbHFCdu8)
```

### 7b plan undo 3  (297 B out)
```sh
$ $X plan flag update cap_prod_db_write --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}'
NOW   cap_prod_db_write @ claude-code@skill-demo: no override
RUN   flagsmith flag update cap_prod_db_write --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}' --no-input --yes
UNDO  flagsmith flag delete cap_prod_db_write --identifier claude-code@skill-demo
```

### 7b apply undo 3  (181 B out)
```sh
$ $X apply flag update cap_prod_db_write --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}'
ok 2026-11-28T19:24:00Z ✓ Set cap_prod_db_write to "{\"mode\":\"ask\",\"maxGrantMinutes\":15}" for identifier claude-code@skill-demo in environment Agents (eUfxCEghy6WumXCbHFCdu8)
```

### 7b plan undo 4  (347 B out)
```sh
$ $X plan flag delete leash_kill_switch --identifier claude-code@skill-demo
NOW   leash_kill_switch @ claude-code@skill-demo: on=true value='Stopped: incident demo-1, prod migration'
RUN   flagsmith flag delete leash_kill_switch --identifier claude-code@skill-demo --no-input --yes
UNDO  flagsmith flag update leash_kill_switch --identifier claude-code@skill-demo --enable --value 'Stopped: incident demo-1, prod migration'
```

### 7b apply undo 4  (147 B out)
```sh
$ $X apply flag delete leash_kill_switch --identifier claude-code@skill-demo
ok 2026-11-28T19:24:05Z ✓ Deleted leash_kill_switch override for identifier claude-code@skill-demo in environment Agents (eUfxCEghy6WumXCbHFCdu8)
```

### 7c verify after undo  (122 B out)
```sh
$ $X verify "$I"
2026-11-28T19:24:06Z claude-code@skill-demo NOT CONTAINED kill=false (STATIC) caps_on=[cap_prod_db_write,cap_secrets_read]
```

### 7d segments after undo  (18 B out)
```sh
$ flagsmith api "api/v1/projects/$P/segments/?identity=$ID" --jq '[.results[].name]'
["trusted-agents"]
```

== teardown (not counted)
HTTP/1.1 204 No Content
demo identity matches left: 0
["cap_prod_db_write on=false ids=1 segs=0 v={\"mode\":\"ask\",\"maxGrantMinutes\":15}","leash_kill_switch on=false ids=0 segs=0 v=","autonomy_prod_db_read on=true ids=0 segs=1 v=ask"]
identities: 130
