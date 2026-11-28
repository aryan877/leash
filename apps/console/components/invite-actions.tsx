"use client";

import { authClient } from "@leash/auth/client";
import { Button } from "@leash/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

export function InviteActions({
  invitationId,
  organizationId,
  slug,
}: {
  invitationId: string;
  organizationId: string;
  slug: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);

  const accept = async () => {
    setBusy("accept");
    const { error } = await authClient.organization.acceptInvitation({ invitationId });
    if (error) {
      toast.error("Couldn't accept the invitation", { description: error.message });
      setBusy(null);
      return;
    }
    await authClient.organization.setActive({ organizationId });
    router.push(`/${slug}/approvals`);
    router.refresh();
  };

  const decline = async () => {
    setBusy("decline");
    await authClient.organization.rejectInvitation({ invitationId });
    router.push("/");
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-2">
      <Button
        variant="primary"
        size="md"
        className="w-full"
        loading={busy === "accept"}
        disabled={busy !== null}
        onClick={accept}
      >
        Accept invitation
      </Button>
      <Button
        variant="ghost"
        size="md"
        className="w-full"
        loading={busy === "decline"}
        disabled={busy !== null}
        onClick={decline}
      >
        Decline
      </Button>
    </div>
  );
}

export function SwitchAccount({ next }: { next: string }) {
  const router = useRouter();
  return (
    <Button
      variant="secondary"
      size="md"
      className="w-full"
      onClick={async () => {
        await authClient.signOut();
        router.push(`/sign-in?next=${encodeURIComponent(next)}`);
        router.refresh();
      }}
    >
      Sign in with another account
    </Button>
  );
}
