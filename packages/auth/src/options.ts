import type { BetterAuthOptions } from "better-auth";
import { organization } from "better-auth/plugins/organization";
import { ac, roles } from "./permissions";

type OrganizationOptions = NonNullable<Parameters<typeof organization>[0]>;

/**
 * Everything about Leash auth that shapes the database: shared by the server config and the schema
 * generator, so the generated tables always match what runs.
 */
export function authOptions(
  extra: { sendInvitationEmail?: OrganizationOptions["sendInvitationEmail"] } = {},
) {
  return {
    appName: "Leash",
    emailAndPassword: { enabled: true, autoSignIn: true, minPasswordLength: 8 },
    plugins: [
      organization({
        ac,
        roles,
        creatorRole: "owner",
        allowUserToCreateOrganization: true,
        invitationExpiresIn: 7 * 24 * 60 * 60,
        cancelPendingInvitationsOnReInvite: true,
        sendInvitationEmail: extra.sendInvitationEmail,
      }),
    ],
  } satisfies BetterAuthOptions;
}
