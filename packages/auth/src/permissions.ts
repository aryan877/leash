/**
 * Leash roles, per docs/PLATFORM.md:
 *
 * | Role     | View | Approve | Grant/revoke | Kill | Policies | Members & tokens | Flagsmith | Delete org |
 * | owner    |  ✓   |    ✓    |      ✓       |  ✓   |    ✓     |        ✓         |     ✓     |     ✓      |
 * | admin    |  ✓   |    ✓    |      ✓       |  ✓   |    ✓     |        ✓         |     ✓     |            |
 * | approver |  ✓   |    ✓    |      ✓       |  ✓   |          |                  |           |            |
 * | member   |  ✓   |         |              |      |          |                  |           |            |
 *
 * These access-control roles are the single source: Better Auth enforces them on its own
 * organization endpoints, and `can()` answers the same question for Leash's own actions.
 * Safe to import from client components.
 */
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/organization/access";

export const statement = {
  ...defaultStatements,
  approval: ["decide"],
  grant: ["create", "revoke"],
  kill: ["toggle"],
  policy: ["update"],
  token: ["create", "revoke"],
  flagsmith: ["connect"],
} as const;

export const ac = createAccessControl(statement);

const manage = {
  approval: ["decide"],
  grant: ["create", "revoke"],
  kill: ["toggle"],
  policy: ["update"],
  token: ["create", "revoke"],
  flagsmith: ["connect"],
  member: ["create", "update", "delete"],
  invitation: ["create", "cancel"],
  team: ["create", "update", "delete"],
  ac: ["create", "read", "update", "delete"],
} as const;

export const owner = ac.newRole({ ...manage, organization: ["update", "delete"] });
export const admin = ac.newRole({ ...manage, organization: ["update"] });
export const approver = ac.newRole({
  approval: ["decide"],
  grant: ["create", "revoke"],
  kill: ["toggle"],
  ac: ["read"],
});
export const member = ac.newRole({ ac: ["read"] });

export const roles = { owner, admin, approver, member } as const;
export type Role = keyof typeof roles;
export const roleNames = ["owner", "admin", "approver", "member"] as const satisfies Role[];

export const roleLabels: Record<Role, { label: string; description: string }> = {
  owner: { label: "Owner", description: "Everything, including deleting the organisation." },
  admin: {
    label: "Admin",
    description:
      "Everything except deleting the organisation: members, tokens, Flagsmith, policies.",
  },
  approver: {
    label: "Approver",
    description: "Approves and denies requests, grants and revokes access, flips the kill switch.",
  },
  member: { label: "Member", description: "Sees everything, changes nothing." },
};

/** The Leash actions the console and gateway gate on. */
export type Action =
  | "view"
  | "approve"
  | "grant"
  | "kill"
  | "policy"
  | "members"
  | "tokens"
  | "flagsmith"
  | "orgSettings"
  | "deleteOrg";

const needs: Record<Exclude<Action, "view">, Record<string, string[]>> = {
  approve: { approval: ["decide"] },
  grant: { grant: ["create", "revoke"] },
  kill: { kill: ["toggle"] },
  policy: { policy: ["update"] },
  members: { member: ["create", "update", "delete"], invitation: ["create", "cancel"] },
  tokens: { token: ["create", "revoke"] },
  flagsmith: { flagsmith: ["connect"] },
  orgSettings: { organization: ["update"] },
  deleteOrg: { organization: ["delete"] },
};

const isRole = (r: string): r is Role => r in roles;

/** Better Auth stores multiple roles as "admin,approver"; any one of them may allow the action. */
export function parseRoles(role: string | null | undefined): Role[] {
  return (role ?? "")
    .split(",")
    .map((r) => r.trim())
    .filter(isRole);
}

export function can(role: string | null | undefined, action: Action): boolean {
  const list = parseRoles(role);
  if (list.length === 0) return false;
  if (action === "view") return true;
  const request = needs[action];
  return list.some((r) => roles[r].authorize(request).success);
}

/** Plain-language reason shown on a disabled control. */
export function whyNot(role: string | null | undefined, action: Action): string | null {
  if (can(role, action)) return null;
  const who: Record<Exclude<Action, "view">, string> = {
    approve: "Only owners, admins and approvers can answer requests.",
    grant: "Only owners, admins and approvers can grant or revoke access.",
    kill: "Only owners, admins and approvers can use the kill switch.",
    policy: "Only owners and admins can change policies.",
    members: "Only owners and admins can manage members.",
    tokens: "Only owners and admins can manage agent tokens.",
    flagsmith: "Only owners and admins can change the Flagsmith connection.",
    orgSettings: "Only owners and admins can rename the organisation.",
    deleteOrg: "Only the owner can delete the organisation.",
  };
  return action === "view" ? "You're not a member of this organisation." : who[action];
}
