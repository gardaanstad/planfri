import { cn } from "./cn";

export const controlBase = [
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4",
  "text-sm font-medium",
  "disabled:pointer-events-none disabled:opacity-45",
].join(" ");

/**
 * An outlined button with a label: a project's actions. Beside the filter
 * pills, so the same height and type.
 */
export const pillButton = [
  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-border-strong px-3.5 text-ui font-medium text-ink",
  "hover:bg-surface-muted",
  "[&>svg]:shrink-0",
].join(" ");

/**
 * The sort menu at the end of a count row (projects, comments, saved):
 * muted words in sentence case, as a control is (capitals only name a
 * figure), inking under the pointer; its chevron on the content's edge,
 * and its menu's right edge there too, not past the sheet's.
 */
export const sortChoice = [
  "-mr-2 w-auto shrink-0",
  "[&_[data-slot=choice-trigger]]:min-h-9 [&_[data-slot=choice-trigger]]:gap-1.5 [&_[data-slot=choice-trigger]]:border-transparent [&_[data-slot=choice-trigger]]:bg-transparent! [&_[data-slot=choice-trigger]]:px-2 [&_[data-slot=choice-trigger]]:text-muted",
  "[&_[data-slot=choice-trigger]]:font-sans [&_[data-slot=choice-trigger]]:text-ui [&_[data-slot=choice-trigger]]:normal-case [&_[data-slot=choice-trigger]]:tracking-normal",
  "md:[&_[data-slot=choice-trigger]]:hover:bg-ink/[0.05]! md:[&_[data-slot=choice-trigger]]:hover:text-ink",
  // Hover tints and colours at once.
  "[&_[data-slot=choice-trigger]]:transition-none",
  // The trigger reaches 8px past the content's edge (`-mr-2`); the menu
  // stops at the edge.
  "[&_[data-slot=choice-menu]]:right-2 [&_[data-slot=choice-menu]]:left-auto [&_[data-slot=choice-menu]]:min-w-[205px] [&_[data-slot=choice-menu][data-open=false]]:hidden",
].join(" ");

/**
 * A band of diagonal hatching between ink rules, as a drawing marks a
 * section off: under a project's head, over its tabs.
 */
export const hatchRule = "h-2 border-y border-ink text-ink/40 hatch-diagonal";

/**
 * A note on the sheet (the list's welcome, an open consultation): no frame
 * of its own, flagged by a narrow band of hatching down its left edge
 * (`noteFlag`), as a drawing flags a note in its margin.
 */
export const noteFrame = "flex items-stretch";
export const noteFlag = "w-1 shrink-0 text-ink/40 hatch-diagonal";

/**
 * Two or three options side by side (Prosjekt / Program, Område / Trasé):
 * cells in one ink frame, ruled between, the chosen one washed and set in
 * ink and medium, as a pressed view is (`aria-pressed` or `aria-checked`).
 */
export const segmentedFrame = "inline-flex items-stretch border border-ink bg-surface";
export const segmentedOption = cn(
  "relative inline-flex min-h-8 items-center justify-center gap-1.5 px-3 text-muted",
  "[&+&]:border-l [&+&]:border-ink",
  "hover:bg-surface-muted hover:text-ink",
  "aria-pressed:bg-ink/[0.08] aria-pressed:font-medium aria-pressed:text-ink",
  "aria-checked:bg-ink/[0.08] aria-checked:font-medium aria-checked:text-ink",
  "pointer-coarse:min-h-10",
);

/**
 * A tab's label (a project's Oppdateringer / Kommentarer, Innstillinger's
 * sections): words in sentence case, medium, muted until current. Capitals
 * are for naming figures (`text-label`), not for controls.
 */
export const tabLabel =
  "font-sans text-sm leading-5 font-medium whitespace-nowrap text-muted";

/**
 * A phone's sheets and drawers of controls: a long press there means the
 * row, not its words, so they don't select. Fields still do.
 */
export const unselectable =
  "select-none [&_:is(input,textarea,[contenteditable=true])]:select-text";

/**
 * A desktop dropdown (Base UI `Menu.Popup`, through `DropdownPopup`):
 * actions or settings. Menus with long rows or switches widen it with
 * `min-w-60`. No motion: it's there as the mouse goes down.
 */
export const menuPopup =
  "min-w-52 rounded-xl border border-ink bg-surface p-1.5 text-ui shadow-popover outline-none";

/**
 * A row in `menuPopup`: the same wash for hover and the keyboard. Beside a
 * `menuSeparator` it reaches over half the separator's space (6px margins
 * and its 1px line), so a press there lands on a row.
 */
export const menuItem = cn(
  "relative flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-ink outline-none select-none",
  "after:absolute after:inset-0 [&:has(+[role=separator])]:after:-bottom-1.75 [[role=separator]+&]:after:-top-1.5",
  "pointer-fine:data-highlighted:bg-surface-muted focus-visible:bg-surface-muted pointer-coarse:min-h-11",
  // Its icon in ink, as its words: a menu's rows are all to hand.
  "[&>svg:first-child]:shrink-0 [&>svg:first-child]:text-ink",
);

/** Destroys something, in a menu or on its own: the row and its icon in danger. */
export const menuItemDanger = "text-danger [&>svg:first-child]:text-danger";

/**
 * A hairline between groups in `menuPopup`, out to its edges. A border
 * rather than a 1px fill, since browsers snap a border to whole device
 * pixels: a fill on a fractional scale (125%) smears over two.
 */
export const menuSeparator = "-mx-1.5 my-1.5 h-0 border-t border-border";

/** A count on an accent tag, such as unseen suggestions. */
export const countBadge =
  "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-sm bg-accent px-1.25 font-mono text-2xs leading-none font-medium text-on-accent tabular-nums";

/**
 * Disabled, a filled button is no slab, faded or not: it empties to an
 * outline with muted words, at full strength, so it reads as not yet.
 */
const filledDisabled =
  "disabled:border-border-strong disabled:bg-transparent disabled:text-muted disabled:opacity-100";

export const primaryButton = [
  controlBase,
  "border border-accent bg-accent text-on-accent",
  "hover:border-accent-strong hover:bg-accent-strong",
  filledDisabled,
].join(" ");

export const secondaryButton = [
  controlBase,
  "border border-border-strong bg-transparent text-ink",
  "hover:bg-surface-muted",
].join(" ");

/** The comment and update composer; its border carries focus. */
export const composer = cn(
  "flex items-end gap-1.5 rounded-xl border border-border-strong bg-surface p-1",
  "transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none",
  "focus-within:border-ink/35 focus-within:shadow-[0_1px_2px_rgb(20_28_24/0.06)]",
);

/** A borderless field inside the composer; 16px on mobile so iOS won't zoom. */
export const composerField = cn(
  "min-h-8 min-w-0 flex-1 py-1.25 pr-1 pl-3 text-sm leading-normal outline-none",
  "placeholder:text-muted max-md:text-base",
);

/** Round send button at the end of a comment or update composer. */
export const composerSend = cn(
  primaryButton,
  "size-8 min-h-0 shrink-0 rounded-none p-0 shadow-none",
  "disabled:border-transparent disabled:bg-ink/[0.08] disabled:text-muted disabled:opacity-100",
);

export const dangerButton = [
  controlBase,
  "border border-danger bg-danger text-on-danger",
  "hover:border-danger-strong hover:bg-danger-strong",
  filledDisabled,
].join(" ");

/** A destructive action that asks before it acts: outlined, not filled. */
export const dangerOutlineButton = [
  controlBase,
  "border border-danger/35 bg-transparent text-danger",
  "hover:border-danger/60 hover:bg-danger-soft hover:text-danger-strong",
].join(" ");

export const textButton = [
  controlBase,
  "min-h-11 rounded-lg border border-transparent px-2 text-accent",
  "hover:text-accent-strong hover:underline hover:underline-offset-4",
].join(" ");

/** Inline link text: a faint underline that darkens on hover. */
export const textLink =
  "underline decoration-ink/35 underline-offset-3 transition-[text-decoration-color] duration-150 hover:decoration-current motion-reduce:transition-none";

export const accountView =
  "motion-safe:animate-preview-in";

/**
 * The map's controls: one 44px-wide box framed in ink holding square
 * buttons, a rule (`mapControlDivider`) between groups.
 */
export const mapControls =
  "flex w-11 shrink-0 flex-col items-center rounded-xl border border-ink bg-surface p-0.5";

/**
 * A square button in `mapControls`, its corners following the box's. Its
 * reach takes in the box's padding and border, so the box has no dead
 * edge.
 */
export const mapControlButton = [
  "relative grid size-9.5 shrink-0 place-items-center rounded-lg text-ink",
  "after:absolute after:-inset-x-0.75 first:after:-top-0.75 last:after:-bottom-0.75",
  "hover:bg-surface-muted aria-pressed:bg-surface-muted",
  "disabled:pointer-events-none disabled:opacity-45",
].join(" ");

/** The rule between groups in `mapControls`, out to the frame. */
export const mapControlDivider = "-mx-0.5 my-0.5 w-[calc(100%+4px)] shrink-0 border-border-strong";

export const iconButton = [
  "inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-transparent text-muted",
  "hover:bg-ink/[0.05] hover:text-ink",
  "aria-pressed:text-accent",
  "disabled:pointer-events-none disabled:opacity-45",
].join(" ");

export const fieldControl = [
  "min-h-11 w-full rounded-xl border border-border-strong bg-surface px-3 text-base text-ink outline-none",
  "placeholder:text-muted/80",
  "focus:border-accent/55 focus:ring-3 focus:ring-accent/12",
  "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted disabled:opacity-45",
].join(" ");

export const avatarTone = {
  sage: "bg-avatar-sage text-avatar-sage-ink",
  clay: "bg-avatar-clay text-avatar-clay-ink",
  blue: "bg-avatar-blue text-avatar-blue-ink",
} as const;

/**
 * A status's mark: a square in its colour, filled as a drawing's legend
 * would say the phase (outline, sparse or dense diagonal hatching, solid), so
 * it reads without colour too. 10px; `size-*` overrides it.
 */
const statusMark =
  "inline-block size-2.5 shrink-0 rounded-none border-[1.5px] border-current";
/** A phase's bar on a timeline: its mark's fill, framed in its colour. */
const statusBar = "shadow-[inset_0_0_0_1px_currentColor]";

export const statusTone = {
  proposed: {
    mark: cn(statusMark, "text-status-proposed"),
    // Only put forward: drawn dashed, as a drawing draws what isn't settled.
    bar: "text-status-proposed-ink band-dashed bg-status-proposed/8",
    dot: "bg-status-proposed",
    fill: "fill-status-proposed",
    ring: "ring-status-proposed/25",
    badge: "border-status-proposed/30 text-status-proposed-ink",
  },
  planned: {
    mark: cn(statusMark, "text-status-planned hatch-sparse"),
    bar: cn(statusBar, "text-status-planned hatch-sparse"),
    dot: "bg-status-planned",
    fill: "fill-status-planned",
    ring: "ring-status-planned/20",
    badge: "border-status-planned/25 text-status-planned-ink",
  },
  construction: {
    mark: cn(statusMark, "text-status-construction hatch-diagonal"),
    bar: cn(statusBar, "text-status-construction hatch-diagonal"),
    dot: "bg-status-construction",
    fill: "fill-status-construction",
    ring: "ring-status-construction/20",
    badge: "border-status-construction/30 text-status-construction-ink",
  },
  completed: {
    mark: cn(statusMark, "text-status-completed bg-current"),
    bar: cn(statusBar, "text-status-completed bg-current"),
    dot: "bg-status-completed",
    fill: "fill-status-completed",
    ring: "ring-status-completed/20",
    badge: "border-status-completed/25 text-status-completed-ink",
  },
} as const;

/**
 * A panel's title (a project, Lagret, Forslag), in its header's title cell
 * (`headerTitleCell`).
 */
export const panelTitle = "text-title";

/**
 * A panel's header, as a drawing's title block: a bar ruled off below in
 * ink and always drawn, never coming in with the scroll. Its title has a
 * cell of its own, as much room above the text as below; each control is
 * a square cell the bar's full height (`headerCell`), unruled, its wash a
 * square 4px in. On phones it stands under the sheet's grip, the sheet's
 * own top rule above it.
 */
export const headerBar =
  "relative z-20 flex min-h-13 shrink-0 items-stretch border-b border-ink bg-surface max-md:mt-5";
/** The title's cell in `headerBar`, taking what the controls leave. */
// 13px above and below a 26px line: one line fills the 52px bar exactly,
// so a wrapped title adds only its lines, never more room.
// In from the side as far as the content's gutter on desktop (12px).
export const headerTitleCell =
  "flex min-w-0 flex-1 items-center gap-2.5 py-[13px] pr-4 pl-3 max-md:pl-4.5";
/**
 * A control in `headerBar`: a square cell, no rule beside it; under the
 * pointer or open, a wash 4px in from its edges, as a tile's (`tileButton`).
 */
export const headerCell = cn(
  "relative grid w-13 shrink-0 place-items-center self-stretch rounded-none text-ink",
  "before:absolute before:inset-1 before:content-['']",
  "hover:before:bg-surface-muted data-popup-open:before:bg-surface-muted aria-expanded:before:bg-surface-muted",
  "pointer-coarse:active:before:bg-surface-muted disabled:pointer-events-none disabled:opacity-45",
  "[&>svg]:relative",
);
/** Cells that hold other controls (a sort menu): padded, unruled. */
export const headerGroupCell = "flex shrink-0 items-center px-1.5";

/**
 * Desktop: what stands over the map apart from the sheets (the sidebar's
 * bar of tiles, the corner card collapsed, a project's header): a plain
 * ink frame on paper. Popovers keep their ring of paper; tiles don't.
 */
export const mapTile = "border border-ink bg-surface";
/** A sheet laid over the map: a `mapTile` that holds a scroller. */
export const mapSheet = cn(mapTile, "relative flex min-h-0 flex-1 flex-col overflow-hidden");
/**
 * Phones: drawers run edge to edge at every height, so what meets the
 * screen's sides has no frame there. `start` and `end` open one side
 * alone, for tiles side by side.
 */
const screenSides = {
  start: "border-l-transparent",
  end: "border-r-transparent",
};
/**
 * Phones: the sheet of a drawer whose parts stand apart (a project's,
 * under its header's tiles): ruled in ink along its top alone, edge to
 * edge; its bottom is the drawer's (`ScrollFade`).
 */
export const mobileSheet =
  "relative flex min-h-0 flex-1 flex-col overflow-hidden border-t border-ink bg-surface shadow-popover";
/** Phones: a tile riding a drawer above its sheet, at one of its sides. */
export const mobileTile = (side: "start" | "end") => cn(mapTile, screenSides[side]);
/**
 * A control in a tile, in ink: its hit area fills its cell, its wash under
 * the pointer (`cellWash`) 34px square, 4px clear of a 44px tile's frame
 * all round.
 */
export const tileCell =
  "group/cell relative flex shrink-0 items-center justify-center text-ink";
export const cellWash =
  "inline-flex size-[34px] items-center justify-center group-hover/cell:bg-ink/[0.05] pointer-coarse:group-active/cell:bg-ink/[0.05]";
/**
 * A tile's square control whose icon is its only child (a menu's trigger):
 * the cell the tile's inner height, its wash drawn under the icon, 4px in.
 */
export const tileButton = cn(
  tileCell,
  "h-full w-[42px] before:absolute before:inset-1 before:content-['']",
  "hover:before:bg-ink/[0.05] data-popup-open:before:bg-ink/[0.05] aria-expanded:before:bg-ink/[0.05]",
  "pointer-coarse:active:before:bg-ink/[0.05] disabled:pointer-events-none disabled:opacity-45",
  "[&>svg]:relative",
);

/**
 * A title that may run to several lines: breaks between words, never
 * clipped; hyphenates only long compounds ("Jernbaneutbyggingen"), and breaks
 * a word too long for its line anywhere, as a last resort. `anywhere` rather
 * than `break-word`, so such a word also narrows the box it sits in (a
 * button, a flex item) instead of pushing it wider. Pair it with
 * `text-balance` or `text-pretty`, and a line clamp where the room is fixed.
 */
export const wrapTitle =
  "wrap-anywhere hyphens-auto [hyphenate-limit-chars:10_4_4]";

/**
 * How far a panel title's line sits below the top of its controls. On
 * desktop its capitals start as far below the panel's top as its first
 * letter is in from the side, within the 44px buttons' height; on phones,
 * under the grip, the line is centred on the 40px buttons.
 */
export const panelTitleTop = { desktop: "pt-2.25", mobile: "pt-1.5" };

/**
 * The room below a panel title's line that the buttons beside it leave on
 * one line, kept when the title wraps past them.
 */
export const panelTitleBottom = { desktop: "mb-1.25", mobile: "mb-1.5" };

/** A panel's scrolling body, under its header (`underHeader`). */
export const panelScroll =
  "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4.5 pb-8 scroller md:px-gutter-scroll";

/**
 * A scroller under a `headerBar`: its content starts clear of the bar's
 * rule, and what it scrolls to stops as far below it. `underHeaderGap`
 * gives a little more, for content that starts with a heading of its own.
 */
// Desktop: 12px, as far as the gutter is in from the sides.
export const underHeader = "pt-4 scroll-pt-4 md:pt-3 md:scroll-pt-3";
export const underHeaderGap = "pt-5 scroll-pt-5 md:pt-4 md:scroll-pt-4";

/**
 * Whether an element's focus came from the keyboard: visible to the browser,
 * and not just after a press (`data-pointer`, see layout.tsx).
 */
export const keyboardFocused = (element: Element | null) =>
  !!element?.matches(":focus-visible:not(:root[data-pointer] *)");
