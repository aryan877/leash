import { type ReactElement, type ReactNode, type SVGProps, useId } from "react";

export type MarkVariant = "color" | "mono";

export interface MarkProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  /** Rendered width and height in px. Default 16. */
  size?: number | string;
  /** `color` uses the brand's own colours; `mono` paints everything with `currentColor`. */
  variant?: MarkVariant;
  /** Accessible name. Without it the mark is decorative and `aria-hidden`. */
  title?: string;
}

export type Mark = ((props: MarkProps) => ReactElement) & { displayName: string; markName: string };

interface DrawContext {
  /** True for the full-colour variant. */
  color: boolean;
  /** A document-unique id prefix for gradients and masks. */
  id: string;
}

/**
 * Wraps a drawing function into a mark component with the shared props, sizing and a11y.
 * `draw` returns the SVG children for one variant; it may call no hooks.
 */
export function createMark(name: string, draw: (ctx: DrawContext) => ReactNode): Mark {
  // biome-ignore lint/correctness/noComponentHookFactories: the factory runs once per export at module scope, never during render.
  function LeashMarkComponent({
    size = 16,
    variant = "color",
    title,
    className,
    ...rest
  }: MarkProps) {
    const id = `lm${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
    return (
      // biome-ignore lint/a11y/noSvgWithoutTitle: <title> is rendered when `title` is passed; otherwise the svg is aria-hidden.
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden={title ? undefined : true}
        role={title ? "img" : undefined}
        focusable="false"
        data-mark={name}
        data-variant={variant}
        className={className ? `leash-mark ${className}` : "leash-mark"}
        {...rest}
      >
        {title ? <title>{title}</title> : null}
        {draw({ color: variant === "color", id })}
      </svg>
    );
  }
  return Object.assign(LeashMarkComponent, { displayName: name, markName: name });
}
