"use client";

import type { ChecklistItem } from "@leash/database";
import { Button, Card, cn, Field, Input, Spinner } from "@leash/ui";
import { Check, CircleDashed, CircleX, Server } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";

export interface ConnectionView {
  status: "pending" | "connected" | "error";
  apiUrl: string;
  projectId: number | null;
  environmentKey: string | null;
  checklist: ChecklistItem[] | null;
  error: string | null;
  connectedAt: string | null;
}

interface State {
  connection: ConnectionView | null;
  bundled: { apiUrl: string } | null;
}

export function useFlagsmithConnection(org: string) {
  const [state, setState] = useState<State | null>(null);
  useEffect(() => {
    fetch(`/api/orgs/${org}/flagsmith`, { cache: "no-store" })
      .then((r) => r.json())
      .then((s: State) => setState(s))
      .catch(() => setState({ connection: null, bundled: null }));
  }, [org]);
  return [state, setState] as const;
}

function StepIcon({ status }: { status: ChecklistItem["status"] | "running" }) {
  if (status === "running") return <Spinner className="size-4 text-gray-900" />;
  if (status === "done")
    return (
      <span className="inline-flex size-4 items-center justify-center rounded-full bg-green-700 text-black">
        <Check className="size-3" strokeWidth={3} aria-hidden />
      </span>
    );
  if (status === "missing") return <CircleDashed className="size-4 text-amber-900" aria-hidden />;
  return <CircleX className="size-4 text-red-900" aria-hidden />;
}

export function Checklist({ items, running }: { items: ChecklistItem[]; running: boolean }) {
  return (
    <ol className="flex flex-col">
      {items.map((item) => (
        <li
          key={item.id}
          className="flex animate-fade-in items-center gap-3 border-gray-alpha-200 border-b py-2.5 last:border-0"
        >
          <StepIcon status={item.status} />
          <span className="min-w-0 flex-1 text-14 text-gray-1000">{item.label}</span>
          {item.detail ? (
            <span
              className={cn(
                "max-w-[50%] truncate font-mono text-12",
                item.status === "error" ? "text-red-900" : "text-gray-800",
              )}
              title={item.detail}
            >
              {item.detail}
            </span>
          ) : null}
          {item.status === "missing" ? (
            <span className="shrink-0 text-12 text-amber-900">to create</span>
          ) : null}
        </li>
      ))}
      {running ? (
        <li className="flex items-center gap-3 py-2.5 text-14 text-gray-900">
          <StepIcon status="running" />
          Checking Flagsmith…
        </li>
      ) : null}
    </ol>
  );
}

/**
 * Connect an organisation to Flagsmith: paste an API URL + organisation API key, or use the
 * bundled local instance in dev. The checklist streams in as Leash checks each piece.
 */
export function FlagsmithConnect({
  org,
  canEdit,
  onDone,
}: {
  org: string;
  canEdit: boolean;
  onDone?: (status: ConnectionView["status"]) => void;
}) {
  const [state, setState] = useFlagsmithConnection(org);
  const [apiUrl, setApiUrl] = useState("https://api.flagsmith.com");
  const [adminKey, setAdminKey] = useState("");
  const [items, setItems] = useState<ChecklistItem[] | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{
    status: ConnectionView["status"];
    error: string | null;
  } | null>(null);

  const run = async (body: Record<string, string>) => {
    setRunning(true);
    setItems([]);
    setResult(null);
    const res = await fetch(`/api/orgs/${org}/flagsmith`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setResult({ status: "error", error: err.error ?? `Leash answered ${res.status}.` });
      setRunning(false);
      return;
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as
          | { type: "step"; item: ChecklistItem }
          | { type: "done"; status: ConnectionView["status"]; error: string | null };
        if (msg.type === "step") setItems((list) => [...(list ?? []), msg.item]);
        else {
          setResult({ status: msg.status, error: msg.error });
          onDone?.(msg.status);
        }
      }
    }
    setRunning(false);
    const fresh = await fetch(`/api/orgs/${org}/flagsmith`, { cache: "no-store" }).then((r) =>
      r.json(),
    );
    setState(fresh as State);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run({ mode: "custom", apiUrl, adminKey });
  };

  const current = state?.connection;
  const shown = items ?? current?.checklist ?? null;
  const status = result?.status ?? current?.status ?? null;

  return (
    <div className="flex flex-col gap-4">
      {status ? (
        <div className="flex items-center gap-2 text-13">
          <span
            className={cn(
              "inline-flex h-6 items-center gap-1.5 rounded-full px-2 font-medium text-12",
              status === "connected"
                ? "bg-green-200 text-green-900"
                : status === "error"
                  ? "bg-red-200 text-red-900"
                  : "bg-amber-200 text-amber-900",
            )}
          >
            {status === "connected"
              ? "Connected"
              : status === "error"
                ? "Couldn't connect"
                : "Needs provisioning"}
          </span>
          {current?.apiUrl ? (
            <span className="font-mono text-12 text-gray-900">{current.apiUrl}</span>
          ) : null}
          {current?.projectId ? (
            <span className="text-12 text-gray-800">project {current.projectId}</span>
          ) : null}
        </div>
      ) : null}

      {canEdit ? (
        <>
          {state?.bundled ? (
            <Card className="flex flex-wrap items-center gap-3 px-4 py-3.5">
              <span className="inline-flex size-8 items-center justify-center rounded-md bg-gray-alpha-200">
                <Server className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-14 text-gray-1000">Bundled local Flagsmith</p>
                <p className="truncate font-mono text-12 text-gray-900">{state.bundled.apiUrl}</p>
              </div>
              <Button
                variant="primary"
                loading={running}
                onClick={() => void run({ mode: "bundled" })}
              >
                Use the bundled local Flagsmith
              </Button>
            </Card>
          ) : null}
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label="Flagsmith API URL" htmlFor="fs-url">
              <Input
                id="fs-url"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                required
              />
            </Field>
            <Field label="Organisation API key" htmlFor="fs-key">
              <Input
                id="fs-key"
                type="password"
                autoComplete="off"
                placeholder="Organisation settings → API keys"
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
                required
              />
            </Field>
            <Button type="submit" variant="secondary" size="md" loading={running}>
              Connect
            </Button>
          </form>
          <p className="-mt-1 text-12 text-gray-800">
            The key is encrypted with this server's LEASH_SECRET before it's stored. Leash uses it
            to create the project “Leash”, the Agents environment, the cap_* flags, the kill switch,
            the trusted-agents segment, the autonomy experiment, Feature Health and the webhook.
          </p>
        </>
      ) : (
        <p className="text-13 text-gray-900">
          Only owners and admins can change the Flagsmith connection.
        </p>
      )}

      {shown && shown.length > 0 ? (
        <Card className="px-4 py-1">
          <Checklist items={shown} running={running} />
        </Card>
      ) : running ? (
        <Card className="px-4 py-1">
          <Checklist items={[]} running />
        </Card>
      ) : null}
      {result?.error ? <p className="text-13 text-red-900">{result.error}</p> : null}
    </div>
  );
}
