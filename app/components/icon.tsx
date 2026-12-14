/**
 * lucide-react's icons, drawn the same with less code: the build makes each
 * icon imported from "lucide-react" a call of `icon` with its shapes
 * (`lucideIcons` in vite.config.mts), so the page carries neither lucide's
 * runtime nor each shape's React key. The SVG is lucide's, attribute for
 * attribute and class for class, for the props the app uses: size, width,
 * height, color, strokeWidth, absoluteStrokeWidth, className and any of
 * the SVG's own. (lucide's context provider isn't read; the app has none.)
 */
import { createElement, type ReactNode, type SVGProps } from "react";
import type { LucideProps } from "lucide-react";

/** A shape: a path's `d`, or a tag and its attributes. */
export type Shape = string | [string, Record<string, string>];

const merge = (...classes: (string | undefined)[]) =>
  classes
    .filter((name, index, all) => !!name && name.trim() !== "" && all.indexOf(name) === index)
    .join(" ")
    .trim();

const hasA11yProp = (props: object) => {
  for (const prop in props) if (prop.startsWith("aria-") || prop === "role" || prop === "title") return true;
  return false;
};

/** `names`: the icon's name, then its aliases, space-separated. */
export function icon(names: string, shapes: Shape[]) {
  const classes = names.split(" ").map((name) => `lucide-${name}`);
  const children = shapes.map((shape, key) =>
    typeof shape === "string"
      ? createElement("path", { d: shape, key })
      : createElement(shape[0], { ...shape[1], key }),
  );
  function Icon({
    color,
    size,
    width,
    height,
    strokeWidth,
    absoluteStrokeWidth,
    className = "",
    children: extra,
    ...rest
  }: LucideProps & { nonScalingStroke?: never }) {
    const stroke = strokeWidth ?? 2;
    const w = width ?? size ?? 24;
    return createElement(
      "svg",
      {
        xmlns: "http://www.w3.org/2000/svg",
        width: w,
        height: height ?? size ?? 24,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: color ?? "currentColor",
        strokeWidth: absoluteStrokeWidth ? (Number(stroke) * 24) / Number(w) : stroke,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        className: merge("lucide", ...classes, ...className.split(" ")),
        ...(!extra && !hasA11yProp(rest) && { "aria-hidden": "true" }),
        ...(rest as SVGProps<SVGSVGElement>),
      },
      ...children,
      ...(Array.isArray(extra) ? extra : [extra as ReactNode]),
    );
  }
  Icon.displayName = names.split(" ")[0];
  return Icon;
}
