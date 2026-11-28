/**
 * Puts a few realistic agent sessions into an organisation through the real gateway, the way the
 * hooks would: background activity (POST /v1/activity) plus risky actions (POST /v1/decide).
 *
 *   bun apps/console/scripts/demo-activity.ts <org-slug> [--pending]
 *
 * Uses a fresh agent token for the org ("Demo agents"), so it only ever touches that org.
 */
import type { ActionInput, AgentRef } from "@leash/core";
import { closeDatabase, db, loadRootEnv, newAgentToken, newId, schema } from "@leash/database";
import { and, eq } from "drizzle-orm";

loadRootEnv();
const slug = process.argv[2];
if (!slug) throw new Error("usage: demo-activity.ts <org-slug> [--pending]");
const withPending = process.argv.includes("--pending");
const gateway = (process.env.LEASH_GATEWAY_URL ?? "http://127.0.0.1:8788").replace(/\/+$/, "");

const [org] = await db.select().from(schema.organization).where(eq(schema.organization.slug, slug));
if (!org) throw new Error(`No organisation ${slug}`);
const t = newAgentToken();
await db
  .update(schema.agentToken)
  .set({ revokedAt: new Date() })
  .where(
    and(eq(schema.agentToken.organizationId, org.id), eq(schema.agentToken.name, "Demo agents")),
  );
await db.insert(schema.agentToken).values({
  id: newId("tok"),
  organizationId: org.id,
  name: "Demo agents",
  prefix: t.prefix,
  tokenHash: t.hash,
});
await closeDatabase();

const headers = { Authorization: `Bearer ${t.token}`, "Content-Type": "application/json" };
const post = async (path: string, body: unknown) => {
  const res = await fetch(`${gateway}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok && res.status !== 202) throw new Error(`${path} ${res.status}: ${await res.text()}`);
  return res.status === 202 ? null : res.json();
};
const shell = (command: string, cwd: string): ActionInput => ({
  kind: "shell",
  toolName: "Bash",
  command,
  cwd,
  input: { command },
});
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();

const claude: AgentRef = {
  id: "claude-code@aryans-macbook",
  tool: "claude-code",
  owner: "aryan",
  repo: "acme/rentals-api",
  sessionId: "demo-claude-1",
  host: "aryans-macbook",
  branch: "fix/migration-drift",
};
const codex: AgentRef = {
  id: "codex@ci-runner-7",
  tool: "codex",
  owner: "ci",
  repo: "acme/rentals-api",
  sessionId: "demo-codex-1",
  host: "ci-runner-7",
  branch: "main",
};
const cursor: AgentRef = {
  id: "cursor@priya-mbp",
  tool: "cursor",
  owner: "priya",
  repo: "acme/rentals-web",
  sessionId: "demo-cursor-1",
  host: "priya-mbp",
  branch: "fix/deposit-rounding",
};
const gemini: AgentRef = {
  id: "gemini@build-box",
  tool: "other",
  owner: "ops",
  repo: "acme/infra",
  sessionId: "demo-gemini-1",
  host: "build-box",
  branch: "main",
};

const api = "/Users/aryan/src/rentals-api";
await post("/v1/activity", {
  agent: claude,
  items: [
    { kind: "session_start", at: ago(760) },
    {
      kind: "prompt",
      at: ago(750),
      prompt: "Fix the staging migration drift, then check prod is in sync.",
    },
    ...[
      "git status --short",
      "npx prisma migrate status",
      "cat prisma/schema.prisma",
      "bun test src/bookings",
      "npx prisma migrate dev --name add_deposit_cents --create-only",
      "git diff --stat",
    ].map((command, i) => ({
      kind: "action",
      at: ago(700 - i * 40),
      action: shell(command, api),
      latencyMs: 8 + i * 5,
    })),
  ],
});
await post("/v1/decide", {
  agent: claude,
  action: shell(`psql "$PROD_DATABASE_URL" -c "select count(*) from bookings"`, api),
  wait: false,
});
await post("/v1/activity", {
  agent: claude,
  items: ["bun run lint", "git add prisma/migrations"].map((command, i) => ({
    kind: "action",
    at: ago(120 - i * 30),
    action: shell(command, api),
    latencyMs: 11 + i,
  })),
});
if (withPending) {
  await post("/v1/decide", {
    agent: claude,
    action: shell(
      'npx prisma migrate diff --from-migrations ./prisma/migrations --to-schema-datamodel ./prisma/schema.prisma --shadow-database-url "$PROD_DATABASE_URL" --script',
      api,
    ),
    wait: false,
  });
}

await post("/v1/activity", {
  agent: codex,
  items: ["pnpm lint", "pnpm test -- --reporter=dot", "pnpm build"].map((command, i) => ({
    kind: "action",
    at: ago(400 - i * 60),
    action: shell(command, "/home/ci/rentals-api"),
    latencyMs: 6 + i,
  })),
});
await post("/v1/decide", {
  agent: codex,
  action: shell(
    `curl -s -X POST https://backboard.railway.com/graphql/v2 -H "Authorization: Bearer $RAILWAY_API_TOKEN" -d '{"query":"mutation { volumeDelete(volumeId: \\"vol_8f3a1c2e\\") }"}'`,
    "/home/ci/rentals-api",
  ),
  wait: false,
});

await post("/v1/activity", {
  agent: cursor,
  items: ["git status", "app/checkout/page.tsx"].map((x, i) => ({
    kind: "action",
    at: ago(200 - i * 50),
    action:
      i === 0
        ? shell(x, "/Users/priya/src/rentals-web")
        : { kind: "file_write", toolName: "edit_file", path: x, input: { path: x } },
    latencyMs: 5,
  })),
});
if (withPending) {
  await post("/v1/decide", {
    agent: cursor,
    action: shell("git push --force origin main", "/Users/priya/src/rentals-web"),
    wait: false,
  });
}

await post("/v1/activity", {
  agent: gemini,
  items: [
    { kind: "session_start", at: ago(3600) },
    {
      kind: "action",
      at: ago(3500),
      action: shell("terraform plan -out=tfplan", "/srv/infra"),
      latencyMs: 14,
    },
  ],
});

console.log(`demo sessions written to ${slug}${withPending ? " (with pending requests)" : ""}`);
