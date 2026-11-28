"use client";

import { Card, CardContent } from "@leash/ui";
import { useState } from "react";
import { usePlatform } from "@/lib/platform";
import { Page, PageHeader, SectionTitle } from "./page";
import {
  type CreatedToken,
  InstallSnippets,
  RevealedToken,
  RevokeTokenDialog,
  TokenCreator,
  type TokenRow,
  TokenTable,
  useTokens,
} from "./tokens";

export function TokensPage() {
  const { organization, user, can, whyNot } = usePlatform();
  const { tokens, reload } = useTokens(organization.slug);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [revoking, setRevoking] = useState<TokenRow | null>(null);
  const canManage = can("tokens");
  return (
    <Page className="max-w-[960px]">
      <PageHeader
        title="Agent tokens"
        description="The hook on each machine sends one of these with every risky action. The gateway hashes it, finds this organisation and checks its Flagsmith. A token can ask, never answer: approvals, grants, policies and turning the kill switch off need a person. Revoke a token and that machine fails closed."
      />
      {canManage ? (
        <Card className="mb-8">
          <CardContent className="flex flex-col gap-4">
            <h2 className="font-semibold text-14 text-gray-1000">Create a token</h2>
            <TokenCreator
              org={organization.slug}
              defaultName={`${user.name.split(" ")[0]}'s laptop`}
              onCreated={(t) => {
                setCreated(t);
                void reload();
              }}
            />
            {created ? <RevealedToken token={created} /> : null}
            <InstallSnippets token={created?.token} />
          </CardContent>
        </Card>
      ) : (
        <p className="mb-6 text-13 text-gray-900">{whyNot("tokens")}</p>
      )}
      <SectionTitle>Tokens</SectionTitle>
      <TokenTable
        tokens={tokens}
        canManage={canManage}
        whyNot={whyNot("tokens")}
        onRevoke={setRevoking}
      />
      <RevokeTokenDialog
        org={organization.slug}
        token={revoking}
        onClose={() => setRevoking(null)}
        onRevoked={() => void reload()}
      />
    </Page>
  );
}
