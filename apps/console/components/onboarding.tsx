"use client";

import { authClient } from "@leash/auth/client";
import { Button, Card, CardContent, cn, Field, Input } from "@leash/ui";
import { ArrowRight, Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { usePlatform } from "@/lib/platform";
import { FlagsmithConnect } from "./flagsmith-connect";
import { LeashMark } from "./logo";
import { InvitationList, InviteForm, useInvitations } from "./members";
import { type CreatedToken, InstallSnippets, RevealedToken, TokenCreator } from "./tokens";

export const steps = [
  { id: "organisation", label: "Create your organisation", hint: "Name and URL" },
  { id: "flagsmith", label: "Connect Flagsmith", hint: "Where the switches live" },
  { id: "install", label: "Install on your agents", hint: "One token, one command" },
  { id: "invite", label: "Invite your team", hint: "Approvers answer agents" },
] as const;

export type StepId = (typeof steps)[number]["id"];

export function OnboardingFrame({
  current,
  children,
  aside,
}: {
  current: StepId;
  children: ReactNode;
  aside?: ReactNode;
}) {
  const index = steps.findIndex((s) => s.id === current);
  return (
    <main className="mx-auto w-full max-w-[1040px] px-4 pt-10 pb-24 md:px-6">
      <div className="mb-10 flex items-center justify-between gap-4">
        <span className="flex items-center gap-2.5 text-gray-1000">
          <LeashMark className="size-6" />
          <span className="font-semibold text-16 tracking-[-0.02em]">Set up Leash</span>
        </span>
        {aside}
      </div>
      <div className="grid gap-8 md:grid-cols-[240px_minmax(0,1fr)] md:gap-12">
        <ol className="flex gap-2 overflow-x-auto md:flex-col md:gap-1">
          {steps.map((s, i) => {
            const done = i < index;
            const active = i === index;
            return (
              <li
                key={s.id}
                className={cn(
                  "flex min-w-[180px] items-start gap-3 rounded-lg px-3 py-2.5 md:min-w-0",
                  active && "bg-gray-alpha-100 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-300)]",
                )}
              >
                <span
                  className={cn(
                    "mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full font-medium text-11",
                    done
                      ? "bg-gray-1000 text-background-200"
                      : active
                        ? "bg-blue-700 text-white"
                        : "text-gray-800 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-500)]",
                  )}
                >
                  {done ? <Check className="size-3" strokeWidth={3} aria-hidden /> : i + 1}
                </span>
                <span className="min-w-0">
                  <span
                    className={cn(
                      "block text-14",
                      active || done ? "text-gray-1000" : "text-gray-900",
                    )}
                  >
                    {s.label}
                  </span>
                  <span className="block text-12 text-gray-800">{s.hint}</span>
                </span>
              </li>
            );
          })}
        </ol>
        <div className="min-w-0">{children}</div>
      </div>
    </main>
  );
}

function StepHeader({ title, description }: { title: string; description: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="font-semibold text-24 text-gray-1000">{title}</h1>
      <p className="mt-1.5 max-w-xl text-14 text-gray-900">{description}</p>
    </div>
  );
}

const reserved = new Set([
  "api",
  "sign-in",
  "sign-up",
  "invite",
  "onboarding",
  "settings",
  "new",
  "approvals",
  "agents",
  "capabilities",
  "autonomy",
  "audit",
  "live",
]);
const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

export function CreateOrganization() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [touched, setTouched] = useState(false);
  const [taken, setTaken] = useState(false);
  const [busy, setBusy] = useState(false);
  const finalSlug = slugify(touched ? slug : name);

  useEffect(() => {
    if (!finalSlug || reserved.has(finalSlug)) return;
    const t = setTimeout(async () => {
      const { error } = await authClient.organization.checkSlug({ slug: finalSlug });
      setTaken(Boolean(error));
    }, 300);
    return () => clearTimeout(t);
  }, [finalSlug]);

  const invalid = !finalSlug || reserved.has(finalSlug) || taken;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (invalid) return;
    setBusy(true);
    const { data, error } = await authClient.organization.create({
      name: name.trim(),
      slug: finalSlug,
    });
    if (error || !data) {
      toast.error("Couldn't create the organisation", { description: error?.message });
      setBusy(false);
      return;
    }
    await authClient.organization.setActive({ organizationId: data.id });
    router.push(`/onboarding/${finalSlug}?step=flagsmith`);
  };

  return (
    <>
      <StepHeader
        title="Create your organisation"
        description="One per company or team. Members, agent tokens, approvals and the audit trail all live inside it."
      />
      <Card>
        <form onSubmit={submit}>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Organisation name" htmlFor="org-name">
              <Input
                id="org-name"
                required
                autoFocus
                placeholder="Acme Rentals"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field
              label="URL"
              htmlFor="org-slug"
              error={
                finalSlug && reserved.has(finalSlug)
                  ? "That name is reserved."
                  : taken
                    ? "That URL is taken."
                    : undefined
              }
              hint={
                finalSlug ? `Your console: /${finalSlug}` : "Lowercase letters, numbers and dashes."
              }
            >
              <Input
                id="org-slug"
                required
                placeholder="acme"
                value={touched ? slug : finalSlug}
                aria-invalid={Boolean(finalSlug && (reserved.has(finalSlug) || taken))}
                onChange={(e) => {
                  setTouched(true);
                  setSlug(e.target.value);
                }}
              />
            </Field>
          </CardContent>
          <div className="flex justify-end border-t px-4 py-3">
            <Button
              type="submit"
              variant="primary"
              loading={busy}
              disabled={invalid || !name.trim()}
            >
              Create organisation
              <ArrowRight aria-hidden />
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}

function Nav({
  back,
  next,
  nextLabel = "Continue",
}: {
  back?: string;
  next: string;
  nextLabel?: string;
}) {
  return (
    <div className="mt-8 flex items-center justify-between gap-3">
      {back ? (
        <Button asChild variant="ghost">
          <Link href={back}>Back</Link>
        </Button>
      ) : (
        <span />
      )}
      <div className="flex gap-2">
        <Button asChild variant="ghost">
          <Link href={next}>Skip</Link>
        </Button>
        <Button asChild variant="primary">
          <Link href={next}>
            {nextLabel}
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      </div>
    </div>
  );
}

/** Steps 2–4, inside an organisation. */
export function SetupSteps({ step }: { step: Exclude<StepId, "organisation"> }) {
  const { organization, user, can } = usePlatform();
  const base = `/onboarding/${organization.slug}`;
  const [token, setToken] = useState<CreatedToken | null>(null);
  const { invitations, reload } = useInvitations(organization.id);

  if (step === "flagsmith") {
    return (
      <>
        <StepHeader
          title="Connect Flagsmith"
          description="Leash keeps every risky power as a Flagsmith flag, off by default. Point it at your Flagsmith and it checks what's there; anything missing is created for you."
        />
        <FlagsmithConnect org={organization.slug} canEdit={can("flagsmith")} />
        <Nav next={`${base}?step=install`} />
      </>
    );
  }
  if (step === "install") {
    return (
      <>
        <StepHeader
          title="Install on your agents"
          description="Create an agent token, then run one command on each machine. The hook asks Leash before anything risky and lets ordinary work through without waiting."
        />
        <Card>
          <CardContent className="flex flex-col gap-4">
            {can("tokens") ? (
              <TokenCreator
                org={organization.slug}
                defaultName={`${user.name.split(" ")[0]}'s laptop`}
                onCreated={setToken}
              />
            ) : null}
            {token ? <RevealedToken token={token} /> : null}
            <InstallSnippets token={token?.token} />
          </CardContent>
        </Card>
        <Nav back={`${base}?step=flagsmith`} next={`${base}?step=invite`} />
      </>
    );
  }
  return (
    <>
      <StepHeader
        title="Invite your team"
        description="Approvers answer agents' requests from their laptop or phone; whoever answers first wins. Members can watch but not decide."
      />
      <Card>
        <CardContent>
          <InviteForm onInvited={reload} />
        </CardContent>
      </Card>
      <div className="mt-4">
        <InvitationList invitations={invitations} onChange={reload} canManage={can("members")} />
      </div>
      <Nav
        back={`${base}?step=install`}
        next={`/${organization.slug}/live`}
        nextLabel="Open the console"
      />
    </>
  );
}
