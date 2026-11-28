"use client";

import { authClient } from "@leash/auth/client";
import { Button, Field, Input } from "@leash/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

type Provider = "github" | "google";

const providerLabels: Record<Provider, string> = { github: "GitHub", google: "Google" };

function ProviderIcon({ provider }: { provider: Provider }) {
  if (provider === "github")
    return (
      <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden>
        <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.8-5.5 3.8-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12s4.4 9.8 9.8 9.8c5.7 0 9.4-4 9.4-9.6 0-.6-.1-1.1-.2-1.6H12z"
      />
    </svg>
  );
}

/** "Continue with GitHub / Google". Only providers with credentials configured are passed in. */
export function SocialSignIn({ providers, next }: { providers: Provider[]; next?: string }) {
  const [busy, setBusy] = useState<Provider | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (providers.length === 0) return null;
  const go = async (provider: Provider) => {
    setBusy(provider);
    setError(null);
    const { error } = await authClient.signIn.social({
      provider,
      callbackURL: next || "/",
      newUserCallbackURL: "/onboarding",
      errorCallbackURL: "/sign-in",
    });
    if (error) {
      setError(errorText(error));
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      {providers.map((p) => (
        <Button
          key={p}
          type="button"
          variant="secondary"
          size="md"
          loading={busy === p}
          className="w-full"
          onClick={() => go(p)}
        >
          <ProviderIcon provider={p} />
          Continue with {providerLabels[p]}
        </Button>
      ))}
      {error ? (
        <p role="alert" className="text-13 text-red-900">
          {error}
        </p>
      ) : null}
      <div className="my-1 flex items-center gap-3 text-12 text-gray-800">
        <span className="h-px flex-1 bg-gray-alpha-400" />
        or use email
        <span className="h-px flex-1 bg-gray-alpha-400" />
      </div>
    </div>
  );
}

const errorText = (e: { message?: string; code?: string } | null | undefined) =>
  e?.message ?? (e?.code ? e.code.replace(/_/g, " ").toLowerCase() : "Something went wrong.");

export function SignInForm({ next, email: initialEmail }: { next?: string; email?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState(initialEmail ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await authClient.signIn.email({ email, password });
    if (error) {
      setError(error.status === 401 ? "That email and password don't match." : errorText(error));
      setBusy(false);
      return;
    }
    router.push(next || "/");
    router.refresh();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="Email" htmlFor="email">
        <Input
          id="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@company.com"
        />
      </Field>
      <Field label="Password" htmlFor="password">
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      {error ? (
        <p role="alert" className="text-13 text-red-900">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" size="md" loading={busy} className="mt-1 w-full">
        Sign in
      </Button>
    </form>
  );
}

export function SignUpForm({ next, email: initialEmail }: { next?: string; email?: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState(initialEmail ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await authClient.signUp.email({ name, email, password });
    if (error) {
      setError(errorText(error));
      setBusy(false);
      return;
    }
    router.push(next || "/onboarding");
    router.refresh();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="Name" htmlFor="name">
        <Input
          id="name"
          autoComplete="name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ada Lovelace"
        />
      </Field>
      <Field label="Work email" htmlFor="email">
        <Input
          id="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@company.com"
        />
      </Field>
      <Field label="Password" htmlFor="password" hint="At least 8 characters.">
        <Input
          id="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      {error ? (
        <p role="alert" className="text-13 text-red-900">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" size="md" loading={busy} className="mt-1 w-full">
        Create account
      </Button>
    </form>
  );
}
