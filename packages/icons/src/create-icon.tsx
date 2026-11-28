import { createElement, type ReactElement, type SVGProps } from "react";

type Attrs = Readonly<Record<string, string | number>>;

/**
 * One drawing instruction on the 24×24 grid. A bare string is a path `d`; a tuple is any SVG
 * shape with its attributes, e.g. `["circle", { cx: 12, cy: 12, r: 9 }]`. Shapes inherit the
 * icon's stroke, so only pass `fill`/`stroke` when a part is meant to be solid.
 */
export type IconNode =
  | string
  | readonly ["path" | "circle" | "rect" | "line" | "polyline" | "ellipse", Attrs];

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  /** Rendered width and height in px. Default 16. */
  size?: number | string;
  /** Stroke width in grid units (24 per icon). Default 1.5, which is exactly 1px at 16px. */
  strokeWidth?: number | string;
  /** Accessible name. Without it the icon is decorative and `aria-hidden`. */
  title?: string;
}

export type Icon = ((props: IconProps) => ReactElement) & {
  displayName: string;
  /** Kebab-case name, also rendered as `data-icon`. */
  iconName: string;
};

const pascal = (name: string) =>
  name.replace(/(^|-)([a-z0-9])/g, (_, __: string, c: string) => c.toUpperCase());

/** Build a tree-shakeable icon component from grid instructions. */
export function createIcon(name: string, nodes: readonly IconNode[]): Icon {
  const children = nodes.map((node) =>
    typeof node === "string"
      ? createElement("path", { key: node, d: node })
      : createElement(node[0], { key: `${node[0]}${JSON.stringify(node[1])}`, ...node[1] }),
  );

  // biome-ignore lint/correctness/noComponentHookFactories: the factory runs once per export at module scope, never during render.
  function LeashIcon({ size = 16, strokeWidth = 1.5, className, title, ...rest }: IconProps) {
    return createElement(
      "svg",
      {
        xmlns: "http://www.w3.org/2000/svg",
        width: size,
        height: size,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        strokeWidth,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": title ? undefined : true,
        role: title ? "img" : undefined,
        focusable: "false",
        "data-icon": name,
        className: className ? `leash-icon ${className}` : "leash-icon",
        ...rest,
      },
      title ? createElement("title", null, title) : null,
      ...children,
    );
  }

  return Object.assign(LeashIcon, { displayName: `${pascal(name)}Icon`, iconName: name });
}
