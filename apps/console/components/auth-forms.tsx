"use client";

import { authClient } from "@leash/auth/client";
import { Button, Field, Input } from "@leash/ui";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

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
