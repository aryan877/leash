"use client";

import { AlertTriangleIcon, KeyIcon } from "@leash/icons";
import { agentMark } from "@leash/icons/marks";
import {
  Button,
  Card,
  CodeBlock,
  CopyButton,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  Input,
  Person,
  RelativeTime,
  SegmentedControl,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@leash/ui";
import { type FormEvent, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

export interface TokenRow {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdBy: string | null;
}

export interface CreatedToken {
  id: string;
  name: string;
  prefix: string;
  token: string;
}

export function useTokens(org: string) {
  const [tokens, setTokens] = useState<TokenRow[] | null>(null);
  const reload = useCallback(async () => {
    const res = await fetch(`/api/orgs/${org}/tokens`, { cache: "no-store" });
    if (res.ok) setTokens(((await res.json()) as { tokens: TokenRow[] }).tokens);
  }, [org]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { tokens, reload };
}

export function TokenCreator({
  org,
  defaultName,
  onCreated,
}: {
  org: string;
  defaultName: string;
  onCreated: (token: CreatedToken) => void;
}) {
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const res = await fetch(`/api/orgs/${org}/tokens`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });
    setBusy(false);
    const body = (await res.json()) as CreatedToken & { error?: string };
    if (!res.ok) {
      toast.error("Couldn't create the token", { description: body.error });
      return;
    }
    onCreated(body);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <Field
        label="Token name"
        htmlFor="token-name"
        hint="Where it will live, e.g. a laptop or CI."
        className="flex-1"
      >
        <Input
          id="token-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={80}
        />
      </Field>
      <Button type="submit" variant="primary" size="md" loading={busy} className="sm:mb-6">
        <KeyIcon aria-hidden />
        Create token
      </Button>
    </form>
  );
}

/** The plaintext token, once, with a loud reminder to copy it. */
export function RevealedToken({ token }: { token: CreatedToken }) {
  return (
    <Card className="overflow-hidden shadow-[0_0_0_1px_var(--ds-amber-500)]">
      <div className="flex items-start gap-2.5 border-b bg-amber-100 px-4 py-2.5 text-13 text-amber-1000">
        <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-900" aria-hidden />
        Copy “{token.name}” now. Leash stores only a hash, so this is the only time you'll see it.
      </div>
      <div className="flex items-center gap-2 px-4 py-3">
        <code className="min-w-0 flex-1 break-all font-mono text-13 text-gray-1000">
          {token.token}
        </code>
        <CopyButton value={token.token} />
      </div>
    </Card>
  );
}

const agents = [
  {
    id: "claude-code",
    label: "Claude Code",
    note: "Adds a PreToolUse hook to ~/.claude/settings.json.",
  },
  { id: "cursor", label: "Cursor", note: "Adds Leash's hooks to ~/.cursor/hooks.json." },
  {
    id: "codex",
    label: "Codex",
    note: "Adds a hook to ~/.codex/hooks.json; trust it once with /hooks in Codex.",
  },
  { id: "gemini", label: "Gemini CLI", note: "Adds a BeforeTool hook to ~/.gemini/settings.json." },
  {
    id: "copilot",
    label: "Copilot CLI",
    note: "Adds ~/.copilot/hooks/leash.json.",
  },
  {
    id: "opencode",
    label: "OpenCode",
    note: "Installs the Leash plugin in ~/.config/opencode/plugins.",
  },
] as const;

type AgentId = (typeof agents)[number]["id"];

const noSubscription = () => () => {};

/**
 * Per-agent one-liners for this console's /install.sh, with the real token filled in when there
 * is one. The installer downloads ~/.leash/bin/leash and hooks the chosen agent.
 */
export function InstallSnippets({ token }: { token?: string }) {
  const [tool, setTool] = useState<AgentId>("claude-code");
  const current = agents.find((a) => a.id === tool) ?? agents[0];
  const value = token ?? "lsh_…";
  const appUrl = useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => "",
  );
  return (
    <div className="flex flex-col gap-3">
      <SegmentedControl<AgentId>
        className="max-w-full overflow-x-auto [scrollbar-width:none]"
        label="Agent"
        value={tool}
        onValueChange={setTool}
        options={agents.map((a) => {
          const Mark = agentMark(a.id);
          return {
            value: a.id,
            label: (
              <>
                <Mark size={15} />
                {a.label}
              </>
            ),
          };
        })}
      />
      <CodeBlock
        code={`curl -fsSL ${appUrl}/install.sh | sh -s -- --token ${value} --agent ${current.id}`}
        highlights={token ? [] : ["lsh_…"]}
        tone="amber"
        caption="macOS or Linux · installs ~/.leash/bin/leash"
      />
      <p className="text-12 text-gray-800">
        {current.note} Run it once on each machine;{" "}
        <code className="text-gray-900">--agent all</code> hooks every agent. The same token works
        for every agent there, and they show up as <code className="text-gray-900">tool@host</code>{" "}
        in the sidebar. Tokens can ask but never approve: approvals need a person. Undo with{" "}
        <code className="text-gray-900">~/.leash/bin/leash uninstall</code>.
      </p>
    </div>
  );
}

export function TokenTable({
  tokens,
  canManage,
  whyNot,
  onRevoke,
}: {
  tokens: TokenRow[] | null;
  canManage: boolean;
  whyNot: string | null;
  onRevoke: (token: TokenRow) => void;
}) {
  if (!tokens) return <Skeleton className="h-40 w-full rounded-lg" />;
  if (tokens.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<KeyIcon />}
          title="No agent tokens yet"
          description="Create one per machine or CI runner. The hook sends it with every risky action."
        />
      </Card>
    );
  }
  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Token</TableHead>
            <TableHead>Created by</TableHead>
            <TableHead>Created</TableHead>
            <TableHead>Last used</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tokens.map((t) => (
            <TableRow key={t.id} className={t.revokedAt ? "opacity-55" : undefined}>
              <TableCell className="font-medium text-gray-1000">{t.name}</TableCell>
              <TableCell>
                <code className="font-mono text-12 text-gray-1000">
                  {t.prefix}
                  <span className="text-gray-700">••••••••</span>
                </code>
              </TableCell>
              <TableCell>{t.createdBy ? <Person name={t.createdBy} size="xs" /> : "–"}</TableCell>
              <TableCell className="text-gray-900">
                <RelativeTime date={t.createdAt} />
              </TableCell>
              <TableCell className="text-gray-900">
                {t.lastUsedAt ? <RelativeTime date={t.lastUsedAt} /> : "Never"}
              </TableCell>
              <TableCell className="text-right">
                {t.revokedAt ? (
                  <span className="text-12 text-gray-800">
                    Revoked <RelativeTime date={t.revokedAt} />
                  </span>
                ) : (
                  <span
                    title={canManage ? undefined : (whyNot ?? undefined)}
                    className="inline-flex"
                  >
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={!canManage}
                      onClick={() => onRevoke(t)}
                    >
                      Revoke
                    </Button>
                  </span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

export function RevokeTokenDialog({
  org,
  token,
  onClose,
  onRevoked,
}: {
  org: string;
  token: TokenRow | null;
  onClose: () => void;
  onRevoked: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const revoke = async () => {
    if (!token) return;
    setBusy(true);
    const res = await fetch(`/api/orgs/${org}/tokens/${token.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      toast.error("Couldn't revoke the token");
      return;
    }
    toast.success(`Revoked “${token.name}”`, {
      description: "Agents using it are refused from their next call.",
    });
    onRevoked();
    onClose();
  };
  return (
    <Dialog open={token !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogHeader onClose={onClose}>
        <DialogTitle>Revoke “{token?.name}”?</DialogTitle>
        <DialogDescription>
          Every agent using <code className="text-13 text-gray-1000">{token?.prefix}…</code> stops
          being able to ask Leash anything, so risky actions on those machines fail closed.
        </DialogDescription>
      </DialogHeader>
      <DialogBody />
      <DialogFooter>
        <span />
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={revoke}>
            Revoke token
          </Button>
        </div>
      </DialogFooter>
    </Dialog>
  );
}
