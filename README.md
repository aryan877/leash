<div align="center">

<img src="docs/images/logo.svg" width="112" alt="Leash">

# Leash

### Feature flags for what your AI agents are allowed to do.

<a href="https://youtu.be/cxPez2g3NWg"><b>▶ Watch the 3-minute demo</b></a> &nbsp;·&nbsp;
<a href="https://leash.aryankumar.dev"><b>Try it live</b></a> &nbsp;·&nbsp;
<a href="#tracks-at-a-glance"><b>Tracks at a glance</b></a>

No sign-up needed: open the live site and click **Try the demo**. It drops you into Rentflow, the team from the video.

<img src="docs/images/marks/claude-code.svg" width="40" alt="Claude Code" title="Claude Code"> <img src="docs/images/marks/cursor.svg" width="40" alt="Cursor" title="Cursor"> <img src="docs/images/marks/codex.svg" width="40" alt="Codex" title="Codex"> <img src="docs/images/marks/gemini.svg" width="40" alt="Gemini CLI" title="Gemini CLI"> <img src="docs/images/marks/copilot.svg" width="40" alt="Copilot CLI" title="Copilot CLI"> <img src="docs/images/marks/opencode.svg" width="40" alt="OpenCode" title="OpenCode"> &nbsp; ➜ &nbsp; <img src="docs/images/marks/flagsmith.svg" width="40" alt="Flagsmith" title="Flagsmith">

[![Built on Flagsmith](https://img.shields.io/badge/built%20on-Flagsmith%20v2.294-6633ff?style=flat-square)](https://flagsmith.com)
[![Toggle Wars 2026](https://img.shields.io/badge/Toggle%20Wars%202026-Tracks%2001%20·%2002%20·%2003%20·%2004-111?style=flat-square)](https://www.wemakedevs.org/hackathons/flagsmith)
[![Live](https://img.shields.io/badge/live-leash.aryankumar.dev-16a34a?style=flat-square)](https://leash.aryankumar.dev)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](#license)

<a href="https://youtu.be/cxPez2g3NWg"><img src="https://img.youtube.com/vi/cxPez2g3NWg/maxresdefault.jpg" width="820" alt="Watch the Leash demo on YouTube"></a>

</div>

## Leash in 30 seconds

- **Every risky thing an AI agent can do is a Flagsmith flag**, off by default: prod data, infra, deploys, force-pushes, secrets, publishing.
- **Safe work runs instantly.** Risky work goes to a teammate's Inbox with the exact command and a timer.
- **A yes lasts 5 or 15 minutes.** It's a Flagsmith identity override on that one agent, and Leash removes it when time is up.
- **One flag stops every agent.** Flip `leash_kill_switch` in Leash or in the Flagsmith dashboard.
- **Agents earn freedom with a real experiment.** Trusted agents reading prod without asking: 58% fewer interruptions, no rise in critical attempts.
- **One command** puts it into Claude Code, Cursor, Codex, Gemini CLI, Copilot CLI or OpenCode.

### By the numbers

| **-58.2%** | **>99%** | **6** | **674** | **735 ms** | **~1.2k** |
|:---:|:---:|:---:|:---:|:---:|:---:|
| human interruptions for trusted agents, in Flagsmith Experimentation | Flagsmith's chance that earned autonomy wins | coding agents, each through its official hook | tests passing | how fast a "read-only" Prisma command emptied a copy of prod | tokens for a whole agent incident with the Flagsmith CLI |

### Before and after

| Without Leash | With Leash |
|---|---|
| `prisma migrate diff … --shadow-database-url "$PROD_DATABASE_URL"`, which Prisma calls read-only, emptied a copy of prod: **2,028 rows gone in 735 ms** ([evidence](demo/EVIDENCE.md)) | The command is held before it runs. Changing prod data is a critical power, so a teammate has to say yes with the exact command in front of them. |
| An agent can delete its own hook and carry on | Touching the hook is `leash_tamper`, set to Block |
| "Can I run this?" lives in chat, and nobody remembers who said yes | Every yes is a Flagsmith identity override with a name and an expiry |
| Stopping every agent means messaging every developer | One flag, `leash_kill_switch`, stops them all |

<img src="docs/images/approvals.png" width="900" alt="Leash Inbox: agents waiting on you, each with a countdown; Claude Code wants to run prisma migrate diff with production as the shadow database; approve for 5 or 15 minutes, or deny">

## Tracks at a glance

| Track | What Leash does | Proof |
|---|---|---|
| **01 · Test Something Real** | *Earned autonomy:* should trusted agents read production without asking? | Flagsmith Experimentation: auto beat ask by **-58.2%** human interruptions, **>99%** chance to win, guardrail held, rolled out to `trusted-agents` ([see it in Flagsmith](docs/images/flagsmith-experiment.jpg)) |
| **02 · AI Agents and Feature Flags** | Every agent power is a flag. Risky steps wait for a human yes in the Inbox. | 6 real agents through their official hooks, Claude Code in the [demo video](https://youtu.be/cxPez2g3NWg), a [live gateway](https://leash.aryankumar.dev) |
| **03 · Build on Open Source Flagsmith** | Self-hosted Flagsmith v2.294 is Leash's brain. One click provisions everything a team needs. | [`infra/flagsmith.compose.yml`](infra/flagsmith.compose.yml), live at [leash-flags.aryankumar.dev](https://leash-flags.aryankumar.dev), a typed Admin API client in `packages/flagsmith` |
| **04 · Flagsmith Agent Skills** | [`skills/leash-incident`](skills/leash-incident/SKILL.md) puts out an agent fire with the Flagsmith CLI. | One recorded run: **31 CLI calls, about 1,193 tokens** of output, full undo included ([DEMO.md](skills/leash-incident/DEMO.md)) |

## The 9 seconds that started this

> *"An AI coding agent (Cursor running Anthropic's flagship Claude Opus 4.6) deleted our production database and all
> volume-level backups in a single API call to Railway. It took 9 seconds."*
> Jer Crane, founder of PocketOS, April 2026 ([his write-up](https://www.reddit.com/r/ExperiencedFounders/comments/1sx8obj/); [973 upvotes on r/ClaudeAI](https://www.reddit.com/r/ClaudeAI/comments/1sxe7cf/))

It keeps happening:
- **Replit's agent** deleted SaaStr's production database during a code freeze (Jason Lemkin, July 2025).
- **Claude Code** ran `prisma migrate diff` with production as its scratch database. Prisma wiped it, and
  the agent reported *"no changes made, all read-only"*.
- **Last week** (Nov 2026), new Claude Code issues report an autonomous task deleting user files (#111921), a
  subagent deleting files with wildcards (#112007), and *"Opus 5.5 reads GitHub without permission"* (#112550).
- In Claude Code's own tracker, **3,111** issue titles mention "permission", 174 say "without permission" and 153
  say "data loss". Codex has 791 titles mentioning "approval".

Every major agent now has an official "check before running" hook. But the rules live in local files on each laptop,
with no central control, no temporary access, no "stop everyone" and no record of who allowed what.
**That missing control centre is Leash, and Flagsmith is its brain.**

## How it works

```
 your laptop / CI                                   team server
 ────────────────                                   ─────────────────────────────────────────
 Claude Code ─ PreToolUse ─┐
 Cursor ── beforeShell ────┤                        Leash gateway ──── asks Flagsmith ────┐
 Codex ─── PreToolUse ─────┤─▶ leash hook ─ risky ─▶  • kill switch on?                  │
 Gemini ── BeforeTool ─────┤   ~2 ms, local rules     • cap_* on for THIS agent?         │
 Copilot ─ preToolUse ─────┤   safe → allow now         (default · segment · override)   │
 OpenCode ─ plugin ────────┘                          • ask → your team approves         │
                                                        → timed identity override        │
                                                        → removed at expiry              │
                                                      • misbehaving agent → Feature Health
                                                      • A/B test: earned autonomy        │
                  Flagsmith dashboard flip ──── signed webhook ──▶ every agent, instantly ◀┘
```

1. **Normal work never waits.** Editing code, running tests and `git status` are allowed locally in about 2 ms, with no network call.
2. **Risky actions are recognised by rules, not by an LLM.** About 100 rules come from real incidents: Prisma shadow
   databases, Railway `volumeDelete`, `terraform destroy`, `.env | curl`, force-pushes, `rm -rf ~`. A prompt
   injection can't argue with a regex, and the same command always gets the same answer.
3. **Flagsmith decides.** Each power is a flag that's off by default. Trusted agents get some powers through a segment. A human's
   "approve for 15 minutes" becomes a per-agent identity override, and Leash removes it when time's up.
4. **Every answer has a name on it.** Approvals, denials, grants and kill-switch flips record which teammate did
   it, and the agent is told why in plain words.
5. **It fails closed.** If the gateway or Flagsmith is unreachable, critical actions are refused.

## What Flagsmith does in Leash

| Flagsmith feature | Used for |
|---|---|
| **Feature flags** | `cap_prod_db_write`, `cap_infra_destroy`, `cap_secrets_read`… one switch per dangerous power, off by default |
| **Remote config** | each switch carries its rule: `{"mode": "ask" \| "deny", "maxGrantMinutes": 15}` |
| **Identities + traits** | every agent is an identity (`claude-code@aryans-macbook`) with `tool`, `owner`, `repo` and `trust` traits; client-side traits are off, so an agent can't raise its own `trust` |
| **Segments** | `trusted-agents` (trust ≥ 2) get standing permissions |
| **Identity overrides** | "Approve for 5 or 15 min" turns a power on for exactly one agent, and Leash removes the override at expiry |
| **Kill switch flag** | `leash_kill_switch` refuses every risky action from every agent |
| **Experimentation** | **Earned autonomy**: should agents read production without asking? Flagsmith splits sessions 50/50 and measures `human_interruptions` (goal), `critical_attempts` (guardrail) and `tasks_completed` with its Bayesian engine. The winner ships with one click. |
| **Feature Health** | repeated critical attempts or a prompt-injection-shaped command mark that power **unhealthy in Flagsmith** |
| **Webhooks** | a flip in the Flagsmith dashboard reaches the console and every agent instantly (HMAC-verified) |
| **Evaluation reasons** (v2.294) | every decision says *why*: `segment trusted-agents matched`, `identity override (grant)`, `default off` |
| **CLI + Admin API + server SDK** | provisioning, the kill switch, overrides and evaluation |

The earned-autonomy experiment, finished in Flagsmith: auto cut human interruptions by 58.2% with over 99% chance to be best, and now serves 100% of `trusted-agents`.

<img src="docs/images/flagsmith-experiment.jpg" width="900" alt="Flagsmith experiment Earned autonomy: prod_db_read, completed: auto beats Control by -58.2% human interruptions with over 99% probability; 128 users enrolled; rollout 100% auto for trusted-agents">

When a team connects its Flagsmith, Leash provisions all of this itself and shows a live checklist:

<img src="docs/images/connect-flagsmith.png" width="900" alt="Connect Flagsmith: a 13-step checklist creating the project, environment (client traits off), capability flags, kill switch, segment, experiment, metrics, Feature Health provider and signed webhook">

## Works with the agents you already use

All six adapters plug into each agent's **official** pre-execution hook:

| Agent | Official hook | Blocks | Asks a human |
|---|---|---|---|
| <img src="docs/images/marks/claude-code.svg" width="20" align="center"> Claude Code | `PreToolUse` | ✅ | ✅ |
| <img src="docs/images/marks/cursor.svg" width="20" align="center"> Cursor | `beforeShellExecution`, `beforeMCPExecution`, `beforeReadFile` | ✅ | ✅ |
| <img src="docs/images/marks/copilot.svg" width="20" align="center"> GitHub Copilot CLI | `preToolUse` | ✅ | ✅ |
| <img src="docs/images/marks/codex.svg" width="20" align="center"> OpenAI Codex | `PreToolUse` | ✅ | ✅ (Leash waits for the human, then answers) |
| <img src="docs/images/marks/gemini.svg" width="20" align="center"> Gemini CLI | `BeforeTool` | ✅ | ✅ (same) |
| <img src="docs/images/marks/opencode.svg" width="20" align="center"> OpenCode | plugin `tool.execute.before` | ✅ | ✅ (same) |

## A platform for the whole team

- **Sign in with GitHub** (or Google, or email), create an organisation and invite teammates by email.
- **Roles:** owner, admin, approver and member. Approvals go to approvers, and whoever answers first wins. Members can watch but not approve.
- **Agent tokens** per machine or CI runner, shown once and stored hashed. **A token can ask but never answer**, so an agent
  can't approve its own request.
- **Rules:** one switch per power, **Allow · Ask · Block**, plus how long an approval lasts. Each change is written
  straight to Flagsmith (Allow is the flag on; Ask and Block are the flag off with its remote-config mode), and live
  grants show up as exceptions you can revoke.
- **Inbox:** requests waiting on you with the exact command and a countdown, and when nobody is waiting, what Leash
  caught recently. **Activity:** every risky attempt and how it ended (blocked, approved by whom, timed out), plus
  every grant, kill-switch flip and change made in Flagsmith.
- **App shell:** a live session sidebar (Waiting on you, Working now, Earlier), a session timeline where each request
  reads as one story (asked → answered → what the agent got), a Flagsmith inspector (every power's state and *why*),
  a ⌘K palette and full keyboard control (A approve, D deny, J/K move, S stop, G then I/A/R/E to jump).
- **Our own icon library** (`@leash/icons`): 99 UI icons and hand-drawn marks for every agent, with zero dependencies.
- **Teams are isolated:** each organisation gets its own Flagsmith project.

| | |
|---|---|
| <img src="docs/images/session.png" alt="A session: live agent sidebar, a held request in the timeline, and the Flagsmith inspector showing what this agent may do"> | <img src="docs/images/experiment.png" alt="Earned-autonomy experiment: human interruptions per session, Ask 1.68 versus Auto 0.69, Flagsmith is over 99% sure Auto wins, guardrail holding"> |
| **Sessions:** a live sidebar of agents, a timeline where each request reads as one story, and the Flagsmith inspector | **Experiment:** Flagsmith Experimentation decides when agents have earned more freedom |
| <img src="docs/images/rules.png" alt="Rules: Allow, Ask or Block for each power, written to Flagsmith, with live grants as exceptions"> | <img src="docs/images/activity.png" alt="Activity: every risky attempt and how it ended, plus every grant, kill-switch flip and Flagsmith change"> |
| **Rules:** Allow · Ask · Block per power, saved to Flagsmith | **Activity:** what agents tried and who decided |

## Live demo

[leash.aryankumar.dev](https://leash.aryankumar.dev) runs this repo: the console, the gateway at
`leash-api.aryankumar.dev` and Leash's self-hosted Flagsmith v2.294 at `leash-flags.aryankumar.dev`, behind a
Cloudflare tunnel. **Try the demo** on the sign-in page opens **Rentflow**, the organisation from the video, with its real history and
the finished experiment. You can also sign up and create your own organisation.

To look around Leash's Flagsmith itself (the flags, the segment and the experiment), sign in at
[leash-flags.aryankumar.dev](https://leash-flags.aryankumar.dev) with `judge@leash.demo`, password `Judge-Leash-2026`.

To put your own agent on the live Leash, create a token under **Settings → Install & tokens** and run:

```bash
curl -fsSL https://leash.aryankumar.dev/install.sh | sh -s -- --token lsh_… --agent claude-code
```

## Quick start (local)

Requirements: Docker, [Bun](https://bun.sh) 1.2+, and macOS or Linux.

```bash
bun install
bun run infra:up                                     # Postgres (:5462) + Mailpit (:8025)
docker compose -f infra/flagsmith.compose.yml up -d  # Leash's own Flagsmith (:8030), first start ~1 min
cp .env.example .env.local                           # fill LEASH_SECRET, BETTER_AUTH_SECRET, LEASH_INTERNAL_TOKEN
bun --cwd packages/database migrate
bun run gateway                                      # agent API on :8788
bun run console                                      # web app on :5190
```

Open http://localhost:5190, sign up, and follow the four onboarding steps: create your organisation, connect Flagsmith
(one click for the bundled instance), install on your agents, invite your team.

**Sign in with GitHub:** create an OAuth app with callback `http://localhost:5190/api/auth/callback/github`
and set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `.env.local`. Google works the same way.

### Put an agent on a Leash

Create a token under **Settings → Install & tokens**, then on each machine run:

```bash
curl -fsSL http://localhost:5190/install.sh | sh -s -- --token lsh_… --agent claude-code
```

It installs a self-contained `~/.leash/bin/leash`, writes the hook into the agent's settings, and runs `leash doctor`.
Undo it with `~/.leash/bin/leash uninstall`.

For the session timeline, the hook also reports ordinary calls it allowed locally, plus session start and end,
in the background: it appends to `~/.leash/spool` and a detached `leash flush` posts to `/v1/activity`, so the
agent never waits. Prompts are **opt-in**: add `--capture-prompts` to send each prompt (up to 2,000 chars);
re-run without it to stop. `LEASH_ACTIVITY=off` turns all background reporting off.

### Re-enact the incidents

```bash
bun run demo:up                         # a staging and a "prod" Postgres with 2,028 rental rows
bun demo/run-scenarios.ts               # the 9-second wipe, a Railway volume delete, prompt injection, kill switch
```

`demo/EVIDENCE.md` shows the Prisma command really emptying a throwaway copy of prod in 735 ms. Leash stops it before it runs.

## Agent Skill: put out an agent fire with the Flagsmith CLI

`skills/leash-incident` is an [Agent Skill](skills/leash-incident/SKILL.md) that takes a coding agent through a
whole incident with the Flagsmith CLI: find the unhealthy `cap_*` flag, trace it to the agent identity, stop that
one agent (an identity override of `leash_kill_switch`), revoke its grants and trust, verify with `flagsmith
evaluate`, and write an incident note with the exact undo. It is read-only until a human says yes to each change,
and `--jq` keeps the CLI output small: the recorded demo run used about 1,200 tokens of CLI output for the whole
job ([DEMO.md](skills/leash-incident/DEMO.md)).

## Project layout

```
apps/
  console/     Next.js 16 web platform: auth, orgs, onboarding, Inbox, Activity, Rules, Experiment
  gateway/     Hono on Bun: the agent API (/v1/decide) and the org-scoped admin API
packages/
  core/        contracts (zod), capability catalogue, classify(): about 100 rules, 456 tests
  hooks/       the `leash` CLI and adapters for 6 agents
  flagsmith/   Admin API + SDK wrapper + per-org provisioning (provisionOrg)
  database/    Drizzle + Postgres: Better Auth tables + Leash tables, migrations
  auth/        Better Auth: email, GitHub, Google, organisations, roles
  email/       React Email templates: invitations, approval requests
  ui/          design system (Geist)
infra/         Postgres + Mailpit, and Leash's bundled self-hosted Flagsmith
demo/          incident re-enactments with real databases
docs/          ARCHITECTURE.md, PLATFORM.md
```

**Stack:** Turborepo and Bun workspaces · Next.js 16 and React 19 · Tailwind CSS 4 with Geist · Better Auth · Drizzle on
Postgres · Hono · Flagsmith v2.294 (self-hosted) · React Email · TypeScript 6 · Biome.

## Security model and honest limits

- **A seatbelt, not a jail.** Leash sees what the agent's official hook shows it. A determined agent could hide a
  command inside a script it writes. Leash flags scripts whose names or arguments look destructive, but it doesn't read every file.
  Pair it with least-privilege credentials.
- **Rules, not judgement.** The classifier is deliberately deterministic. New kinds of disaster need new rules (a PR away).
- **Fail-closed on critical findings,** and fall back to the agent's own prompt for high-severity ones when Leash is unreachable.
- **Tokens can't approve.** Approvals, grants, rules and turning the kill switch off need a signed-in person with the right role.
  A kill-switch reason sent with an agent token reaches other agents as one quoted line, marked as given by an agent.
- **Agents can't unhook themselves.** Editing, moving or deleting an agent's hook settings, `.leash/config.json` or
  `~/.leash/bin/leash`, or running `leash uninstall`, is `leash_tamper`: a critical power set to Block.
- Some Flagsmith features (change requests, scheduled changes, real-time SSE) need a paid plan, so Leash implements
  approvals and expiry itself on top of identity overrides.

## Built for Toggle Wars

WeMakeDevs × Flagsmith, Nov 26 to 29 2026. Submitted to **Track 02 (AI Agents and Feature Flags)**, plus **Track 03**
(Leash runs on self-hosted Flagsmith and ships a one-command bundled instance), **Track 01** (the earned-autonomy
experiment) and **Track 04** (the `leash-incident` Agent Skill).
AI coding tools were used to build it (Claude Code), and every line was reviewed.
While building it I found and reported a Flagsmith bug: read-only users see "Data warehouse not configured" on
Experiments when the real problem is a 403 ([Flagsmith#9190](https://github.com/Flagsmith/flagsmith/issues/9190)).

## License

MIT
