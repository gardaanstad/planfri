import type { ComponentType, ReactNode, SVGProps } from "react";

/** An icon's props: its size in px (24 by default) and any SVG attribute. */
export type IconProps = Omit<SVGProps<SVGSVGElement>, "ref"> & { size?: number | string };

/** An icon component, from `./icons` or `./drawn-icons`. */
export type Icon = ComponentType<IconProps>;

/**
 * The frame every icon is drawn in: the viewBox, the size, `currentColor`,
 * hidden from assistive tech unless it's given a label, and an
 * `icon-<name>` class tests can find it by. See docs/icons.md.
 */
export function IconFrame({
  name,
  viewBox,
  size = 24,
  className,
  children,
  ...props
}: IconProps & { name: string; viewBox: string; children?: ReactNode }) {
  const labelled = props["aria-label"] != null || props["aria-labelledby"] != null;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={viewBox}
      width={size}
      height={size}
      fill="currentColor"
      focusable="false"
      aria-hidden={labelled ? undefined : true}
      role={labelled ? "img" : undefined}
      className={className ? `icon icon-${name} ${className}` : `icon icon-${name}`}
      {...props}
    >
      {children}
    </svg>
  );
}

/**
 * A Carbon icon (filled outlines on a 32 grid), for the generated `./icons`
 * and `./icons-shared`. Free of side effects, so an icon nothing imports
 * is dropped from the build.
 */
/* @__NO_SIDE_EFFECTS__ */
export function carbonIcon(name: string, body: ReactNode): Icon {
  function CarbonIcon(props: IconProps) {
    return (
      <IconFrame name={name} viewBox="0 0 32 32" {...props}>
        {body}
      </IconFrame>
    );
  }
  CarbonIcon.displayName = `Icon(${name})`;
  return CarbonIcon;
}
