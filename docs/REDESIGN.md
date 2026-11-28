# Leash v3: the app-shell redesign

Aryan's verdict on v2 was "don't like this UI at all". The v2 console is a website-style dashboard with top tabs.
v3 is a **desktop-app shell**, in the pattern used by the best coding-agent tools: T3 Code (MIT, 82k★) and
Conductor have a session sidebar, a centre timeline and a right inspector, and Linear's Inbox does fast keyboard triage.
Copy the *pattern*, never their branding or trade dress. Leash keeps its own identity and its own icons.

## Layout
```
┌─────────────────┬────────────────────────────────────────────┬────────────────┐
│ ℓ Aryan's Team ▾│ ✳ claude-code@aryans-macbook › rentals-api │ AGENT          │
│ ⌕ Search     ⌘K │   main · started 12m ago        ⏻ Stop    │ [mark] Claude  │
│                 │                                            │ aryans-macbook │
│ WAITING ON YOU 2│ ◦ you   "fix the staging migration drift"  │ rentals · main │
│ ✳ claude-code   │ ✳ ran   npx prisma migrate status    ✓ 31ms│                │
│   prod write 0:42│ ✳ wants npx prisma migrate diff …         │ POWERS         │
│ ◎ codex@ci  1:10│   ┌ Leash held this ─────────────────────┐ │ prod write  ⛔  │
│                 │   │ Drops & rebuilds the production       │ │ prod read ⏱ 8m │
│ RUNNING 4       │   │ schema.  prod_db_write · critical     │ │ force push  ✓  │
│ ⬡ cursor@priya  │   │ [Approve 5m  A] [15m ⇧A] [Deny  D]    │ │ why: segment   │
│ ◇ gemini@ci     │   └───────────────────────────────────────┘ │ trusted-agents │
│                 │ ◦ Aryan denied · agent told why     19:42  │ Open Flagsmith↗│
│ QUIET 12      › │                                            │                │
│ ⚙  👥  ⏻ Kill   │                                            │ ⏻ Stop agent   │
└─────────────────┴────────────────────────────────────────────┴────────────────┘
```
- **Sidebar, 264px, collapsible.** At the top: the org switcher, then Search (⌘K). Below are live **sessions**
  grouped **Waiting on you**, **Running** (activity in the last 10 min) and **Quiet** (collapsed, with a count).
  Each row shows the agent mark, `tool@host`, repo · branch, a one-line latest action, and a live status. Waiting
  rows show a countdown to timeout, and the most urgent sorts first. The footer has Settings, Members and the global Kill switch.
- **Main: the session timeline.** The header shows the agent mark, identity and repo › branch, started-at and
  a Stop button. Items, newest at the bottom, auto-scroll and stay pinned while you read:
  - **prompt:** "you: …", only if the UserPromptSubmit hook is on;
  - **action:** an ordinary command allowed locally, dim, mono, ✓ with latency;
  - **decision:** a risky action. Allowed ones are green, denied ones show the reason and the evidence
    fragment highlighted;
  - **approval:** an inline card ("Leash held this"), with Approve 5m / 15m / Deny and a countdown. Once
    decided it collapses to "Aryan approved for 5m" with an avatar;
  - **grant/expiry**, **stop/kill**, **flagsmith** (a change made in Flagsmith, via webhook) and **health**.
  Consecutive ordinary actions collapse into "12 ordinary actions" with an expand control.
- **Inspector, 300px, collapsible with ⌘I.** The agent mark and name, machine, repo/branch, token name, Flagsmith
  identity and traits. **Powers** lists every capability with its live state (allowed, ask, denied, granted with a ticking
  countdown, stopped) and Flagsmith's *reason* (`segment trusted-agents matched`, `identity override`,
  `default off`), with grant and revoke actions inline. Then "Open identity in Flagsmith", and **Stop this agent**
  (a per-agent kill: an identity override of `leash_kill_switch`).
- **No session selected (`/[org]`):** the **Inbox**, every pending approval across agents as a Linear-style
  list with the full card for the focused one, plus four quiet stats and the Autonomy experiment summary.
- **Settings** (`/[org]/settings/...`) uses the same shell with a settings nav replacing the session list: General,
  Members, Agent tokens, Policies (capabilities), Autonomy (the experiment), Audit, Flagsmith connection.
  Every v2 feature keeps working.
- **Mobile (<768px):** the sidebar becomes a sheet, and the Inbox and approval cards stay first-class.

## Keyboard (shown in a "?" sheet)
`⌘K` palette (sessions, agents, pages, actions) · `J/K` next/previous session · `A` approve 5m · `⇧A` approve 15m ·
`D` deny · `S` stop agent · `⌘.` kill switch (confirm) · `⌘I` inspector · `⌘B` sidebar · `G I` inbox ·
`G S` settings · `Esc` back.

## Visual language: quiet black, colour only where it means something
- Canvas `#000`. Sidebar and panels `#0a0a0a`. Raised surfaces `#111`. Hover `#151515`. Selected `#1a1a1a`.
  Hairlines `#1f1f1f`, strong `#2a2a2a`.
- Text `#ededed`, `#a1a1a1`, `#6f6f6f`. Geist Sans 13px (meta 12px, titles 15/600, page titles 20/600); Geist
  Mono 12.5px for commands and ids.
- Radius: panels 12, rows 8, chips 6, buttons 8. Spacing on a 4px grid. Hairline dividers, no heavy cards.
- Colour is reserved for:
  - **agent marks**, which are the only multicolour things;
  - status: waiting = amber `#f5a524`, allowed = green `#3ecf8e`, blocked = red `#ff5f57`, running = blue `#4c9aff`;
  - the kill switch.
  Evidence highlights use a tinted background (amber or red at 14%) with underline-free text.
- Motion: 120–180 ms ease-out. New timeline items fade and rise 4px. Countdowns tick. Status dots pulse only
  while waiting. Everything respects `prefers-reduced-motion`.
- Empty states use line illustrations from `@leash/icons`, not stock art.

## `@leash/icons`: our own library, no dependencies
- `packages/icons`, React components, tree-shakeable, `currentColor`, `size` prop (default 16), `strokeWidth`
  (default 1.5), a 24×24 viewBox on a consistent 2px keyline grid, rounded joins.
- **UI set:** everything the console uses today, plus the new shell (≈70 icons).
- **Agent marks:** Claude Code, OpenAI Codex, Cursor, Gemini CLI, GitHub Copilot, OpenCode, Antigravity, plus a
  generic agent. Hand-drawn to stay true to each official mark's geometry (nominative "works with" use) and redrawn on
  our grid. Each has a full-colour variant and a `mono` variant.
- **The Leash mark** (cursive ℓ loop, cord and clasp), plus a few line illustrations for empty states.
- A gallery at `/dev/icons` in the console (dev only) shows every icon at 16/20/24 with names.
- After the redesign, `lucide-react` is removed from the repo.
