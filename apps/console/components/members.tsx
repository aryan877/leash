"use client";

import { authClient } from "@leash/auth/client";
import { type Role, roleLabels, roleNames } from "@leash/auth/permissions";
import { CheckIcon, MailIcon, MinusIcon } from "@leash/icons";
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Person,
  RelativeTime,
  Select,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@leash/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { usePlatform } from "@/lib/platform";

export interface InvitationRow {
  id: string;
  email: string;
  role: string | null;
  status: string;
  expiresAt: string | Date;
  createdAt?: string | Date;
  inviterId: string;
}

export function useInvitations(organizationId: string) {
  const [invitations, setInvitations] = useState<InvitationRow[] | null>(null);
  const reload = useCallback(async () => {
    const { data } = await authClient.organization.listInvitations({ query: { organizationId } });
    const now = Date.now();
    setInvitations(
      ((data ?? []) as InvitationRow[])
        .filter((i) => i.status === "pending" && new Date(i.expiresAt).getTime() > now)
        .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? ""))),
    );
  }, [organizationId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { invitations, reload };
}

const assignable: Role[] = ["admin", "approver", "member"];

export function InviteForm({ onInvited }: { onInvited: () => void }) {
  const { organization, role } = usePlatform();
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("approver");
  const [busy, setBusy] = useState(false);
  const roles = role.includes("owner") ? (["owner", ...assignable] as Role[]) : assignable;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const { error } = await authClient.organization.inviteMember({
      email: email.trim(),
      role: inviteRole,
      organizationId: organization.id,
    });
    setBusy(false);
    if (error) {
      toast.error("Couldn't send the invitation", { description: error.message });
      return;
    }
    toast.success(`Invited ${email.trim()}`, {
      description: `As ${roleLabels[inviteRole].label.toLowerCase()}. The email has an accept link.`,
    });
    setEmail("");
    onInvited();
  };

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_180px_auto] sm:items-end">
      <Field label="Email" htmlFor="invite-email">
        <Input
          id="invite-email"
          type="email"
          required
          placeholder="teammate@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <Field label="Role" htmlFor="invite-role">
        <Select
          id="invite-role"
          value={inviteRole}
          onChange={(e) => setInviteRole(e.target.value as Role)}
        >
          {roles.map((r) => (
            <option key={r} value={r}>
              {roleLabels[r].label}
            </option>
          ))}
        </Select>
      </Field>
      <Button type="submit" variant="primary" size="md" loading={busy}>
        <MailIcon aria-hidden />
        Send invite
      </Button>
    </form>
  );
}

export function InvitationList({
  invitations,
  onChange,
  canManage,
}: {
  invitations: InvitationRow[] | null;
  onChange: () => void;
  canManage: boolean;
}) {
  const { organization, person } = usePlatform();
  const [busy, setBusy] = useState<string | null>(null);
  if (!invitations) return <Skeleton className="h-16 w-full rounded-lg" />;
  if (invitations.length === 0) {
    return <p className="text-13 text-gray-800">No pending invitations.</p>;
  }
  const resend = async (i: InvitationRow) => {
    setBusy(i.id);
    const { error } = await authClient.organization.inviteMember({
      email: i.email,
      role: (i.role ?? "member") as Role,
      organizationId: organization.id,
      resend: true,
    });
    setBusy(null);
    if (error) toast.error("Couldn't resend", { description: error.message });
    else toast.success(`Sent again to ${i.email}`);
    onChange();
  };
  const revoke = async (i: InvitationRow) => {
    setBusy(i.id);
    const { error } = await authClient.organization.cancelInvitation({ invitationId: i.id });
    setBusy(null);
    if (error) toast.error("Couldn't revoke", { description: error.message });
    else toast(`Invitation for ${i.email} revoked`);
    onChange();
  };
  return (
    <Card className="overflow-hidden">
      <ul>
        {invitations.map((i) => {
          const inviter = person(i.inviterId);
          return (
            <li
              key={i.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 border-gray-alpha-200 border-b px-4 py-3 last:border-0"
            >
              <span className="inline-flex size-6 items-center justify-center rounded-full bg-gray-alpha-200 text-gray-900">
                <MailIcon className="size-3.5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-14 text-gray-1000">{i.email}</div>
                <div className="text-12 text-gray-800">
                  {roleLabels[(i.role ?? "member") as Role]?.label ?? i.role} · invited by{" "}
                  {inviter?.name ?? "a teammate"} · expires <RelativeTime date={i.expiresAt} />
                </div>
              </div>
              {canManage ? (
                <div className="flex gap-2">
                  <Button
                    size="xs"
                    variant="secondary"
                    loading={busy === i.id}
                    onClick={() => resend(i)}
                  >
                    Resend
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy === i.id}
                    onClick={() => revoke(i)}
                  >
                    Revoke
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function MembersTable({ canManage }: { canManage: boolean }) {
  const { members, user, organization, role: myRole } = usePlatform();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const ownerCount = members.filter((m) => m.role.includes("owner")).length;

  const changeRole = async (memberId: string, role: Role) => {
    setBusy(memberId);
    const { error } = await authClient.organization.updateMemberRole({
      memberId,
      role,
      organizationId: organization.id,
    });
    setBusy(null);
    if (error) toast.error("Couldn't change the role", { description: error.message });
    else toast.success(`Role changed to ${roleLabels[role].label.toLowerCase()}`);
    router.refresh();
  };
  const remove = async (memberId: string, name: string) => {
    setBusy(memberId);
    const { error } = await authClient.organization.removeMember({
      memberIdOrEmail: memberId,
      organizationId: organization.id,
    });
    setBusy(null);
    if (error) toast.error("Couldn't remove them", { description: error.message });
    else toast(`${name} was removed from ${organization.name}`);
    router.refresh();
  };

  if (members.length === 0) return <EmptyState title="No members" />;
  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Member</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Joined</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((m) => {
            const self = m.userId === user.id;
            const lastOwner = m.role.includes("owner") && ownerCount === 1;
            const editable =
              canManage &&
              !self &&
              !lastOwner &&
              (!m.role.includes("owner") || myRole.includes("owner"));
            return (
              <TableRow key={m.memberId}>
                <TableCell>
                  <span className="flex items-center gap-3">
                    <Avatar name={m.name} image={m.image} size="lg" />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-14 text-gray-1000">
                        {m.name}
                        {self ? (
                          <span className="ml-1.5 font-normal text-12 text-gray-800">you</span>
                        ) : null}
                      </span>
                      <span className="block truncate text-12 text-gray-900">{m.email}</span>
                    </span>
                  </span>
                </TableCell>
                <TableCell className="w-[200px]">
                  {editable ? (
                    <Select
                      aria-label={`Role for ${m.name}`}
                      value={m.role}
                      disabled={busy === m.memberId}
                      onChange={(e) => changeRole(m.memberId, e.target.value as Role)}
                      className="h-8 text-13"
                    >
                      {(myRole.includes("owner") ? roleNames : assignable).map((r) => (
                        <option key={r} value={r}>
                          {roleLabels[r].label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <span className="text-13 text-gray-1000">
                      {m.role
                        .split(",")
                        .map((r) => roleLabels[r.trim() as Role]?.label ?? r)
                        .join(", ")}
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-gray-900">
                  <RelativeTime date={m.joinedAt} />
                </TableCell>
                <TableCell className="text-right">
                  {editable ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      loading={busy === m.memberId}
                      onClick={() => remove(m.memberId, m.name)}
                    >
                      Remove
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

const matrix: { label: string; roles: Role[] }[] = [
  { label: "See everything", roles: ["owner", "admin", "approver", "member"] },
  { label: "Approve and deny requests", roles: ["owner", "admin", "approver"] },
  { label: "Grant and revoke access", roles: ["owner", "admin", "approver"] },
  { label: "Kill switch", roles: ["owner", "admin", "approver"] },
  { label: "Policies (capability modes, segments)", roles: ["owner", "admin"] },
  { label: "Members and agent tokens", roles: ["owner", "admin"] },
  { label: "Flagsmith connection", roles: ["owner", "admin"] },
  { label: "Delete the organisation", roles: ["owner"] },
];

/** The role matrix from docs/PLATFORM.md, so nobody has to guess what a role can do. */
export function RoleMatrix() {
  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Permission</TableHead>
            {roleNames.map((r) => (
              <TableHead key={r} className="text-center">
                {roleLabels[r].label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {matrix.map((row) => (
            <TableRow key={row.label}>
              <TableCell className="text-gray-1000">{row.label}</TableCell>
              {roleNames.map((r) => (
                <TableCell key={r} className="text-center">
                  {row.roles.includes(r) ? (
                    <CheckIcon className="mx-auto size-4 text-gray-1000" aria-label="yes" />
                  ) : (
                    <MinusIcon className="mx-auto size-4 text-gray-600" aria-label="no" />
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

export { Person };
