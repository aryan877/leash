import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { PlatformProvider } from "@/lib/platform";
import { orgContext } from "@/lib/server/session";
import { LeashProvider } from "@/lib/store";

/** Every org page: signed in, a member of this org, inside the app shell. */
export default async function OrgLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ org: string }>;
}) {
  const ctx = await orgContext((await params).org);
  return (
    <PlatformProvider value={ctx}>
      <LeashProvider org={ctx.organization.slug}>
        <AppShell>{children}</AppShell>
      </LeashProvider>
    </PlatformProvider>
  );
}
