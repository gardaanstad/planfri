import { cx } from "./cn";

/**
 * A button with a label: its shape and type without its size, which
 * `controlSize` gives (`controlBase` holds both). A button at a size of its
 * own takes `button(tone, size)` rather than overriding these.
 */
const controlShape = "inline-flex items-center justify-center gap-2 font-medium disabled:pointer-events-none";
const controlFrame = cx(controlShape, "disabled:opacity-45");
/** A button's usual size: 44px tall. A size names its height, radius, padding and type. */
export const controlSize = "min-h-11 rounded-xl px-4 text-sm";
export const controlBase = cx(controlFrame, controlSize);

/**
 * A button in one of the tones below at a size of its own, such as
 * `button(secondaryTone, "min-h-9 rounded-lg px-3 text-ui")`. The size gives
 * all four of the height, radius, padding and type, since classes setting
 * the same property don't override one another (see `cx`).
 */
export const button = (tone: string, size: string) => cx(controlFrame, tone, size);

/**
 * A filled tone's button (`primaryTone`, `dangerTone`). Disabled, a filled
 * button is no slab, faded or not: it empties to an outline with muted
 * words, at full strength, so it reads as not yet.
 */
export const filledButton = (tone: string, size: string) =>
  cx(
    controlShape,
    tone,
    "disabled:border-border-strong disabled:bg-transparent disabled:text-muted",
    size,
  );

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
 * A `ChoiceSelect` as a bare word, not a field: no frame or fill, washed
 * under the pointer, its menu at its end. Add the trigger's height,
 * padding, type and ink (`sortChoice`, the list's place).
 */
const bareChoiceFrame = cx(
  "w-auto",
  "[&_[data-slot=choice-trigger]]:gap-1.5 [&_[data-slot=choice-trigger]]:border-transparent [&_[data-slot=choice-trigger]]:bg-transparent!",
  "md:[&_[data-slot=choice-trigger]]:hover:bg-ink/[0.05]! md:[&_[data-slot=choice-trigger]]:hover:text-ink",
  // Hover tints and colours at once.
  "[&_[data-slot=choice-trigger]]:transition-none",
  "[&_[data-slot=choice-menu]]:left-auto [&_[data-slot=choice-menu]]:min-w-[205px] [&_[data-slot=choice-menu][data-open=false]]:hidden",
);
export const bareChoice = cx(bareChoiceFrame, "[&_[data-slot=choice-menu]]:right-0");

/**
 * The sort menu at the end of a count row (projects, comments, saved):
 * muted words in sentence case, as a control is (capitals only name a
 * figure), inking under the pointer. `sortChoice` has its chevron on the
 * content's edge, the trigger reaching 8px past it, and its menu's right
 * edge there too, not past the sheet's; `sortChoiceFlush` keeps it in.
 */
const sortTrigger = cx(
  "shrink-0",
  "[&_[data-slot=choice-trigger]]:min-h-9 [&_[data-slot=choice-trigger]]:px-2 [&_[data-slot=choice-trigger]]:text-muted",
);
const sortType =
  "[&_[data-slot=choice-trigger]]:font-sans [&_[data-slot=choice-trigger]]:text-ui [&_[data-slot=choice-trigger]]:normal-case [&_[data-slot=choice-trigger]]:tracking-normal";
/** `sortChoiceFlush` but for its type, for a row that sets its own. */
export const sortChoiceFrame = cx(bareChoice, sortTrigger);
export const sortChoiceFlush = cx(sortChoiceFrame, sortType);
export const sortChoice = cx(
  "-mr-2",
  bareChoiceFrame,
  sortTrigger,
  sortType,
  "[&_[data-slot=choice-menu]]:right-2",
);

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
// A flag in another colour (a danger's) takes `noteFlagFrame`.
export const noteFlagFrame = "w-1 shrink-0 hatch-diagonal";
export const noteFlag = cx(noteFlagFrame, "text-ink/40");

/**
 * Two or three options side by side (Prosjekt / Program, Område / Trasé):
 * cells in one ink frame, ruled between, the chosen one washed and set in
 * ink and medium, as a pressed view is (`aria-pressed` or `aria-checked`).
 */
export const segmentedFrame = "inline-flex items-stretch border border-ink bg-surface";
export const segmentedCell = cx(
  "relative inline-flex items-center justify-center gap-1.5 text-muted",
  "[&+&]:border-l [&+&]:border-ink",
  "hover:bg-surface-muted hover:text-ink",
  "aria-pressed:font-medium",
  "aria-checked:bg-ink/[0.08] aria-checked:font-medium aria-checked:text-ink",
  "pointer-coarse:min-h-10",
);
/** `segmentedCell` at its usual height and padding, washed when pressed. */
export const segmentedOption = cx(
  segmentedCell,
  "min-h-8 px-3 aria-pressed:bg-ink/[0.08] aria-pressed:text-ink",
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
 * `min-w-60` (`wide` on `DropdownPopup`). No motion: it's there as the mouse
 * goes down. `menuPopupFrame` is it but for its width and padding.
 */
export const menuPopupFrame =
  "rounded-xl border border-ink bg-surface text-ui shadow-popover outline-none";
export const menuPopup = cx(menuPopupFrame, "min-w-52 p-1.5");

/**
 * A row in `menuPopup`: the same wash for hover and the keyboard. Beside a
 * `menuSeparator` it reaches over half the separator's space (6px margins
 * and its 1px line), so a press there lands on a row.
 */
const menuItemBase = cx(
  "relative flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 outline-none select-none",
  "after:absolute after:inset-0 [&:has(+[role=separator])]:after:-bottom-1.75 [[role=separator]+&]:after:-top-1.5",
  "pointer-fine:data-highlighted:bg-surface-muted focus-visible:bg-surface-muted pointer-coarse:min-h-11",
  "[&>svg:first-child]:shrink-0",
);
// Its icon in ink, as its words: a menu's rows are all to hand.
export const menuItem = cx(menuItemBase, "text-ink [&>svg:first-child]:text-ink");

/** A row that destroys something: the row and its icon in danger. */
export const menuItemDanger = cx(menuItemBase, "text-danger [&>svg:first-child]:text-danger");

/** A row a guest can't use yet: muted, its icons fainter. */
export const menuItemLocked = cx(menuItemBase, "text-muted [&>svg]:text-muted/60");

/**
 * A hairline between groups in `menuPopup`, out to its edges. A border
 * rather than a 1px fill, since browsers snap a border to whole device
 * pixels: a fill on a fractional scale (125%) smears over two.
 */
export const menuSeparator = "-mx-1.5 my-1.5 h-0 border-t border-border";

/** A count on an accent tag, such as unseen suggestions. */
export const countBadge =
  "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-sm bg-accent px-1.25 font-mono text-2xs leading-none font-medium text-on-accent tabular-nums";

export const primaryTone =
  "border border-accent bg-accent text-on-accent hover:border-accent-strong hover:bg-accent-strong";
export const primaryButton = filledButton(primaryTone, controlSize);

/** `secondaryTone` on the paper, for a button over a wash. */
export const secondaryBorder = "border border-border-strong text-ink hover:bg-surface-muted";
export const secondaryTone = cx(secondaryBorder, "bg-transparent");
export const secondaryButton = button(secondaryTone, controlSize);

/**
 * The comment and update composer; its border carries focus. One that
 * opens out into a form (an update's) takes `composerFrame` and lays its
 * contents out itself.
 */
export const composerFrame = cx(
  "flex border border-border-strong bg-surface p-1",
  "focus-within:border-ink/35 focus-within:shadow-[0_1px_2px_rgb(20_28_24/0.06)]",
);
export const composerMotion =
  "transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none";
export const composer = cx(composerFrame, "items-end gap-1.5 rounded-xl", composerMotion);

/**
 * A borderless field inside the composer; 16px on mobile so iOS won't zoom.
 * `composerText` is its type and padding alone, for one sized otherwise.
 */
export const composerText = cx(
  "py-1.25 pr-1 pl-3 text-sm leading-normal outline-none",
  "placeholder:text-muted max-md:text-base",
);
export const composerField = cx("min-h-8 min-w-0 flex-1", composerText);

/** Round send button at the end of a comment or update composer. */
export const composerSend = cx(
  "inline-flex items-center justify-center gap-2 text-sm font-medium disabled:pointer-events-none",
  "border border-accent bg-accent text-on-accent hover:border-accent-strong hover:bg-accent-strong",
  "size-8 min-h-0 shrink-0 rounded-none p-0 shadow-none",
  "disabled:border-transparent disabled:bg-ink/[0.08] disabled:text-muted disabled:opacity-100",
);

export const dangerTone =
  "border border-danger bg-danger text-on-danger hover:border-danger-strong hover:bg-danger-strong";
export const dangerButton = filledButton(dangerTone, controlSize);

/** A destructive action that asks before it acts: outlined, not filled. */
export const dangerOutlineButton = button(
  "border border-danger/35 bg-transparent text-danger hover:border-danger/60 hover:bg-danger-soft hover:text-danger-strong",
  controlSize,
);

/** A link-like button: its words in accent (`textTone`), its size `textSize`. */
export const textHover = "border border-transparent hover:text-accent-strong hover:underline hover:underline-offset-4";
export const textTone = cx(textHover, "text-accent");
export const textSize = "min-h-11 rounded-lg px-2 text-sm";
export const textButton = button(textTone, textSize);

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

/**
 * A square button holding an icon: `iconFrame` and a size (`iconSize`),
 * and the wash and ink under the pointer (`iconHover`), which a button of
 * another kind (a danger) replaces.
 */
export const iconFrame = cx(
  "inline-flex shrink-0 items-center justify-center border border-transparent text-muted",
  "aria-pressed:text-accent",
  "disabled:pointer-events-none disabled:opacity-45",
);
export const iconHover = "hover:bg-ink/[0.05] hover:text-ink";
export const iconSize = "size-11 rounded-xl";
export const iconButton = cx(iconFrame, iconHover, iconSize);

/**
 * A text field: `fieldFrame` with a size (`fieldSize`: its height, radius,
 * padding and type) and its border's tone (`fieldTone`, or a danger's).
 */
export const fieldFrame = cx(
  "w-full border bg-surface text-ink outline-none",
  "placeholder:text-muted/80",
  "focus:ring-3",
  "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted disabled:opacity-45",
);
export const fieldTone = "border-border-strong focus:border-accent/55 focus:ring-accent/12";
export const fieldSize = "min-h-11 rounded-xl px-3 text-base";
export const fieldControl = cx(fieldFrame, fieldTone, fieldSize);

export const avatarTone = {
  sage: "bg-avatar-sage text-avatar-sage-ink",
  clay: "bg-avatar-clay text-avatar-clay-ink",
  blue: "bg-avatar-blue text-avatar-blue-ink",
} as const;

/**
 * A status's mark: a square in its colour, filled as a drawing's legend
 * would say the phase (outline, sparse or dense diagonal hatching, solid), so
 * it reads without colour too. 10px, or another size by `statusMarkSized`.
 */
const statusMarkShape = "inline-block shrink-0 rounded-none border-current";
const statusMark = cx(statusMarkShape, "size-2.5 border-[1.5px]");
/**
 * A phase's bar on a timeline: its mark's fill (`barFill`), framed in its
 * colour.
 */
const statusBar = "shadow-[inset_0_0_0_1px_currentColor]";

export const statusTone = {
  proposed: {
    mark: cx(statusMark, "text-status-proposed"),
    markFill: "text-status-proposed",
    // Only put forward: drawn dashed, as a drawing draws what isn't settled.
    bar: "text-status-proposed-ink band-dashed bg-status-proposed/8",
    barFill: "text-status-proposed-ink band-dashed bg-status-proposed/8",
    dot: "bg-status-proposed",
    fill: "fill-status-proposed",
    ring: "ring-status-proposed/25",
    badge: "border-status-proposed/30 text-status-proposed-ink",
  },
  planned: {
    mark: cx(statusMark, "text-status-planned hatch-sparse"),
    markFill: "text-status-planned hatch-sparse",
    bar: cx(statusBar, "text-status-planned hatch-sparse"),
    barFill: "text-status-planned hatch-sparse",
    dot: "bg-status-planned",
    fill: "fill-status-planned",
    ring: "ring-status-planned/20",
    badge: "border-status-planned/25 text-status-planned-ink",
  },
  construction: {
    mark: cx(statusMark, "text-status-construction hatch-diagonal"),
    markFill: "text-status-construction hatch-diagonal",
    bar: cx(statusBar, "text-status-construction hatch-diagonal"),
    barFill: "text-status-construction hatch-diagonal",
    dot: "bg-status-construction",
    fill: "fill-status-construction",
    ring: "ring-status-construction/20",
    badge: "border-status-construction/30 text-status-construction-ink",
  },
  completed: {
    mark: cx(statusMark, "text-status-completed bg-current"),
    markFill: "text-status-completed bg-current",
    bar: cx(statusBar, "text-status-completed bg-current"),
    barFill: "text-status-completed bg-current",
    dot: "bg-status-completed",
    fill: "fill-status-completed",
    ring: "ring-status-completed/20",
    badge: "border-status-completed/25 text-status-completed-ink",
  },
} as const;

/**
 * A status's mark at another size than 10px: its size and line, such as
 * `size-3 border-[1.5px]`, or `size-2 border` for a small one.
 */
export const statusMarkSized = (status: keyof typeof statusTone, size: string) =>
  cx(statusMarkShape, size, statusTone[status].markFill);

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
/**
 * The title's cell in `headerBar`, taking what the controls leave;
 * `headerTitleBase` is it but for its padding at the start and over and
 * under, for a title block of another height.
 */
// 13px above and below a 26px line: one line fills the 52px bar exactly,
// so a wrapped title adds only its lines, never more room.
export const headerTitleBase = "flex min-w-0 flex-1 items-center gap-2.5 pr-4";
// In from the side as far as the content's gutter on desktop (12px).
export const headerTitleCell = cx(headerTitleBase, "py-[13px] pl-3 max-md:pl-4.5");
/**
 * A control in `headerBar`: a square cell, no rule beside it; under the
 * pointer or open, a wash 4px in from its edges, as a tile's (`tileButton`).
 */
export const headerCell = cx(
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
export const mapSheet = cx(mapTile, "relative flex min-h-0 flex-1 flex-col overflow-hidden");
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
export const mobileTile = (side: "start" | "end") => cx(mapTile, screenSides[side]);
/**
 * A control in a tile, in ink: its hit area fills its cell, its wash under
 * the pointer (`cellWash`) 34px square, 4px clear of a 44px tile's frame
 * all round. `tileCellShape` is it but for its ink, for a muted control.
 */
export const tileCellShape = "group/cell relative flex shrink-0 items-center justify-center";
export const tileCell = cx(tileCellShape, "text-ink");
const cellWashTone =
  "inline-flex items-center justify-center group-hover/cell:bg-ink/[0.05] pointer-coarse:group-active/cell:bg-ink/[0.05]";
export const cellWash = cx(cellWashTone, "size-[34px]");
/**
 * `cellWash` round an icon and its name: as tall, and as wide as they are,
 * the name going where the sidebar is narrow.
 */
export const labelWash = cx(cellWashTone, "h-[34px] min-w-[34px] gap-1.5 px-2 text-ui narrow:px-0");
/**
 * A tile's square control whose icon is its only child (a menu's trigger):
 * the cell the tile's inner height, its wash drawn under the icon, 4px in.
 */
export const tileButtonBase = cx(
  tileCell,
  "h-full before:absolute before:inset-1 before:content-['']",
  "hover:before:bg-ink/[0.05] data-popup-open:before:bg-ink/[0.05] aria-expanded:before:bg-ink/[0.05]",
  "pointer-coarse:active:before:bg-ink/[0.05] disabled:pointer-events-none disabled:opacity-45",
  "[&>svg]:relative",
);
/** `tileButtonBase` at a tile's usual width; a wider tile sets its own. */
export const tileButton = cx(tileButtonBase, "w-[42px]");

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
