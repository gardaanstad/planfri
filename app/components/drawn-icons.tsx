import { IconFrame, type IconProps } from "./icon";

/**
 * Icons Carbon doesn't have, or that need a stroke weight of their own,
 * drawn to its rules (docs/icons.md): a 32 grid, the glyph inside 28, a
 * 2-unit stroke, square ends, mitred joins.
 */
function Drawn({ name, strokeWidth = 2, ...props }: IconProps & { name: string }) {
  return (
    <IconFrame
      name={name}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="square"
      strokeLinejoin="miter"
      {...props}
    />
  );
}

/** The compact list: rows of a small square beside two lines of text. */
export function CompactListIcon(props: IconProps) {
  return (
    <Drawn name="compact-list" {...props}>
      <path d="M4 5h8v8H4zM4 19h8v8H4zM17 7h11M17 11h7M17 21h11M17 25h7" />
    </Drawn>
  );
}

/** The expanded list: one large card, the next ones' edges above and below. */
export function ExpandedListIcon(props: IconProps) {
  return (
    <Drawn name="expanded-list" {...props}>
      <path d="M4 10h24v12H4zM4 4h24M4 28h24" />
    </Drawn>
  );
}

/**
 * The sidebar's toggle: a sheet with its left column ruled off, a chevron
 * in the rest pointing where the column goes, in (`collapse`) or out.
 * Drawn heavier than the rest, as it carries the layout.
 */
export function SidebarIcon({ collapse, ...props }: IconProps & { collapse?: boolean }) {
  return (
    <Drawn name="sidebar" strokeWidth={2.5} {...props}>
      <path d="M4 4h24v24H4zM12 4v24" />
      <path d={collapse ? "M21 12l-4 4 4 4" : "M17 12l4 4-4 4"} />
    </Drawn>
  );
}

/** Something under way: three quarters of a ring, spun with `animate-spin`. */
export function LoaderIcon(props: IconProps) {
  return (
    <Drawn name="loader" strokeLinecap="butt" {...props}>
      <path d="M16 4a12 12 0 1 1-12 12" />
    </Drawn>
  );
}

/** A tick for small marks (a checkbox, a chosen row); raise `strokeWidth` below 16px. */
export function TickIcon(props: IconProps) {
  return (
    <Drawn name="tick" {...props}>
      <path d="M5 17l7 7L27 9" />
    </Drawn>
  );
}

/** A cross for small marks (a chip's ✕); raise `strokeWidth` below 16px. */
export function CrossIcon(props: IconProps) {
  return (
    <Drawn name="cross" {...props}>
      <path d="M7 7l18 18M25 7L7 25" />
    </Drawn>
  );
}

/** A magnifier for small marks (the filters' search badge). */
export function SearchMarkIcon(props: IconProps) {
  return (
    <Drawn name="search-mark" {...props}>
      <circle cx="13" cy="13" r="9" />
      <path d="M20 20l8 8" />
    </Drawn>
  );
}

/** Snapping: a horseshoe magnet, poles up. */
export function MagnetIcon(props: IconProps) {
  return (
    <Drawn name="magnet" {...props}>
      <path d="M6 4v12a10 10 0 0 0 20 0V4h-7v12a3 3 0 0 1-6 0V4zM6 10h7M19 10h7" />
    </Drawn>
  );
}

/** Comments: a square speech box, its tail dropping from the lower left. */
export function CommentIcon(props: IconProps) {
  return (
    <Drawn name="comment" {...props}>
      <path d="M4 5h24v17H13l-7 5v-5H4z" />
    </Drawn>
  );
}

/** Saving: a bookmark with a square top and a notched foot; `fill="currentColor"` while saved. */
export function SaveIcon(props: IconProps) {
  return (
    <Drawn name="save" {...props}>
      <path d="M8 4h16v24l-8-6-8 6z" />
    </Drawn>
  );
}

/**
 * Where one is: a surveyor's station mark, a ring with a dot at its
 * centre and four sight lines out to the grid's edge.
 */
export function LocateIcon(props: IconProps) {
  return (
    <Drawn name="locate" {...props}>
      <circle cx="16" cy="16" r="8" />
      <path d="M16 3v5M16 24v5M3 16h5M24 16h5" />
      <circle cx="16" cy="16" r="1.5" fill="currentColor" stroke="none" />
    </Drawn>
  );
}
