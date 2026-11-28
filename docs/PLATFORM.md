# Leash platform (v2): teams

Leash v1 was one person's control panel. v2 is a team platform. A company signs up, creates an
organisation, invites teammates with roles, connects its Flagsmith, and installs the hook on every
developer's machine and CI with an org-scoped agent token. Approvals go to the people allowed to give
them, and every decision records who made it.

Reference repos for structure and stack: Dub (`apps/web` + `packages/*`), Cal.com, Trigger.dev
(`apps/webapp`, `internal-packages/database`) and Midday (`apps/dashboard`, `apps/api`, `packages/*`).
All of them use Turborepo, Next.js App Router, a typed DB package, a shared UI package and an email package.

## Layout
```
apps/
  console/        Next.js 16 web platform: auth, org dashboard, approvals, members, tokens, settings
  gateway/        Hono on Bun: the agent-facing API (/v1/decide …) and the org-scoped admin API
packages/
  core/           contracts (zod), capability catalogue, classify() — pure
  database/       Drizzle + Postgres: auth tables (Better Auth) + Leash domain tables, migrations
  auth/           Better Auth server/client config (email+password, organization plugin, roles)
  email/          React Email templates (invite, approval request) + a sender (Resend or SMTP→Mailpit)
  flagsmith/      Flagsmith Admin API + SDK wrapper + per-org bootstrap
  hooks/          `leash` CLI and the agent adapters
  ui/             design system (Geist look)
infra/compose.yml Postgres 16 (:5462) + Mailpit (SMTP :1025, UI :8025) for local dev
```
`packages/db` (SQLite, v1) is retired once the gateway moves to `packages/database`.

## Roles (Better Auth organization plugin, custom access control)
| Role | View | Approve / deny | Grant / revoke | Kill switch | Policies (cap modes, segments) | Members & tokens | Flagsmith connection | Delete org |
|---|---|---|---|---|---|---|---|---|
| owner | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| approver | ✓ | ✓ | ✓ | ✓ | | | | |
| member | ✓ | | | | | | | |

## Tables (Postgres, all Leash tables carry `organization_id`)
- Better Auth: `user`, `session` (with `active_organization_id`), `account`, `verification`,
  `organization`, `member` (role), `invitation`.
- `flagsmith_connection` (one per org): api_url, admin_key (encrypted with `LEASH_SECRET`),
  project_id, environment_key, server_key, health_webhook_url, webhook_secret, status, connected_at.
- `agent_token`: id, organization_id, name, prefix (`lsh_` + 6 chars shown in the UI), sha256 hash,
  created_by (user id), created_at, last_used_at, revoked_at. Plaintext is shown once.
- `agent`: (organization_id, id) unique, tool, owner, repo, last_seen_at, counters.
- `decision`, `approval` (+ `decided_by_user_id`), `grant` (+ `granted_by_user_id`), `event`
  (+ `actor_user_id`), all scoped by organization_id.

## Auth on the wire
- **Hooks → gateway:** `Authorization: Bearer lsh_…` (an agent token). The gateway hashes it, finds
  the org and uses that org's Flagsmith connection. Agent identity in Flagsmith stays `tool@host`.
- **Console → gateway:** the console's server route handlers (`/api/leash/*` BFF) check the Better
  Auth session and the member's role, then call the gateway with `Authorization: Bearer
  ${LEASH_INTERNAL_TOKEN}`, `x-leash-org-id`, `x-leash-user-id` and `x-leash-role`. The gateway trusts
  these headers only with the internal token, and enforces the role matrix again. SSE is proxied the same way.
- **Flagsmith → gateway webhooks:** `/v1/flagsmith/webhook/:orgId`, HMAC-verified with that org's
  `webhook_secret`.

## Onboarding flow (what a new team sees)
1. Sign up, then create an organisation (name and slug).
2. **Connect Flagsmith:** paste the API URL and an organisation API key, or click "Use the bundled
   local Flagsmith" in dev. Leash creates the project "Leash", the environment "Agents" (client traits
   off, so an agent can't set its own `trust`), the `cap_*` flags, the kill switch, the
   `trusted-agents` segment, the earned-autonomy flag, experiment and metrics, the health provider
   and the webhook. Each step shows a live checklist.
3. **Install on your agents:** create an agent token and copy a one-liner
   (`curl -fsSL <console>/install.sh | sh -s -- --token lsh_… --agent claude-code`) for Claude Code,
   Cursor, Codex, Gemini CLI, Copilot CLI and OpenCode. The console serves the installer and the
   standalone binaries (`bun run build:cli` → `dist/cli`). The installer verifies the binary's sha256,
   puts it at `~/.leash/bin/leash`, checks the token with `GET /v1/whoami`, writes
   `~/.leash/config.json` (mode 600), adds user-level hooks that run that binary, and runs
   `leash doctor`. Undo: `~/.leash/bin/leash uninstall`.
   Session timeline: besides the pre-tool gate, the hooks report work allowed locally and session
   start/end (Claude Code, Codex, Gemini CLI, Copilot CLI, Cursor; OpenCode reports actions only) to
   `POST /v1/activity` in the background via `~/.leash/spool` and a detached `leash flush`. The user's
   prompt is sent only when installed with `--capture-prompts` (truncated to 2,000 chars).
   `LEASH_ACTIVITY=off` disables reporting. Every request carries `agent.host` and `agent.branch`.
4. **Invite your team:** by email, with a role. The email has an accept link, and locally it lands in
   Mailpit.
5. Approvals appear for every approver. Whoever answers first wins, and their name is on the grant.
