import { type Role, roleLabels } from "@leash/auth";
import { db, schema } from "@leash/database";
import { Button, Card } from "@leash/ui";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";
import { InviteActions, SwitchAccount } from "@/components/invite-actions";
import { getSession } from "@/lib/server/session";

export const metadata: Metadata = { title: "Invitation · Leash" };

export default async function Invite({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [row] = await db
    .select({
      invitation: schema.invitation,
      organization: schema.organization,
      inviter: { name: schema.user.name, email: schema.user.email },
    })
    .from(schema.invitation)
    .innerJoin(schema.organization, eq(schema.invitation.organizationId, schema.organization.id))
    .innerJoin(schema.user, eq(schema.invitation.inviterId, schema.user.id))
    .where(eq(schema.invitation.id, id));

  const usable =
    row && row.invitation.status === "pending" && row.invitation.expiresAt > new Date();
  if (!row || !usable) {
    return (
      <AuthShell
        title="This invitation can't be used"
        description={
          row?.invitation.status === "accepted"
            ? "It has already been accepted."
            : "It has expired or was revoked. Ask whoever invited you to send a new one."
        }
      >
        <Button asChild variant="secondary" size="md" className="w-full">
          <Link href="/">Go to Leash</Link>
        </Button>
      </AuthShell>
    );
  }

  const { invitation, organization, inviter } = row;
  const role = (invitation.role ?? "member") as Role;
  const session = await getSession();
  const next = `/invite/${id}`;
  const query = new URLSearchParams({ next, email: invitation.email });
  const sameEmail = session?.user.email.toLowerCase() === invitation.email.toLowerCase();

  return (
    <AuthShell
      title={`Join ${organization.name}`}
      description={
        <>
          <span className="text-gray-1000">{inviter.name}</span> invited{" "}
          <span className="text-gray-1000">{invitation.email}</span> to {organization.name} on
          Leash.
        </>
      }
    >
      <Card className="mb-5 px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-13 text-gray-900">Your role</span>
          <span className="rounded-full px-2 py-0.5 font-medium text-12 text-gray-1000 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-500)]">
            {roleLabels[role]?.label ?? role}
          </span>
        </div>
        <p className="mt-2 text-13 text-gray-900">{roleLabels[role]?.description}</p>
      </Card>
      {!session ? (
        <div className="flex flex-col gap-2">
          <Button asChild variant="primary" size="md" className="w-full">
            <Link href={`/sign-up?${query}`}>Create an account to accept</Link>
          </Button>
          <Button asChild variant="secondary" size="md" className="w-full">
            <Link href={`/sign-in?${query}`}>I already have an account</Link>
          </Button>
        </div>
      ) : sameEmail ? (
        <InviteActions
          invitationId={id}
          organizationId={organization.id}
          slug={organization.slug}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-13 text-amber-900">
            You're signed in as {session.user.email}, but this invitation is for {invitation.email}.
          </p>
          <SwitchAccount next={next} />
        </div>
      )}
    </AuthShell>
  );
}
