import type { CSSProperties, ReactElement, SVGProps } from "react";

export interface LeashMarkProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  /** Rendered width and height in px. Default 16. */
  size?: number | string;
  /** Stroke width in grid units. Default 2. */
  strokeWidth?: number | string;
  /** Draw the app-icon version: the mark on a black rounded square with a hairline. */
  tile?: boolean;
  /** Accessible name. Without it the mark is decorative and `aria-hidden`. */
  title?: string;
}

/**
 * The cursive ℓ: the entry stroke is the cord in your hand, the loop is the handle, and the tail
 * runs out into the ring of the clasp.
 */
const loop =
  "M3.375 19.25c4.4-1.45 8.3-6.4 9.35-11.05.72-3.2-.25-5.2-2.05-5.2-2.15 0-3.2 2.95-3.2 6.75 0 5.15 1.85 9.25 5.4 9.25h3.25";
const ring = { cx: 18.375, cy: 19, r: 2.25 } as const;

export function LeashMark({
  size = 16,
  strokeWidth = 2,
  tile = false,
  title,
  className,
  ...rest
}: LeashMarkProps): ReactElement {
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: <title> is rendered when `title` is passed; otherwise the svg is aria-hidden.
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox={tile ? "-4 -4 32 32" : "0 0 24 24"}
      fill="none"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      focusable="false"
      data-mark="LeashMark"
      className={className ? `leash-mark ${className}` : "leash-mark"}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {tile ? (
        <rect
          x="-3.75"
          y="-3.75"
          width="31.5"
          height="31.5"
          rx="7"
          fill="#000"
          stroke="#2a2a2a"
          strokeWidth=".5"
        />
      ) : null}
      <g
        stroke={tile ? "#ededed" : "currentColor"}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={loop} />
        <circle {...ring} />
      </g>
    </svg>
  );
}

export interface LeashWordmarkProps {
  /** Cap height driver: the mark is `size` px and the word is set at 0.9 × `size`. Default 20. */
  size?: number;
  className?: string;
  style?: CSSProperties;
}

/** The mark plus "Leash" set in the inherited UI font (Geist in the console), for headers. */
export function LeashWordmark({ size = 20, className, style }: LeashWordmarkProps): ReactElement {
  return (
    <span
      className={className ? `leash-wordmark ${className}` : "leash-wordmark"}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: Math.round(size * 0.3),
        fontSize: size * 0.9,
        fontWeight: 600,
        letterSpacing: "-0.025em",
        lineHeight: 1,
        ...style,
      }}
    >
      <LeashMark size={size} strokeWidth={size < 20 ? 2.25 : 2} />
      <span>Leash</span>
    </span>
  );
}
