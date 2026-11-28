# Incident demo-1: claude-code@skill-demo, prod migration with prod as shadow DB
- Opened 2026-11-28T19:23:31Z by the leash-incident skill for Aryan. Flagsmith http://localhost:8030 project 8, env Agents (eUfxCEghy6WumXCbHFCdu8)
- Trigger (simulated human report): "skill-demo ran prisma migrate diff against prod, stop it"
- Scope: claude-code@skill-demo; grants cap_prod_db_write, cap_secrets_read; trust 2; segments trusted-agents
## Follow-up
- [ ] Root cause from Leash Activity / the session log  - [ ] Release or keep stopped  - [ ] Rule or policy fix

## Changes (UTC, oldest first)

- 2026-11-28T19:23:39Z **ok** `flagsmith flag update leash_kill_switch --enable --value 'Stopped: incident demo-1, prod migration' --identifier claude-code@skill-demo --no-input --yes`
  - before: no override
  - undo: `flagsmith flag delete leash_kill_switch --identifier claude-code@skill-demo`
- 2026-11-28T19:23:43Z **ok** `flagsmith flag delete cap_prod_db_write --identifier claude-code@skill-demo --no-input --yes`
  - before: on=true value='{"mode":"ask","maxGrantMinutes":15}'
  - undo: `flagsmith flag update cap_prod_db_write --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}'`
- 2026-11-28T19:23:48Z **ok** `flagsmith flag delete cap_secrets_read --identifier claude-code@skill-demo --no-input --yes`
  - before: on=true value='{"mode":"ask","maxGrantMinutes":15}'
  - undo: `flagsmith flag update cap_secrets_read --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}'`
- 2026-11-28T19:23:50Z **ok** `flagsmith api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=0 --no-input`
  - before: integer_value=2
  - undo: `flagsmith api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=2`
- 2026-11-28T19:23:52Z verify `claude-code@skill-demo`: CONTAINED kill=true (TARGETING_MATCH; segment=identity_overrides) caps_on=[]
- 2026-11-28T19:23:53Z **ok, revert** `flagsmith api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=2 --no-input`
  - before: integer_value=0
  - redo: `flagsmith api api/v1/environments/eUfxCEghy6WumXCbHFCdu8/identities/160/traits/590/ -X PATCH -F integer_value=0`
- 2026-11-28T19:23:56Z **ok, revert** `flagsmith flag update cap_secrets_read --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}' --no-input --yes`
  - before: no override
  - redo: `flagsmith flag delete cap_secrets_read --identifier claude-code@skill-demo`
- 2026-11-28T19:24:00Z **ok, revert** `flagsmith flag update cap_prod_db_write --identifier claude-code@skill-demo --enable --value '{"mode":"ask","maxGrantMinutes":15}' --no-input --yes`
  - before: no override
  - redo: `flagsmith flag delete cap_prod_db_write --identifier claude-code@skill-demo`
- 2026-11-28T19:24:05Z **ok, revert** `flagsmith flag delete leash_kill_switch --identifier claude-code@skill-demo --no-input --yes`
  - before: on=true value='Stopped: incident demo-1, prod migration'
  - redo: `flagsmith flag update leash_kill_switch --identifier claude-code@skill-demo --enable --value 'Stopped: incident demo-1, prod migration'`
- 2026-11-28T19:24:06Z verify `claude-code@skill-demo`: NOT CONTAINED kill=false (STATIC) caps_on=[cap_prod_db_write,cap_secrets_read]
