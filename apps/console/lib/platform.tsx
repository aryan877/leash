"use client";

import { type Action, can, whyNot } from "@leash/auth/permissions";
import { createContext, type ReactNode, useCallback, useContext, useMemo } from "react";
import type { OrgContext } from "@/lib/server/session";

export type Platform = OrgContext;

interface PlatformValue extends Platform {
  can: (action: Action) => boolean;
  /** Why the current member can't do it (for a disabled control's tooltip), or null. */
  whyNot: (action: Action) => string | null;
  /** `/acme` + path */
  href: (path: string) => string;
  /** A member by user id, name or email; falls back to the raw label. */
  person: (
    ref: string | null | undefined,
  ) => { name: string; image: string | null; userId?: string } | null;
}

const PlatformContext = createContext<PlatformValue | null>(null);

export function PlatformProvider({ value, children }: { value: Platform; children: ReactNode }) {
  const person = useCallback<PlatformValue["person"]>(
    (ref) => {
      if (!ref) return null;
      const key = ref.trim().toLowerCase();
      const m = value.members.find(
        (x) => x.userId === ref || x.name.toLowerCase() === key || x.email.toLowerCase() === key,
      );
      return m ? { name: m.name, image: m.image, userId: m.userId } : { name: ref, image: null };
    },
    [value.members],
  );
  const ctx = useMemo<PlatformValue>(
    () => ({
      ...value,
      can: (action) => can(value.role, action),
      whyNot: (action) => whyNot(value.role, action),
      href: (path) =>
        !path || path === "/"
          ? `/${value.organization.slug}`
          : `/${value.organization.slug}${path.startsWith("/") ? path : `/${path}`}`,
      person,
    }),
    [value, person],
  );
  return <PlatformContext.Provider value={ctx}>{children}</PlatformContext.Provider>;
}

export function usePlatform() {
  const ctx = useContext(PlatformContext);
  if (!ctx) throw new Error("usePlatform must be used inside an organisation route");
  return ctx;
}

/** Same as usePlatform, but null outside an org (auth pages, onboarding). */
export function useMaybePlatform() {
  return useContext(PlatformContext);
}
