/**
 * Demo data for the team platform:  bun apps/console/scripts/seed.ts
 *
 * Users (password "Leash-demo-2026!"): aryan@leash.local (owner), priya@leash.local (approver),
 * sam@leash.local (member), all in "Acme Rentals" (slug acme). When the root .env.local has the
 * bundled Flagsmith (FLAGSMITH_*), acme is connected to it. Safe to re-run.
 */
import { auth } from "@leash/auth";
import {
  closeDatabase,
  db,
  encryptSecret,
  loadRootEnv,
  newAgentToken,
  newId,
  schema,
} from "@leash/database";
import { and, eq, inArray } from "drizzle-orm";

loadRootEnv();

const PASSWORD = "Leash-demo-2026!";
const people = [
  { email: "aryan@leash.local", name: "Aryan Kumar", role: "owner" },
  { email: "priya@leash.local", name: "Priya Shah", role: "approver" },
  { email: "sam@leash.local", name: "Sam Lee", role: "member" },
] as const;

async function userFor(p: (typeof people)[number]) {
  const [existing] = await db.select().from(schema.user).where(eq(schema.user.email, p.email));
  if (existing) return existing;
  const { user } = await auth.api.signUpEmail({
    body: { email: p.email, password: PASSWORD, name: p.name },
  });
  return user;
}

const users = [];
for (const p of people) users.push({ ...p, user: await userFor(p) });
const owner = users[0];
if (!owner) throw new Error("unreachable");

let [org] = await db.select().from(schema.organization).where(eq(schema.organization.slug, "acme"));
if (!org) {
  const created = await auth.api.createOrganization({
    body: { name: "Acme Rentals", slug: "acme", userId: owner.user.id },
  });
  if (!created) throw new Error("Could not create Acme Rentals");
  [org] = await db.select().from(schema.organization).where(eq(schema.organization.id, created.id));
}
if (!org) throw new Error("Acme Rentals is missing");

for (const u of users) {
  const [m] = await db
    .select()
    .from(schema.member)
    .where(and(eq(schema.member.organizationId, org.id), eq(schema.member.userId, u.user.id)));
  if (!m) {
    await auth.api.addMember({ body: { userId: u.user.id, role: u.role, organizationId: org.id } });
  } else if (m.role !== u.role) {
    await db.update(schema.member).set({ role: u.role }).where(eq(schema.member.id, m.id));
  }
}

// Open every demo user's existing sessions in Acme.
await db
  .update(schema.session)
  .set({ activeOrganizationId: org.id })
  .where(
    inArray(
      schema.session.userId,
      users.map((u) => u.user.id),
    ),
  );

const env = process.env;
if (env.FLAGSMITH_API_URL && env.FLAGSMITH_ADMIN_KEY) {
  const values = {
    apiUrl: env.FLAGSMITH_API_URL,
    adminKey: encryptSecret(env.FLAGSMITH_ADMIN_KEY),
    projectId: env.FLAGSMITH_PROJECT_ID ? Number(env.FLAGSMITH_PROJECT_ID) : null,
    environmentKey: env.FLAGSMITH_ENVIRONMENT_KEY ?? null,
    serverKey: env.FLAGSMITH_SERVER_KEY ?? null,
    healthWebhookUrl: env.FLAGSMITH_HEALTH_WEBHOOK_URL ?? null,
    webhookSecret: env.LEASH_WEBHOOK_SECRET ?? null,
    status: "connected" as const,
    connectedBy: owner.user.id,
    connectedAt: new Date(),
  };
  await db
    .insert(schema.flagsmithConnection)
    .values({ organizationId: org.id, ...values })
    .onConflictDoUpdate({ target: schema.flagsmithConnection.organizationId, set: values });
}

const [token] = await db
  .select()
  .from(schema.agentToken)
  .where(eq(schema.agentToken.organizationId, org.id))
  .limit(1);
let plaintext: string | undefined;
if (!token) {
  const t = newAgentToken();
  plaintext = t.token;
  await db.insert(schema.agentToken).values({
    id: newId("tok"),
    organizationId: org.id,
    name: "Demo laptop",
    prefix: t.prefix,
    tokenHash: t.hash,
    createdBy: owner.user.id,
  });
}

console.log(`Acme Rentals (/${org.slug}) is ready.`);
for (const u of users) console.log(`  ${u.role.padEnd(8)} ${u.email}  ${PASSWORD}`);
if (plaintext) console.log(`  agent token (shown once): ${plaintext}`);
await closeDatabase();
