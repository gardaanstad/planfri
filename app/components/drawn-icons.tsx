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
