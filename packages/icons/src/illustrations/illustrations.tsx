/**
 * Empty-state line illustrations: 120×80, stroke-only, drawn in `currentColor` (set a dim text
 * colour on the parent) with one `accent` stroke that carries the meaning.
 */
import type { ReactElement, ReactNode, SVGProps } from "react";

export interface IllustrationProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  /** Rendered width in px; height follows at 2:3. Default 120. */
  width?: number;
  /** Colour of the single meaningful stroke. Each illustration has its own default. */
  accent?: string;
  /** Stroke width in viewBox units. Default 1.25. */
  strokeWidth?: number;
  /** Accessible name. Without it the illustration is decorative and `aria-hidden`. */
  title?: string;
}

export type Illustration = ((props: IllustrationProps) => ReactElement) & { displayName: string };

function createIllustration(
  name: string,
  defaultAccent: string,
  draw: (accent: string) => ReactNode,
): Illustration {
  // biome-ignore lint/correctness/noComponentHookFactories: the factory runs once per export at module scope, never during render.
  function LeashIllustration({
    width = 120,
    accent = defaultAccent,
    strokeWidth = 1.25,
    title,
    className,
    ...rest
  }: IllustrationProps) {
    return (
      // biome-ignore lint/a11y/noSvgWithoutTitle: <title> is rendered when `title` is passed; otherwise the svg is aria-hidden.
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={width}
        height={(width * 2) / 3}
        viewBox="0 0 120 80"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={title ? undefined : true}
        role={title ? "img" : undefined}
        focusable="false"
        data-illustration={name}
        className={className ? `leash-illustration ${className}` : "leash-illustration"}
        {...rest}
      >
        {title ? <title>{title}</title> : null}
        {draw(accent)}
      </svg>
    );
  }
  return Object.assign(LeashIllustration, { displayName: name });
}

/** No sessions yet: an idle terminal, cursor waiting, the leash lying slack beside it. */
export const NoSessionsIllustration = /* @__PURE__ */ createIllustration(
  "NoSessionsIllustration",
  "#4c9aff",
  (accent) => (
    <>
      <rect x="20" y="12" width="64" height="46" rx="6" />
      <path d="M20 22h64" />
      <circle cx="26.5" cy="17" r="1.25" />
      <circle cx="31.5" cy="17" r="1.25" />
      <circle cx="36.5" cy="17" r="1.25" />
      <path d="m29 31 4 4-4 4" />
      <path d="M37.5 39h6" stroke={accent} strokeWidth={1.75} />
      <path d="M29 47.5h24M29 52h14" opacity={0.4} />
      <path d="M84 44c7.5 0 8.5 4.5 10 9.5 1.4 4.6 2.8 7.5 5 8" />
      <circle cx="102.5" cy="61.5" r="3.5" />
      <path d="M10 66h100" opacity={0.25} />
    </>
  ),
);

/** Inbox zero: an empty tray, everything decided. */
export const InboxZeroIllustration = /* @__PURE__ */ createIllustration(
  "InboxZeroIllustration",
  "#3ecf8e",
  (accent) => (
    <>
      <path d="M36 47h13l3 5h16l3-5h13" />
      <path d="M36 47 42.3 31a3 3 0 0 1 2.8-1.9h29.8a3 3 0 0 1 2.8 1.9L84 47v14a3 3 0 0 1-3 3H39a3 3 0 0 1-3-3Z" />
      <circle cx="60" cy="15" r="8" stroke={accent} />
      <path d="m56.25 15.25 2.5 2.5 5-5.25" stroke={accent} strokeWidth={1.5} />
      <path d="M38 13.5v5M35.5 16h5M83 20v4M81 22h4" opacity={0.5} />
      <path d="M10 70h100" opacity={0.25} />
    </>
  ),
);

/** Not connected to Flagsmith: two ends of a cable that have not met. */
export const NotConnectedIllustration = /* @__PURE__ */ createIllustration(
  "NotConnectedIllustration",
  "#f5a524",
  (accent) => (
    <>
      <path d="M6 40h20" />
      <rect x="26" y="31" width="16" height="18" rx="4" />
      <path d="M42 35.5h6.5M42 44.5h6.5" />
      <rect x="72" y="31" width="16" height="18" rx="4" />
      <path d="M76.5 35.5h3M76.5 44.5h3" opacity={0.5} />
      <path d="M88 40h26" />
      <path d="M54 40h12" stroke={accent} strokeWidth={1.75} strokeDasharray="0.01 4" />
      <path
        d="m56.5 28.5 1.5 3M63.5 28.5l-1.5 3M56.5 51.5l1.5-3M63.5 51.5l-1.5-3"
        stroke={accent}
      />
    </>
  ),
);

/** No agent tokens yet: a key waiting for its slot. */
export const NoTokensIllustration = /* @__PURE__ */ createIllustration(
  "NoTokensIllustration",
  "#ededed",
  (accent) => (
    <>
      <rect x="14" y="14" width="92" height="52" rx="8" strokeDasharray="3 4" opacity={0.4} />
      <circle cx="40" cy="40" r="10" />
      <circle cx="37" cy="40" r="2.5" />
      <path d="M50 40h30M73 40v4.5M79.5 40v6" />
      <circle cx="91" cy="25" r="6" stroke={accent} />
      <path d="M91 22.25v5.5M88.25 25h5.5" stroke={accent} />
    </>
  ),
);
