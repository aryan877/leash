import type { Metadata } from "next";
import Link from "next/link";
import { CreateOrganization, OnboardingFrame } from "@/components/onboarding";
import { requireSession } from "@/lib/server/session";

export const metadata: Metadata = { title: "Create an organisation · Leash" };

export default async function Onboarding() {
  const session = await requireSession("/onboarding");
  return (
    <OnboardingFrame
      current="organisation"
      aside={
        <span className="text-13 text-gray-900">
          Signed in as <span className="text-gray-1000">{session.user.email}</span> ·{" "}
          <Link href="/" className="hover:text-gray-1000 hover:underline">
            Cancel
          </Link>
        </span>
      }
    >
      <CreateOrganization />
    </OnboardingFrame>
  );
}
