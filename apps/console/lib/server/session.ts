import { auth, membershipBySlug, organizationsOf, type Session } from "@leash/auth";
import { db, schema } from "@leash/database";
import { asc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

/** The signed-in session for this request, or null. Cached per render. */
export const getSession = cache(async (): Promise<Session | null> => {
  return auth.api.getSession({ headers: await headers() });
});

export async function requireSession(next: string) {
  const session = await getSession();
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(next)}`);
  return session;
}

export interface OrgMember {
  memberId: string;
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
  joinedAt: string;
}

export async function membersOf(organizationId: string): Promise<OrgMember[]> {
  const rows = await db
    .select({
      memberId: schema.member.id,
      userId: schema.user.id,
      name: schema.user.name,
      email: schema.user.email,
      image: schema.user.image,
      role: schema.member.role,
      joinedAt: schema.member.createdAt,
    })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
    .where(eq(schema.member.organizationId, organizationId))
    .orderBy(asc(schema.member.createdAt));
  return rows.map((r) => ({ ...r, joinedAt: r.joinedAt.toISOString() }));
}

/** Session + membership for an org route; redirects to sign-in or 404s when not allowed. */
export const requireOrg = cache(async (slug: string) => {
  const session = await requireSession(`/${slug}`);
  const membership = await membershipBySlug(session.user.id, slug);
  if (!membership) notFound();
  return { session, ...membership };
});

export async function orgContext(slug: string) {
  const { session, organization, role } = await requireOrg(slug);
  const [orgs, members, connection] = await Promise.all([
    organizationsOf(session.user.id),
    membersOf(organization.id),
    db
      .select({
        status: schema.flagsmithConnection.status,
        apiUrl: schema.flagsmithConnection.apiUrl,
        projectId: schema.flagsmithConnection.projectId,
        environmentKey: schema.flagsmithConnection.environmentKey,
        connectedAt: schema.flagsmithConnection.connectedAt,
      })
      .from(schema.flagsmithConnection)
      .where(eq(schema.flagsmithConnection.organizationId, organization.id))
      .then((r) => r[0] ?? null),
  ]);
  return {
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      image: session.user.image ?? null,
    },
    organization: {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      logo: organization.logo ?? null,
    },
    role,
    orgs: orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug, role: o.role })),
    members,
    flagsmith: connection
      ? { ...connection, connectedAt: connection.connectedAt?.toISOString() ?? null }
      : null,
  };
}

export type OrgContext = Awaited<ReturnType<typeof orgContext>>;

/** Where "/" should land a signed-in user. */
export async function homeFor(session: Session) {
  const orgs = await organizationsOf(session.user.id);
  const active = orgs.find((o) => o.id === session.session.activeOrganizationId) ?? orgs[0] ?? null;
  return active ? `/${active.slug}/live` : "/onboarding";
}
