"use client";

import { Card, CardContent } from "@leash/ui";
import { usePlatform } from "@/lib/platform";
import { InvitationList, InviteForm, MembersTable, RoleMatrix, useInvitations } from "./members";
import { Page, PageHeader, SectionTitle } from "./page";

export function MembersPage() {
  const { organization, members, can, whyNot } = usePlatform();
  const { invitations, reload } = useInvitations(organization.id);
  const canManage = can("members");
  return (
    <Page className="max-w-[960px]">
      <PageHeader
        title="Members"
        description={`Everyone in ${organization.name}. Approvals go to owners, admins and approvers; whoever answers first wins, and their name goes on the grant.`}
      />
      {canManage ? (
        <Card className="mb-8">
          <CardContent>
            <h2 className="mb-3 font-semibold text-14 text-gray-1000">Invite a teammate</h2>
            <InviteForm onInvited={reload} />
          </CardContent>
        </Card>
      ) : (
        <p className="mb-6 text-13 text-gray-900">{whyNot("members")}</p>
      )}
      <SectionTitle>
        Members <span className="tabular text-gray-900">{members.length}</span>
      </SectionTitle>
      <MembersTable canManage={canManage} />
      <SectionTitle className="mt-10">Pending invitations</SectionTitle>
      <InvitationList invitations={invitations} onChange={reload} canManage={canManage} />
      <SectionTitle className="mt-10">What each role can do</SectionTitle>
      <RoleMatrix />
    </Page>
  );
}
