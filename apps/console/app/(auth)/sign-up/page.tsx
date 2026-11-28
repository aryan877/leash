import { enabledProviders } from "@leash/auth";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignUpForm, SocialSignIn } from "@/components/auth-forms";
import { AuthShell } from "@/components/auth-shell";
import { getSession, homeFor } from "@/lib/server/session";

export const metadata: Metadata = { title: "Create an account · Leash" };

const safeNext = (next?: string) =>
  next?.startsWith("/") && !next.startsWith("//") ? next : undefined;

export default async function SignUp({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; email?: string }>;
}) {
  const { next, email } = await searchParams;
  const session = await getSession();
  if (session) redirect(safeNext(next) ?? (await homeFor(session)));
  const query = new URLSearchParams({ ...(next ? { next } : {}), ...(email ? { email } : {}) });
  return (
    <AuthShell
      title="Create your Leash account"
      description="Then create an organisation, connect Flagsmith and put your agents on a leash."
      footer={
        <>
          Already have an account?{" "}
          <Link
            href={`/sign-in${query.size ? `?${query}` : ""}`}
            className="text-gray-1000 hover:underline"
          >
            Sign in
          </Link>
        </>
      }
    >
      <SocialSignIn providers={enabledProviders()} next={safeNext(next)} />
      <SignUpForm next={safeNext(next)} email={email} />
    </AuthShell>
  );
}
