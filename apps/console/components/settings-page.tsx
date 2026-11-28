"use client";

import { authClient } from "@leash/auth/client";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Field,
  Input,
  StatusDot,
} from "@leash/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { usePlatform } from "@/lib/platform";
import { FlagsmithConnect } from "./flagsmith-connect";
import { Page, PageHeader } from "./page";

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

function General() {
  const { organization, can, whyNot } = usePlatform();
  const router = useRouter();
  const [name, setName] = useState(organization.name);
  const [slug, setSlug] = useState(organization.slug);
  const [busy, setBusy] = useState(false);
  const allowed = can("orgSettings");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const { error } = await authClient.organization.update({
      organizationId: organization.id,
      data: { name: name.trim(), slug: slugify(slug) },
    });
    setBusy(false);
    if (error) {
      toast.error("Couldn't save", { description: error.message });
      return;
    }
    toast.success("Saved");
    if (slugify(slug) !== organization.slug) router.replace(`/${slugify(slug)}/settings`);
    router.refresh();
  };
  return (
    <form onSubmit={submit}>
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Organisation</CardTitle>
            <CardDescription>Shown in the switcher, emails and every URL.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="org-name">
            <Input
              id="org-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!allowed}
              required
            />
          </Field>
          <Field label="Slug" htmlFor="org-slug" hint={`Pages live at /${slugify(slug) || "…"}`}>
            <Input
              id="org-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              disabled={!allowed}
              required
            />
          </Field>
        </CardContent>
        <CardFooter className="justify-between">
          <span className="text-12 text-gray-800">{allowed ? "" : whyNot("orgSettings")}</span>
          <Button type="submit" variant="primary" loading={busy} disabled={!allowed}>
            Save
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
}

function Gateway() {
  const { organization } = usePlatform();
  const [state, setState] = useState<"multi" | "single" | "offline" | null>(null);
  useEffect(() => {
    fetch(`/api/leash/${organization.slug}/health`, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) return setState("offline");
        const h = (await r.json()) as { multiTenant?: boolean };
        setState(h.multiTenant ? "multi" : "single");
      })
      .catch(() => setState("offline"));
  }, [organization.slug]);
  const copy = {
    multi: {
      tone: "green" as const,
      text: "Multi-tenant. The gateway checks this organisation's roles again and records who did what.",
    },
    single: {
      tone: "amber" as const,
      text: "This gateway is single-tenant, so it can't serve teams. Upgrade it.",
    },
    offline: { tone: "red" as const, text: "The gateway isn't answering." },
  };
  const c = state ? copy[state] : { tone: "gray" as const, text: "Checking…" };
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Gateway</CardTitle>
          <CardDescription>
            The console calls it server-side with LEASH_INTERNAL_TOKEN and your role. Agents call it
            with agent tokens, which can ask but never approve: approvals need a person.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex items-center gap-2 text-13 text-gray-1000">
        <StatusDot tone={c.tone} />
        {c.text}
      </CardContent>
    </Card>
  );
}

function DangerZone() {
  const { organization, can, whyNot } = usePlatform();
  const router = useRouter();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const allowed = can("deleteOrg");
  const remove = async () => {
    setBusy(true);
    const { error } = await authClient.organization.delete({ organizationId: organization.id });
    setBusy(false);
    if (error) {
      toast.error("Couldn't delete the organisation", { description: error.message });
      return;
    }
    toast(`${organization.name} was deleted`);
    router.push("/");
    router.refresh();
  };
  return (
    <Card className="shadow-[0_0_0_1px_var(--ds-red-400)]">
      <CardHeader>
        <div>
          <CardTitle>Delete organisation</CardTitle>
          <CardDescription>
            Removes {organization.name}, its members, agent tokens and history from Leash. Your
            Flagsmith project stays where it is.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <Field label={`Type ${organization.slug} to confirm`} htmlFor="confirm-delete">
          <Input
            id="confirm-delete"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            disabled={!allowed}
            autoComplete="off"
          />
        </Field>
      </CardContent>
      <CardFooter className="justify-between">
        <span className="text-12 text-gray-800">
          {allowed ? "This can't be undone." : whyNot("deleteOrg")}
        </span>
        <Button
          variant="secondary"
          className="text-red-900"
          loading={busy}
          disabled={!allowed || confirm !== organization.slug}
          onClick={remove}
        >
          Delete {organization.name}
        </Button>
      </CardFooter>
    </Card>
  );
}

/** Settings → General: name, URL and the danger zone. */
export function GeneralSettings() {
  const { organization } = usePlatform();
  return (
    <Page className="max-w-[880px]">
      <PageHeader title="General" description={`${organization.name} on Leash.`} />
      <div className="flex flex-col gap-6">
        <General />
        <DangerZone />
      </div>
    </Page>
  );
}

/** Settings → Flagsmith: the connection (streamed provisioning) and the gateway. */
export function FlagsmithSettings() {
  const { organization, can } = usePlatform();
  return (
    <Page className="max-w-[880px]">
      <PageHeader
        title="Flagsmith"
        description="Where this organisation's switches live. Re-provision after changing things in Flagsmith."
      />
      <div className="flex flex-col gap-6">
        <Card>
          <CardContent>
            <FlagsmithConnect org={organization.slug} canEdit={can("flagsmith")} />
          </CardContent>
        </Card>
        <Gateway />
      </div>
    </Page>
  );
}
