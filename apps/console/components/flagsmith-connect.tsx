"use client";

import {
  ArrowUpRightIcon,
  CheckIcon,
  CircleDashedIcon,
  ServerIcon,
  XCircleIcon,
} from "@leash/icons";
import { Button, Card, cn, Field, Input, Skeleton, Spinner } from "@leash/ui";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import {
  type ConnectRequest,
  createApi,
  type FlagsmithStatus,
  type ProvisionStep,
} from "@/lib/api";

// Offered in development, and on a hosted Leash that runs its own Flagsmith for new teams.
const bundledOffered =
  process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_LEASH_BUNDLED_FLAGSMITH === "1";

function StepIcon({ status }: { status: ProvisionStep["status"] | "running" }) {
  if (status === "running") return <Spinner className="size-4 text-gray-900" />;
  if (status === "done")
    return (
      <span className="inline-flex size-4 items-center justify-center rounded-full bg-green-700 text-black">
        <CheckIcon className="size-3" strokeWidth={3} aria-hidden />
      </span>
    );
  if (status === "missing")
    return <CircleDashedIcon className="size-4 text-amber-900" aria-hidden />;
  return <XCircleIcon className="size-4 text-red-900" aria-hidden />;
}

export function Checklist({ items, running }: { items: ProvisionStep[]; running: boolean }) {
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
        </li>
      ))}
      {running ? (
        <li className="flex items-center gap-3 py-2.5 text-14 text-gray-900">
          <StepIcon status="running" />
          Working in Flagsmith…
        </li>
      ) : null}
    </ol>
  );
}

const statusLook: Record<FlagsmithStatus["status"], { label: string; className: string }> = {
  connected: { label: "Connected", className: "bg-green-200 text-green-900" },
  pending: { label: "Provisioning", className: "bg-amber-200 text-amber-900" },
  error: { label: "Couldn't connect", className: "bg-red-200 text-red-900" },
  not_connected: { label: "Not connected", className: "bg-gray-alpha-200 text-gray-900" },
};

/**
 * Connects an organisation to Flagsmith through the gateway, which provisions everything Leash
 * needs (project, Agents environment, cap_* flags, kill switch, trusted-agents segment, autonomy
 * experiment, Feature Health, webhook) and streams one checklist step at a time.
 */
export function FlagsmithConnect({
  org,
  canEdit,
  onDone,
}: {
  org: string;
  canEdit: boolean;
  onDone?: (status: FlagsmithStatus) => void;
}) {
  const api = useMemo(() => createApi(org), [org]);
  const [status, setStatus] = useState<FlagsmithStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [steps, setSteps] = useState<ProvisionStep[] | null>(null);
  const [running, setRunning] = useState<"bundled" | "custom" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [apiUrl, setApiUrl] = useState("https://api.flagsmith.com");
  const [adminKey, setAdminKey] = useState("");
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    api
      .flagsmith()
      .then(setStatus)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [api]);

  const connect = async (body: ConnectRequest) => {
    setRunning("bundled" in body ? "bundled" : "custom");
    setSteps([]);
    setError(null);
    try {
      const done = await api.connectFlagsmith(body, (step) =>
        setSteps((list) => [...(list ?? []).filter((s) => s.id !== step.id), step]),
      );
      setStatus(done);
      setSteps(done.checklist.length ? done.checklist : null);
      if (done.error) setError(done.error);
      onDone?.(done);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(null);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void connect({ apiUrl: apiUrl.trim(), adminKey: adminKey.trim() });
  };

  const shown = steps ?? status?.checklist ?? [];
  const look = status ? statusLook[status.status] : null;
  // Connected: the setup is the news; connecting somewhere else is one click away.
  const settled = status?.connected && !changing && running === null;

  return (
    <div className="flex flex-col gap-4">
      {loading ? (
        <Skeleton className="h-6 w-64" />
      ) : look ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-13">
          <span
            className={cn(
              "inline-flex h-6 items-center rounded-full px-2 font-medium text-12",
              look.className,
            )}
          >
            {look.label}
          </span>
          {status?.apiUrl ? (
            <span className="font-mono text-12 text-gray-900">{status.apiUrl}</span>
          ) : null}
          {status?.projectId ? (
            <span className="text-12 text-gray-800">project {status.projectId}</span>
          ) : null}
          {status?.dashboardUrl ? (
            <a
              href={status.dashboardUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 text-12 text-gray-1000 hover:underline"
            >
              Open in Flagsmith <ArrowUpRightIcon className="size-3.5" aria-hidden />
            </a>
          ) : null}
        </div>
      ) : null}

      {canEdit && settled ? (
        <div>
          <Button variant="secondary" size="sm" onClick={() => setChanging(true)}>
            Connect a different Flagsmith
          </Button>
        </div>
      ) : canEdit ? (
        <>
          {bundledOffered ? (
            <Card className="flex flex-wrap items-center gap-3 px-4 py-3.5">
              <span className="inline-flex size-8 items-center justify-center rounded-md bg-gray-alpha-200">
                <ServerIcon className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-14 text-gray-1000">Leash's own Flagsmith</p>
                <p className="text-12 text-gray-900">
                  Leash creates a Flagsmith organisation just for this team on the self-hosted
                  Flagsmith that runs with it.
                </p>
              </div>
              <Button
                variant="primary"
                loading={running === "bundled"}
                disabled={running !== null}
                onClick={() => void connect({ bundled: true })}
              >
                Use Leash's Flagsmith
              </Button>
            </Card>
          ) : null}
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label="Flagsmith API URL" htmlFor="fs-url">
              <Input
                id="fs-url"
                type="url"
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
                minLength={8}
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
                required
              />
            </Field>
            <Button
              type="submit"
              variant="secondary"
              size="md"
              loading={running === "custom"}
              disabled={running !== null}
            >
              Connect
            </Button>
          </form>
          <p className="-mt-1 text-12 text-gray-800">
            The key is encrypted before it's stored. Leash uses it to create the project “Leash”,
            the Agents environment, the cap_* flags, the kill switch, the trusted-agents segment,
            the earned-autonomy experiment, Feature Health and a signed webhook back to Leash.
          </p>
        </>
      ) : (
        <p className="text-13 text-gray-900">
          Only owners and admins can change the Flagsmith connection.
        </p>
      )}

      {shown.length > 0 || running ? (
        <section aria-live="polite">
          {settled ? (
            <h3 className="mb-2 font-medium text-13 text-fg">What Leash set up in Flagsmith</h3>
          ) : null}
          <Card className="px-4 py-1">
            <Checklist items={shown} running={running !== null} />
          </Card>
        </section>
      ) : null}
      {error ? <p className="text-13 text-red-900">{error}</p> : null}
    </div>
  );
}
