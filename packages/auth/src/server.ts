import { db, loadRootEnv, schema } from "@leash/database";
import { sendInvitationEmail } from "@leash/email";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { and, asc, eq } from "drizzle-orm";
import { authOptions } from "./options";

loadRootEnv();

export const appUrl = () =>
  (process.env.LEASH_APP_URL ?? "http://localhost:5190").replace(/\/+$/, "");

/** Social sign-in providers that have credentials configured. Each shows a button in the UI. */
export type SocialProvider = "github" | "google";

function socialProviders() {
  const env = process.env;
  return {
    ...(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
      ? { github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET } }
      : {}),
    ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } }
      : {}),
  };
}

export const enabledProviders = (): SocialProvider[] =>
  Object.keys(socialProviders()) as SocialProvider[];

/** The org a new session opens in: the one the user joined first. */
async function firstOrganizationId(userId: string) {
  const [row] = await db
    .select({ id: schema.member.organizationId })
    .from(schema.member)
    .where(eq(schema.member.userId, userId))
    .orderBy(asc(schema.member.createdAt))
    .limit(1);
  return row?.id ?? null;
}

const base = authOptions({
  async sendInvitationEmail(data) {
    await sendInvitationEmail(data.email, {
      appUrl: appUrl(),
      url: `${appUrl()}/invite/${data.id}`,
      organizationName: data.organization.name,
      inviterName: data.inviter.user.name,
      inviterEmail: data.inviter.user.email,
      role: data.role,
    });
  },
});

export const auth = betterAuth({
  ...base,
  baseURL: appUrl(),
  secret: process.env.BETTER_AUTH_SECRET,
  socialProviders: socialProviders(),
  account: { accountLinking: { enabled: true, trustedProviders: ["github", "google"] } },
  trustedOrigins: [appUrl(), appUrl().replace("localhost", "127.0.0.1")],
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.user,
      session: schema.session,
      account: schema.account,
      verification: schema.verification,
      organization: schema.organization,
      member: schema.member,
      invitation: schema.invitation,
    },
  }),
  session: {
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
    cookieCache: { enabled: true, maxAge: 60 },
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) => ({
          data: {
            ...session,
            activeOrganizationId:
              (session as { activeOrganizationId?: string | null }).activeOrganizationId ??
              (await firstOrganizationId(session.userId)),
          },
        }),
      },
    },
  },
});

export type Auth = typeof auth;
export type Session = typeof auth.$Infer.Session;

/** The caller's membership in one organisation (by slug), or null. Server only. */
export async function membershipBySlug(userId: string, slug: string) {
  const [row] = await db
    .select({
      organization: schema.organization,
      role: schema.member.role,
      memberId: schema.member.id,
    })
    .from(schema.member)
    .innerJoin(schema.organization, eq(schema.member.organizationId, schema.organization.id))
    .where(and(eq(schema.member.userId, userId), eq(schema.organization.slug, slug)))
    .limit(1);
  return row ?? null;
}

/** Every organisation the user belongs to, oldest membership first. */
export async function organizationsOf(userId: string) {
  return db
    .select({
      id: schema.organization.id,
      name: schema.organization.name,
      slug: schema.organization.slug,
      logo: schema.organization.logo,
      role: schema.member.role,
    })
    .from(schema.member)
    .innerJoin(schema.organization, eq(schema.member.organizationId, schema.organization.id))
    .where(eq(schema.member.userId, userId))
    .orderBy(asc(schema.member.createdAt));
}
