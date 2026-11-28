import type { Metadata } from "next";
import Link from "next/link";
import { OnboardingFrame, SetupSteps, type StepId } from "@/components/onboarding";
import { PlatformProvider } from "@/lib/platform";
import { orgContext } from "@/lib/server/session";

export const metadata: Metadata = { title: "Set up · Leash" };

const valid = ["flagsmith", "install", "invite"] as const;

export default async function Setup({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<{ step?: string }>;
}) {
  const ctx = await orgContext((await params).org);
  const asked = (await searchParams).step;
  const step = valid.find((s) => s === asked) ?? "flagsmith";
  return (
    <PlatformProvider value={ctx}>
      <OnboardingFrame
        current={step as StepId}
        aside={
          <Link
            href={`/${ctx.organization.slug}/live`}
            className="text-13 text-gray-900 hover:text-gray-1000"
          >
            Skip setup for now
          </Link>
        }
      >
        <SetupSteps step={step} />
      </OnboardingFrame>
    </PlatformProvider>
  );
}
