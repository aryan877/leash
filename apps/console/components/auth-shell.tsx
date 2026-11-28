import type { ReactNode } from "react";
import { LeashMark } from "./logo";

/** Centered, marketing-free shell for sign-in, sign-up, invitations and onboarding. */
export function AuthShell({
  title,
  description,
  children,
  footer,
  wide = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  return (
    <main className="flex min-h-dvh flex-col items-center px-4 pt-[12vh] pb-16">
      <div className={wide ? "w-full max-w-[880px]" : "w-full max-w-[380px]"}>
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="mb-6 inline-flex size-11 items-center justify-center rounded-xl bg-background-100 text-gray-1000 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)]">
            <LeashMark className="size-6" />
          </span>
          <h1 className="text-balance font-semibold text-24 text-gray-1000">{title}</h1>
          {description ? (
            <p className="mt-2 max-w-sm text-balance text-14 text-gray-900">{description}</p>
          ) : null}
        </div>
        {children}
        {footer ? <div className="mt-6 text-center text-13 text-gray-900">{footer}</div> : null}
      </div>
    </main>
  );
}
