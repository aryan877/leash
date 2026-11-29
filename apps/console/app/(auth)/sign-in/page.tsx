import { enabledProviders } from "@leash/auth";
import { Button } from "@leash/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignInForm, SocialSignIn } from "@/components/auth-forms";
import { AuthShell } from "@/components/auth-shell";
import { getSession, homeFor } from "@/lib/server/session";

export const metadata: Metadata = { title: "Sign in · Leash" };

const safeNext = (next?: string) =>
  next?.startsWith("/") && !next.startsWith("//") ? next : undefined;

export default async function SignIn({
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
      title="Sign in to Leash"
      description="Approve, deny and watch what your team's AI agents try to do."
      footer={
        <>
          New to Leash?{" "}
          <Link
            href={`/sign-up${query.size ? `?${query}` : ""}`}
            className="text-gray-1000 hover:underline"
          >
            Create an account
          </Link>
        </>
      }
    >
      {process.env.LEASH_DEMO_EMAIL ? (
        <form
          action="/demo"
          method="post"
          className="mb-2 flex flex-col gap-2 rounded-lg bg-gray-alpha-100 p-3 text-center"
        >
          <Button type="submit" variant="primary" size="md" className="w-full">
            Try the demo
          </Button>
          <p className="text-12 text-gray-900">
            Opens Rentflow, the team from the video. No account needed.
          </p>
        </form>
      ) : null}
      <SocialSignIn providers={enabledProviders()} next={safeNext(next)} />
      <SignInForm next={safeNext(next)} email={email} />
    </AuthShell>
  );
}
