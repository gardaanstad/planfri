import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

/**
 * Icons drawn as the rest of the sheet is: square corners, square line
 * ends, mitred joins, on lucide's 24px grid and 2px stroke so they sit
 * beside its icons.
 */
function Drawn({ size = 24, children, ...props }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="square"
      strokeLinejoin="miter"
      {...props}
    >
      {children}
    </svg>
  );
}

/** The compact list: rows of a small square beside two lines of text. */
export function CompactListIcon(props: IconProps) {
  return (
    <Drawn {...props}>
      <path d="M3 4h6v6H3zM3 14h6v6H3zM13 5h8M13 9h5M13 15h8M13 19h5" />
    </Drawn>
  );
}

/** The expanded list: one large card, the next ones' edges above and below. */
export function ExpandedListIcon(props: IconProps) {
  return (
    <Drawn {...props}>
      <path d="M3 7h18v10H3zM3 3h18M3 21h18" />
    </Drawn>
  );
}

/**
 * The sidebar's toggle: a sheet with its left column ruled off, a chevron
 * in the rest pointing where the column goes, in (`collapse`) or out.
 * Drawn heavier than the rest, as it carries the layout.
 */
export function SidebarIcon({
  collapse,
  ...props
}: IconProps & { collapse?: boolean }) {
  return (
    <Drawn strokeWidth={2.5} {...props}>
      <path d="M3 3h18v18H3zM9 3v18" />
      <path d={collapse ? "M16 9l-3 3 3 3" : "M13 9l3 3-3 3"} />
    </Drawn>
  );
}

/** Comments: a square speech box, its tail dropping from the lower left. */
export function CommentIcon(props: IconProps) {
  return (
    <Drawn {...props}>
      <path d="M3 4h18v13H10l-5 4v-4H3z" />
    </Drawn>
  );
}

/** Saving: a bookmark with a square top and a notched foot. */
export function SaveIcon(props: IconProps) {
  return (
    <Drawn {...props}>
      <path d="M6 3h12v18l-6-5-6 5z" />
    </Drawn>
  );
}
