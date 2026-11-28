import type { ReactNode } from "react";
import { KillBanner } from "@/components/kill-switch";
import { TopBar } from "@/components/top-bar";
import { PlatformProvider } from "@/lib/platform";
import { orgContext } from "@/lib/server/session";
import { LeashProvider } from "@/lib/store";

/** Every org page: signed in, a member of this org, with the org's live data and role. */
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
        <KillBanner />
        <TopBar />
        {children}
      </LeashProvider>
    </PlatformProvider>
  );
}
