import { cx } from "./cn";

/**
 * A button with a label: its shape and type without its size, which
 * `controlSize` gives. A button at a size of its own takes `button(tone, size)` rather than overriding these.
 */
const controlShape = "inline-flex items-center justify-center gap-2 font-medium disabled:pointer-events-none";
const controlFrame = cx(controlShape, "disabled:opacity-45");
/** A button's usual size: 44px tall. A size names its height, radius, padding and type. */
export const controlSize = "min-h-11 rounded-xl px-4 text-sm";
/** A smaller button's size, 36px tall: one at a row's end (Logg ut in Innstillinger). */
export const smallControlSize = "min-h-9 rounded-lg px-3 text-ui pointer-coarse:min-h-10";

/**
 * A button in one of the tones below at a size of its own, such as
 * `button(secondaryTone, "min-h-9 rounded-lg px-3 text-ui")`. The size gives
 * all four of the height, radius, padding and type, since classes setting
 * the same property don't override one another (see `cx`).
 */
export const button = (tone: string, size: string) => cx(controlFrame, tone, size);

/** A filled tone's button (`primaryTone`, `dangerTone`): faded while disabled, as every button. */
export const filledButton = button;

/**
 * An outlined button with a label: a project's actions. Beside the filter
 * pills, so the same height and type.
 */
export const pillButton = [
  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border-strong px-3.5 text-ui font-medium text-ink",
  "hover:bg-surface-muted",
  "[&>svg]:shrink-0",
].join(" ");

/** A `pillButton`'s reach and wash under a finger: 44px, half the 8px to its neighbours. */
const pillTouch =
  "relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1 pointer-coarse:active:bg-surface-muted";
/** A `pillButton` on a wash (a notice's box): on the paper, for a finger too. */
export const answerPill = cx(pillButton, pillTouch, "bg-surface");

/**
 * `pillButton` for something kept on or off (saving a project, following a
 * place): on, its icon fills in the accent; its label says it's so.
 */
export const keptButton = cx(
  pillButton,
  "[&>svg]:text-muted hover:[&>svg]:text-ink aria-pressed:[&>svg]:text-accent",
  pillTouch,
);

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
 * Two or three options side by side (Prosjekt / Program, Område / Trasé):
 * a segmented control, the chosen one a raised pill in a quiet track, set
 * in ink and medium (`aria-pressed` or `aria-checked`).
 */
const segmentedTrack = "inline-flex items-stretch gap-0.5 bg-surface-muted p-0.5";
export const segmentedFrame = cx(segmentedTrack, "rounded-lg");
/**
 * A heading's line that a segmented control stands at the end of, now and
 * then: as tall without it as with it, on touch too, so what's under it
 * stays where it is as the control comes and goes.
 */
export const segmentedHeadLine = "flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-2 pointer-coarse:min-h-11";
/**
 * A text that changes in place and may wrap: with the longest it takes in
 * `data-room`, unseen under it, it's as tall whichever shows, so what's
 * under it stays where it is. The text in an element of its own.
 */
export const textRoom = "grid *:[grid-area:1/1] after:invisible after:[grid-area:1/1] after:content-[attr(data-room)]";
/** The longest of some texts, for `textRoom`. */
export const longest = (texts: readonly (string | undefined)[]) => texts.reduce<string>((most, text) => (text && text.length > most.length ? text : most), "");
const segmentedCellTone = cx(
  "relative inline-flex items-center justify-center gap-1.5 text-muted",
  "hover:text-ink",
  "aria-pressed:font-medium aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:shadow-xs",
  "aria-checked:bg-surface aria-checked:font-medium aria-checked:text-ink aria-checked:shadow-xs",
);
export const segmentedCell = cx(segmentedCellTone, "rounded-md pointer-coarse:min-h-10");
/**
 * A segmented control in a tile, beside its `cellWashLabel` cells (the
 * transit bar's Linjer / Fartsgrenser): its track 36px tall as their washes
 * are, on phones too, its options in the bar's `text-ui`. Pressed on touch,
 * an option not chosen washes as a cell does; focused from the keyboard,
 * the ring stays inside the track. In a phone's bar (`phoneBar`), whose
 * ends are round, the track and its options are too (`phoneSegmentedFrame`,
 * `phoneSegmentedOption`).
 */
const tileSegmentedTone = cx(
  segmentedCellTone,
  "h-8 text-ui whitespace-nowrap",
  "pointer-coarse:active:not-aria-checked:bg-ink/[0.05]",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
);
export const tileSegmentedFrame = cx(segmentedFrame, "h-9 shrink-0 self-center");
export const tileSegmentedOption = cx(tileSegmentedTone, "rounded-md px-2.5");
export const phoneSegmentedFrame = cx(segmentedTrack, "h-9 shrink-0 self-center rounded-full");
export const phoneSegmentedOption = cx(tileSegmentedTone, "rounded-full px-3");
/** `segmentedCell` at its usual height and padding. */
export const segmentedOption = cx(segmentedCell, "min-h-8 px-3");

/**
 * A tab's label (a project's Oppdateringer / Kommentarer, Innstillinger's
 * sections): words in sentence case, medium, muted until current. Capitals
 * aren't for controls.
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
 * A desktop dropdown (`Menu.Popup` in menu.tsx, through `DropdownPopup`):
 * actions or settings. Menus with long rows or switches widen it with
 * `min-w-60` (`wide` on `DropdownPopup`). No motion: it's there as the mouse
 * goes down. This is it but for its width and padding.
 */
export const menuPopupFrame =
  "rounded-xl border border-border bg-surface text-ui shadow-popover outline-none";

/**
 * A row in a `menuPopupFrame`: the same wash for hover and the keyboard. Beside a
 * `menuSeparator` it reaches over half the separator's space (6px margins
 * and its 1px line), so a press there lands on a row.
 */
const menuItemBase = cx(
  "relative flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 outline-none select-none",
  "after:absolute after:inset-0 [&:has(+[role=separator])]:after:-bottom-1.75 [[role=separator]+&]:after:-top-1.5",
  "pointer-fine:data-highlighted:bg-surface-muted focus-visible:bg-surface-muted pointer-coarse:min-h-11",
  "[&>svg:first-child]:shrink-0",
);
export const menuItem = cx(menuItemBase, "text-ink [&>svg:first-child]:text-muted");

/** A row that destroys something: the row and its icon in danger. */
export const menuItemDanger = cx(menuItemBase, "text-danger [&>svg:first-child]:text-danger");

/**
 * A row a guest can't use yet: muted, its icons fainter, the not-allowed
 * cursor over it. Choosing it still asks them to log in.
 */
export const menuItemLocked = cx(
  menuItemBase,
  "cursor-not-allowed text-muted [&>svg]:text-muted/60",
);

/** Any control a guest can't use yet (`data-locked`): the not-allowed cursor. */
export const lockedCursor = "data-locked:cursor-not-allowed";

/**
 * A hairline between groups in a `menuPopupFrame`, out to its edges. A border
 * rather than a 1px fill, since browsers snap a border to whole device
 * pixels: a fill on a fractional scale (125%) smears over two.
 */
export const menuSeparator = "-mx-1.5 my-1.5 h-0 border-t border-border";

/**
 * The keys that do what a control does, set quietly at its end (the search's
 * "Ctrl K"): for a fine pointer alone, where there's a keyboard.
 */
export const keyHint =
  "pointer-events-none shrink-0 font-sans text-xs leading-none whitespace-nowrap text-muted pointer-coarse:hidden";

/** A count on an accent pill, such as unseen suggestions. */
export const countBadge =
  "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-accent px-1.25 text-2xs leading-none font-semibold text-on-accent tabular-nums";

export const primaryTone =
  "border border-accent bg-accent text-on-accent shadow-xs hover:border-accent-strong hover:bg-accent-strong";
export const primaryButton = button(primaryTone, controlSize);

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
export const composer = cx(composerFrame, "items-end gap-1.5 rounded-[20px]", composerMotion);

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
  "size-8 min-h-0 shrink-0 rounded-full p-0",
  "disabled:border-transparent disabled:bg-ink/[0.08] disabled:text-muted disabled:opacity-100",
);

export const dangerTone =
  "border border-danger bg-danger text-on-danger shadow-xs hover:border-danger-strong hover:bg-danger-strong";
export const dangerButton = button(dangerTone, controlSize);

/** A destructive action that asks before it acts: outlined, not filled. */
export const dangerOutlineTone =
  "border border-danger/35 bg-transparent text-danger hover:border-danger/60 hover:bg-danger-soft hover:text-danger-strong";

/** A link-like button: its words in accent (`textTone`), its size `textSize`. */
export const textHover = "border border-transparent hover:text-accent-strong hover:underline hover:underline-offset-4";
export const textTone = cx(textHover, "text-accent");
export const textSize = "min-h-11 rounded-lg px-2 text-sm";
export const textButton = button(textTone, textSize);
/**
 * A `textButton` muted and small: a way on at a list's end ("Foreslå
 * prosjekt", "Last ned data"), or under a search that found nothing.
 */
export const quietAction = cx(
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-transparent px-2 text-xs font-medium text-muted",
  "hover:text-ink hover:underline hover:underline-offset-4",
  "disabled:pointer-events-none disabled:opacity-45",
);

/**
 * A dashed chip that puts on what's lacking, a plus before its name: a step
 * on the timeline ("+ Ferdig"), a figure on a project's page ("+ Budsjett"),
 * a lane or a level in a street's section; washed while what it unfolds is open.
 */
export const addChip = cx(
  "inline-flex min-h-7 items-center gap-1 rounded-full border border-dashed border-border-strong px-2.5 text-2xs font-medium text-muted",
  "hover:border-ink-soft hover:text-ink aria-expanded:border-ink-soft aria-expanded:bg-ink/[0.05] aria-expanded:text-ink",
  "aria-pressed:border-ink-soft aria-pressed:bg-ink/[0.05] aria-pressed:text-ink",
  "disabled:pointer-events-none disabled:opacity-45",
  // 36px drawn to touch, reaching 44px above and below.
  "relative pointer-coarse:min-h-9",
  "pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1",
);

/** Inline link text: a faint underline that darkens on hover. */
export const textLink =
  "underline decoration-ink/35 underline-offset-3 transition-[text-decoration-color] duration-150 hover:decoration-current motion-reduce:transition-none";

/**
 * A reach for a finger over something small on one line (a name, a link):
 * 44px tall, centred on it, or as tall as `--reach` where neighbours lie
 * closer. How far it goes to the sides is the user's: `after:inset-x-0`, or
 * half the gap to what's beside it.
 */
export const touchReach =
  "relative pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:h-(--reach,44px) pointer-coarse:after:-translate-y-1/2";

/** A `textLink` standing alone, not in running text. */
export const loneTextLink = cx(textLink, touchReach, "pointer-coarse:after:-inset-x-2");

export const accountView =
  "motion-safe:animate-preview-in";

/**
 * The map's controls: a 52px-wide tile as the sidebar's foot (`mapTile`)
 * holding square buttons, a hairline (`mapControlDivider`) between groups.
 * As the foot's, each button's 36px wash stands 8px in from the tile's
 * edge, 6px from the next.
 */
export const mapControls =
  "flex w-13 shrink-0 flex-col items-center gap-1.5 rounded-[14px] border border-border bg-surface p-[7px] shadow-control";

/** `mapControls` laid along the sheet's top, on a phone too short for its column. */
export const mapControlsRow = "short-phone:h-13 short-phone:w-auto short-phone:flex-row";

/**
 * A square button in `mapControls`. Its reach takes in half the gap to the
 * next and, at the ends, the box's padding and border, so the box has no
 * dead edge.
 */
export const mapControlButton = [
  "relative grid size-9 shrink-0 place-items-center rounded-lg text-ink",
  "after:absolute after:-inset-x-[7px] after:-inset-y-[3px] first:after:-top-[7px] last:after:-bottom-[7px]",
  "hover:bg-surface-muted aria-pressed:bg-surface-muted",
  "disabled:pointer-events-none disabled:opacity-45",
].join(" ");

/** The hairline between groups in `mapControls`, the box's gap either side. */
export const mapControlDivider =
  "w-6 shrink-0 border-border short-phone:h-6 short-phone:w-0 short-phone:border-t-0 short-phone:border-l";

/**
 * A square button holding an icon: `iconFrame` and a size (`iconSize`),
 * and the wash and ink under the pointer (`iconHover`), which a button of
 * another kind (a danger) replaces.
 */
/**
 * A muted control in a header: fades to ink, as the title, once content
 * passes under the header's blur, whose wash would wash muted out (see
 * `over-blur` in globals.css). Hovered or open, it's ink at once.
 */
export const overBlurInk = cx(
  "over-blur:not-aria-pressed:text-[color-mix(in_oklab,var(--color-ink)_calc(var(--over-blur)*100%),var(--color-muted))]",
  "hover:[--over-blur:1] data-popup-open:[--over-blur:1]",
);

export const iconFrame = cx(
  "inline-flex shrink-0 items-center justify-center border border-transparent text-muted",
  "aria-pressed:text-accent",
  overBlurInk,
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
/** Its border while what's in it can't be. */
export const fieldWrong = "border-danger focus:border-danger focus:ring-danger/12";
export const fieldSize = "min-h-11 rounded-xl px-3 text-base";
export const fieldControl = cx(fieldFrame, fieldTone, fieldSize);

export const avatarTone = {
  sage: "bg-avatar-sage text-avatar-sage-ink",
  clay: "bg-avatar-clay text-avatar-clay-ink",
  blue: "bg-avatar-blue text-avatar-blue-ink",
} as const;

/**
 * A status's mark: a dot in its colour (`statusTone[status].mark`), 8px, or
 * another size by `statusMarkSized`. A phase's bar on a timeline takes
 * `bar` (`barFill` without its edge).
 */
const statusMarkShape = "inline-block shrink-0 rounded-full";
const statusMark = cx(statusMarkShape, "size-2");

export const statusTone = {
  proposed: {
    mark: cx(statusMark, "bg-status-proposed"),
    markFill: "bg-status-proposed",
    bar: "rounded-full bg-status-proposed/45",
    barFill: "bg-status-proposed/45",
    dot: "bg-status-proposed",
    fill: "fill-status-proposed",
    ring: "ring-status-proposed/25",
    badge: "border-status-proposed/30 text-status-proposed-ink",
  },
  planned: {
    mark: cx(statusMark, "bg-status-planned"),
    markFill: "bg-status-planned",
    bar: "rounded-full bg-status-planned",
    barFill: "bg-status-planned",
    dot: "bg-status-planned",
    fill: "fill-status-planned",
    ring: "ring-status-planned/20",
    badge: "border-status-planned/25 text-status-planned-ink",
  },
  construction: {
    mark: cx(statusMark, "bg-status-construction"),
    markFill: "bg-status-construction",
    bar: "rounded-full bg-status-construction",
    barFill: "bg-status-construction",
    dot: "bg-status-construction",
    fill: "fill-status-construction",
    ring: "ring-status-construction/20",
    badge: "border-status-construction/30 text-status-construction-ink",
  },
  completed: {
    mark: cx(statusMark, "bg-status-completed"),
    markFill: "bg-status-completed",
    bar: "rounded-full bg-status-completed",
    barFill: "bg-status-completed",
    dot: "bg-status-completed",
    fill: "fill-status-completed",
    ring: "ring-status-completed/20",
    badge: "border-status-completed/25 text-status-completed-ink",
  },
} as const;

/** A status's dot at another size than 8px, such as `size-2.5`. */
export const statusMarkSized = (status: keyof typeof statusTone, size: string) =>
  cx(statusMarkShape, size, statusTone[status].markFill);

/**
 * A panel's title (a project, Lagret, Forslag): the largest type in the
 * sidebar, set beside the panel's controls.
 */
export const panelTitle = "text-display max-md:text-[1.5rem]";

/**
 * A small chip that switches something on the map on or off, a `CheckBox`
 * at its start (OSM mode's kinds and statuses):
 * 28px tall (36px on touch), muted, in ink under the pointer and while
 * checked. Takes `role="checkbox"` and `aria-checked`.
 */
export const checkChip = cx(
  "group/chip inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-transparent pr-2.5 pl-1.5 text-xs font-medium text-muted",
  "transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none",
  "hover:bg-ink/[0.05] hover:text-ink aria-checked:text-ink pointer-coarse:active:bg-ink/[0.05]",
  "pointer-coarse:h-9",
);

/**
 * Desktop: what stands over the map apart from the sheets (the sidebar's
 * bar, the corner card collapsed, a project's header): a card bordered and
 * shadowed as the map's controls are.
 */
export const mapTile = "rounded-[14px] border border-border bg-surface shadow-control";
/**
 * A control in a tile or the sidebar's header and foot: its hit area fills
 * its cell, its wash under the pointer (`cellWash`) 36px and `rounded-lg`,
 * as main's toolbar buttons. Muted, inking under the pointer, while open
 * or set. `tileCellShape` is it but for its colour.
 */
export const tileCellShape = "group/cell relative flex shrink-0 items-center justify-center";
export const tileCell = cx(
  tileCellShape,
  "text-muted hover:text-ink data-popup-open:text-ink data-active:text-ink aria-pressed:text-ink",
);
const cellWashTone =
  "inline-flex items-center justify-center group-hover/cell:bg-ink/[0.05] pointer-coarse:group-active/cell:bg-ink/[0.05]";
export const cellWash = cx(cellWashTone, "size-9 rounded-lg");
/** `cellWash` washed too while its popover is open (`aria-expanded`), as `washChoice` is beside it (the list's filters). */
export const cellWashHeld = cx(cellWash, "group-aria-expanded/cell:bg-ink/[0.05]");
/** `cellWash` around a mark and its label, 36px tall and as wide as they are (the transit bar's switches). */
export const cellWashLabel = cx(cellWashTone, "h-9 gap-2 rounded-lg px-2.5 text-ui");
/**
 * A mode's bar over a phone's map (transit's, Tidsreise's): 44px tall, its ends round. What stands at an
 * end is 4px in all round, and round as the end is: `phoneSegmentedFrame`,
 * `phoneCellWash`; `phoneCellWashLabel`, a little tighter than
 * `cellWashLabel` for a row of them to fit.
 */
export const phoneBar = "rounded-[22px] border border-border bg-surface shadow-control";
export const phoneCellWash = cx(cellWashTone, "size-9 rounded-full");
export const phoneCellWashLabel = cx(cellWashTone, "h-9 gap-1.5 rounded-full px-2.5 text-ui");
/** A `tileCell`'s keyboard ring drawn on its wash, inside it and as round, not about the whole cell. */
export const cellRing =
  "focus-visible:outline-none [&:focus-visible>span]:outline-2 [&:focus-visible>span]:-outline-offset-2 [&:focus-visible>span]:outline-focus";
/**
 * One of a tile's key: what it's drawn as and its name, 32px tall, which a
 * press leaves out or brings back (`aria-checked`; the transit bar's
 * modes). Left out, it's struck through and its sample fades. In a phone's
 * bar, round as its cells are (`phoneKeyChip`).
 */
const keyChipTone = cx(
  "relative inline-flex h-8 shrink-0 items-center gap-2 px-2 text-ui whitespace-nowrap text-ink",
  "hover:bg-ink/[0.05] pointer-coarse:active:bg-ink/[0.05]",
  "[&:not([aria-checked=true])]:text-muted [&:not([aria-checked=true])]:line-through [&:not([aria-checked=true])>svg]:opacity-35 [&:not([aria-checked=true])>span]:opacity-35",
  "disabled:pointer-events-none disabled:opacity-60",
  // A finger's reach takes in the row's height.
  "after:absolute after:inset-x-0",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
);
export const tileKeyChip = cx(keyChipTone, "rounded-lg after:-inset-y-1");
export const phoneKeyChip = cx(keyChipTone, "rounded-full after:-inset-y-1.5");
/**
 * A tile's control filling its inner height, its wash drawn under what it
 * holds; focused from the keyboard, the ring goes round the wash, inside
 * the tile, rather than round the cell and out past the tile's edge.
 */
const tileButtonFrame = cx(
  tileCell,
  "h-full before:absolute before:content-['']",
  "hover:before:bg-ink/[0.05] data-popup-open:before:bg-ink/[0.05] aria-expanded:before:bg-ink/[0.05]",
  "pointer-coarse:active:before:bg-ink/[0.05] disabled:pointer-events-none disabled:opacity-45",
  "focus-visible:outline-none focus-visible:before:outline-2 focus-visible:before:outline-focus",
  "[&>svg]:relative",
);
/**
 * A tile's square control whose icon is its only child (a menu's trigger):
 * the cell the tile's inner height, its wash drawn under the icon, 4px in.
 */
export const tileButtonBase = cx(tileButtonFrame, "before:inset-1 before:rounded-lg");
/** `tileButtonBase` at a tile's usual width; a wider tile sets its own. */
export const tileButton = cx(tileButtonBase, "w-[42px]");
/**
 * Phones: the dock over the list's foot (explorer.tsx): the search, then
 * settings and the account, each 44px tall. Its buttons' washes are 36px
 * circles, 2px out from a 32px avatar; its field, and the same field atop the
 * search's sheet it opens, a 40px pill filled rather than outlined, so it
 * reads over what the dock blurs.
 */
export const dockButton = cx(tileButtonFrame, "w-11 before:inset-1 before:rounded-full");
export const dockFieldFrame = "relative isolate flex h-11 min-w-0 flex-1 items-center gap-2.5 pl-3.5 text-left text-ink";
export const dockFieldFill = "pointer-events-none absolute inset-y-0.5 -z-10 rounded-full bg-surface-muted";
/** What a field in it is pressed with: its fill a step deeper, as controls filled so are; focused, its ring round the fill. */
export const dockFieldPress = cx(
  "group/field outline-none",
  "[&>[data-dock-fill]]:after:absolute [&>[data-dock-fill]]:after:inset-0 [&>[data-dock-fill]]:after:rounded-full",
  "hover:[&>[data-dock-fill]]:after:bg-ink/[0.05] pointer-coarse:active:[&>[data-dock-fill]]:after:bg-ink/[0.05]",
  "focus-visible:[&>[data-dock-fill]]:outline-2 focus-visible:[&>[data-dock-fill]]:outline-focus",
);
/** The search's field in its sheet: no caret but while the sheet rests. */
export const sheetCaret =
  "group-not-data-settled/drawer-popup:caret-transparent group-data-swiping/drawer-popup:caret-transparent";
/** "Avbryt" beside the search's field: words alone, washed as the dock's buttons are. */
export const dockWord = cx(
  "relative inline-flex h-11 shrink-0 items-center px-3 text-sm font-medium text-ink",
  "before:absolute before:inset-x-0 before:inset-y-1 before:rounded-full before:content-['']",
  "hover:before:bg-ink/[0.05] pointer-coarse:active:before:bg-ink/[0.05]",
  "focus-visible:outline-none focus-visible:before:outline-2 focus-visible:before:outline-focus",
);
/**
 * On a drawing's map, by the point picked on touch (map-editor.ts): a tile
 * of one cell that removes it, in danger, its wash `danger-soft` under the
 * pointer and while pressed. A `tileButton` but for its tone.
 */
export const mapPointRemove = cx(
  mapTile,
  // Placed by the map, as its markers are: no position of its own.
  "z-3 flex items-center justify-center",
  "size-11 text-danger before:absolute before:inset-1 before:rounded-lg before:content-['']",
  "hover:before:bg-danger-soft pointer-coarse:active:before:bg-danger-soft",
  "focus-visible:outline-none focus-visible:before:outline-2 focus-visible:before:outline-focus",
  "[&>svg]:relative",
);

/**
 * A `ChoiceSelect` washed as the bar's controls are (the list's sort):
 * `cellWash`'s 36px `rounded-lg` wash under the pointer and while open,
 * muted, in ink when hovered, open or set (`triggerDot` marks it
 * `data-active`), as Filtre. Its menu from its end (pass
 * `menuAlign="end"`). Its icon, value and chevron are in the bar's type.
 */
export const washChoice = cx(
  bareChoice,
  "flex shrink-0 items-center justify-center",
  "[&_[data-slot=choice-trigger]]:h-9 [&_[data-slot=choice-trigger]]:min-h-0 [&_[data-slot=choice-trigger]]:rounded-lg",
  "[&_[data-slot=choice-trigger]]:text-muted [&_[data-slot=choice-trigger][data-active]]:text-ink",
  "[&_[data-slot=choice-trigger][aria-expanded=true]]:bg-ink/[0.05]! [&_[data-slot=choice-trigger][aria-expanded=true]]:text-ink",
  "pointer-coarse:[&_[data-slot=choice-trigger]]:active:bg-ink/[0.05]!",
  "[&_[data-slot=choice-trigger]]:px-2.5 [&_[data-slot=choice-trigger]]:text-ui [&_[data-slot=choice-trigger]]:font-normal",
  "[&_[data-slot=choice-trigger]>span]:whitespace-nowrap",
);

/**
 * Phones: a `ChoiceSelect` as its icon alone in a 44px cell, its 36px
 * `rounded-lg` wash drawn 4px in as `cellWash` is, so it matches the
 * filter button beside it (the list's sort at the end of the chips).
 * Muted, in ink while set (`triggerDot`); washed while pressed. Its menu
 * is a sheet, so no open state.
 */
export const iconChoiceCell = cx(
  bareChoice,
  "flex shrink-0 items-center justify-center",
  "[&_[data-slot=choice-trigger]]:relative [&_[data-slot=choice-trigger]]:size-11 [&_[data-slot=choice-trigger]]:min-h-0 [&_[data-slot=choice-trigger]]:justify-center [&_[data-slot=choice-trigger]]:px-0",
  "[&_[data-slot=choice-trigger]]:text-muted [&_[data-slot=choice-trigger][data-active]]:text-ink",
  "[&_[data-slot=choice-trigger]]:before:absolute [&_[data-slot=choice-trigger]]:before:inset-1 [&_[data-slot=choice-trigger]]:before:rounded-lg [&_[data-slot=choice-trigger]]:before:content-['']",
  "pointer-coarse:[&_[data-slot=choice-trigger]:active]:before:bg-ink/[0.05]",
  "[&_[data-slot=choice-trigger]>:first-child]:relative",
  "[&_[data-slot=choice-trigger]>span]:hidden [&_[data-slot=choice-trigger]>svg:last-child]:hidden",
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
 * Room above a line-clamped title's first line, inside the clip and given
 * back outside it: tight leading puts the ring of a capital Å above the
 * line's box, where the clamp would cut it.
 */
export const clampRoom = "-mt-1 pt-1";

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
 * A scroller under a header floating over it (`useFloatingHeader`): it
 * starts below the header and scrolls on under it, and what it scrolls to
 * stops below it. On phones it starts `--sheet-lip` (globals.css) below
 * the sheet's top, not at it. `underHeaderGap` adds 4px of the scroller's own.
 */
// The scrollbar starts below the header, clear of it: where scrollbars are
// drawn (see globals.css), its track does; where the browser draws its own
// (Firefox), the scroller itself does, what it scrolls going under the
// header's blur rather than the header.
const trackUnderHeader = cx(
  "[&::-webkit-scrollbar-track]:mt-(--header-height)",
  "native-scrollbar:mt-(--header-height) native-scrollbar:scroll-pt-0",
);
export const underHeader = cx(
  "pt-[calc(var(--header-height)-var(--sheet-lip,0px))] scroll-pt-[calc(var(--header-height)-var(--sheet-lip,0px))]",
  trackUnderHeader,
  "native-scrollbar:pt-0",
);
export const underHeaderGap = cx(
  "pt-[calc(var(--header-height,0px)+4px-var(--sheet-lip,0px))] scroll-pt-[calc(var(--header-height)-var(--sheet-lip,0px))]",
  trackUnderHeader,
  "native-scrollbar:pt-1",
);

/**
 * Whether an element's focus came from the keyboard: visible to the browser,
 * and not just after a press (`data-pointer`, see layout.tsx).
 */
export const keyboardFocused = (element: Element | null) =>
  !!element?.matches(":focus-visible:not(:root[data-pointer] *)");

/**
 * A page's plate of figures (a place's counts by status, a developer's
 * budget and drift): cells on the sheet's quiet fill, each a muted label
 * over its figure. `plateCell` is the cell, `plateLabel` its label line,
 * `plateFigure` the figure, in ink (`plateFigureNone` while it's nothing),
 * `plateDetail` words in its place, and `plateNote` a line under it. A cell that leads somewhere takes
 * `plateCellLink` on its link, its wash the whole cell.
 */
export const plateCell = "relative isolate min-w-0 rounded-xl bg-surface-muted/70";
export const plateLabel = "flex items-center gap-1.5 px-3 pt-2.5 text-xs whitespace-nowrap text-muted";
export const plateFigure = "block px-3 pb-2.5 text-xl leading-7 font-semibold tabular-nums text-ink";
export const plateFigureNone = "block px-3 pb-2.5 text-xl leading-7 font-semibold tabular-nums text-muted";
export const plateNote = "-mt-2 block px-3 pb-2.5 text-xs leading-4 font-normal text-muted";
/** `plateFigure`'s place taken by words: a line or two, quieter than a figure. */
export const plateDetail = "block px-3 pt-1 pb-2.5 text-sm leading-5 text-ink-soft";
export const plateCellLink =
  "after:absolute after:inset-0 after:-z-1 after:rounded-xl hover:after:bg-ink/[0.05] pointer-coarse:active:after:bg-ink/[0.05] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-focus";

/**
 * A row that's a link as a whole (an entry's projects, a list of entries,
 * a section's shares, Lesemodus's index): no mark of its own at rest; a
 * wash out past its text, under the pointer, pressed on touch, and around
 * it focused from the keyboard, dark mode's a step lighter. `rowWash`
 * reaches 12px past (8px on phones) and stops 4px short of the hairlines
 * between rows; `rowWashTight`, for rows with no hairlines, 8px past and
 * their full height. The element is `relative isolate`.
 */
const rowWashTone = cx(
  "relative isolate outline-none before:absolute before:-z-1",
  "hover:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65",
  "pointer-coarse:active:before:bg-ink/[0.05] dark:pointer-coarse:active:before:bg-surface-muted/65",
  "focus-visible:before:outline-2 focus-visible:before:outline-focus",
);
export const rowWash = cx(rowWashTone, "before:inset-y-1 before:-inset-x-3 before:rounded-xl max-md:before:-inset-x-2");
export const rowWashTight = cx(rowWashTone, "before:inset-y-0 before:-inset-x-2 before:rounded-lg");
/**
 * For what holds such rows and clips them (a row skipped out of sight, its
 * paint contained; a head they pass under): out past their text as far as
 * `rowWash` and its focus ring's 2px. Not `overflow-clip-margin`, which
 * Safari lacks.
 */
export const rowReach = "-mx-3.5 px-3.5 max-md:-mx-2.5 max-md:px-2.5";

/**
 * A value in a field of several (a project's plans): a quiet pill, its
 * name in ink, a small ✕ at its end that removes it (`tagRemove`).
 */
export const tag = "inline-flex h-7 max-w-full items-center gap-1 rounded-full bg-surface-muted pr-1 pl-2.5 text-ui text-ink";
export const tagRemove = cx(
  "relative grid size-5 shrink-0 place-items-center rounded-full text-muted after:absolute after:-inset-2",
  "hover:bg-ink/[0.07] hover:text-ink pointer-coarse:active:bg-ink/[0.07]",
  "focus-visible:outline-2 focus-visible:outline-focus",
);

/**
 * A table of figures on a page (Tall's drift by category): the name first,
 * figures right-aligned and tabular after it, hairlines between rows, the
 * head muted. `figureHead`/`figureCell` for the figures' columns,
 * `nameHead`/`nameCell` for the first.
 */
export const figureTable = "w-full border-collapse text-sm leading-5";
export const nameHead = "py-2 pr-3 text-left text-xs font-normal text-muted";
export const figureHead = "py-2 pl-3 text-right text-xs font-normal whitespace-nowrap text-muted";
export const nameCell = "border-t border-border py-2.5 pr-3 text-left align-top";
/** `figureCell` without its colour, for one that isn't the row's main figure. */
export const figureCellFrame = "border-t border-border py-2.5 pl-3 text-right align-top whitespace-nowrap tabular-nums";
export const figureCell = cx(figureCellFrame, "text-ink");
/**
 * The layout a section's drawing doesn't show, in a bar under it that
 * changes the two round: its name inks under the pointer, as a tab does,
 * and while pressed on touch; its hit area 44px tall.
 */
export const otherLayout = cx(
  "relative mt-2.5 block w-full cursor-pointer rounded-xs text-muted",
  "after:absolute after:inset-x-0 after:-inset-y-2",
  "hover:text-ink pointer-coarse:active:text-ink",
);

/**
 * A fact's source, as a footnote's mark after it: a small raised numeral,
 * muted, its hit area reaching past it, inking and underlined under the
 * pointer. It opens the source; its tooltip names the source's site.
 */
export const sourceMark = cx(
  "relative -top-[0.45em] ml-0.5 inline-block align-baseline text-[0.7em] leading-none font-medium text-muted tabular-nums",
  "after:absolute after:-inset-x-1.5 after:-inset-y-2",
  "hover:text-ink hover:underline hover:underline-offset-2",
  "focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-focus",
);

/**
 * A source named by its site (`banenor.no ↗`), for a review to open beside
 * the value it backs: `text-xs` medium, underlined under the pointer, its
 * reach 44px tall. `hostLinkFrame` takes the colour of what it's in (a
 * diff's added or removed chip); `hostLink` is accent.
 */
export const hostLinkFrame = cx(
  "relative inline-flex min-h-6 items-center gap-0.5 rounded-xs text-xs font-medium wrap-anywhere",
  "after:absolute after:inset-x-0 after:-inset-y-2.5",
  "hover:underline hover:underline-offset-3",
);
export const hostLink = cx(hostLinkFrame, "text-accent hover:text-accent-strong");

/**
 * A small tool beside a field (a timeline step's place, a lane's move and
 * copy): a 32px icon square washing under the pointer, 40px to touch;
 * `smallToolDanger` removes.
 */
const smallToolFrame = cx(
  "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted",
  "pointer-coarse:size-10 disabled:pointer-events-none disabled:opacity-45",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
);
export const smallTool = cx(smallToolFrame, "hover:bg-ink/[0.05] hover:text-ink aria-expanded:bg-ink/[0.05] aria-expanded:text-ink pointer-coarse:active:bg-ink/[0.05]");
/** Such a tool at a row's end: its icon on the content's edge, its wash past it. */
export const edgeTool = "-mr-2 pointer-coarse:-mr-3";
export const smallToolDanger = cx(smallToolFrame, "hover:bg-danger-soft hover:text-danger pointer-coarse:active:bg-danger-soft");

/**
 * A street's strip in the section's editor, a button over the drawing as
 * wide as the strip: washed under the pointer, a firmer wash while picked
 * (`aria-pressed`), its width's pill then in `ink`. A strip too narrow to
 * press reaches past itself by `--reach`.
 */
export const stripCell = cx(
  "absolute top-0 touch-pan-y rounded-md",
  "hover:bg-ink/[0.05] pointer-coarse:active:bg-ink/[0.05] aria-pressed:bg-ink/[0.08]",
  "after:absolute after:inset-y-0 after:inset-x-[calc(-1*var(--reach,0px))]",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
);
/**
 * A new strip in the row "Nytt felt" unfolds: its figure on its ground, a
 * 40px swatch (`stripSwatch`), over its name in `text-2xs`. Pressed it's put
 * in the street, dragged it's carried there. A sideways swipe scrolls the row.
 */
export const stripTile = cx(
  tileCellShape,
  "w-17 touch-pan-x cursor-grab flex-col gap-1 rounded-lg pt-1.5 pb-1 text-2xs font-medium text-muted select-none active:cursor-grabbing",
  "hover:bg-ink/[0.05] hover:text-ink pointer-coarse:active:bg-ink/[0.05] pointer-coarse:active:text-ink",
  "disabled:pointer-events-none disabled:opacity-45",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
);
export const stripSwatch = "flex size-10 items-center justify-center overflow-hidden rounded-lg bg-surface-subtle ring-1 ring-ink/10 ring-inset";
/** One that carries on: the kinds less used. */
export const stripSwatchMore = "flex size-10 items-center justify-center rounded-lg border border-dashed border-border-strong group-hover/cell:border-ink-soft";

/**
 * What a map drawing's tool draws (element-bar.tsx), by its picture as the map
 * draws it over its name: one chosen of a row (`aria-checked`), its swatch
 * ringed in `ink`. `stampTile`, wider, is one that lays many.
 */
const pictureTile = cx(
  "group/cell relative flex shrink-0 flex-col items-center self-start",
  "touch-pan-x gap-1 rounded-lg px-0.5 pt-1.5 pb-1 text-center text-2xs font-medium text-muted select-none",
  "hover:bg-ink/[0.05] hover:text-ink aria-checked:text-ink pointer-coarse:active:bg-ink/[0.05]",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
);
export const kindTile = cx(pictureTile, "w-17");
export const stampTile = cx(pictureTile, "w-21");
const pictureSwatch = "flex items-center justify-center overflow-hidden rounded-lg bg-surface-subtle ring-1 ring-ink/10 ring-inset group-aria-checked/cell:outline-2 group-aria-checked/cell:outline-offset-1 group-aria-checked/cell:outline-ink";
export const kindSwatch = cx(pictureSwatch, "size-10");
export const stampSwatch = cx(pictureSwatch, "h-13 w-19");

/**
 * The points of a map drawing's picked element (element-handles.ts), dragged:
 * an `ink` dot on `surface`, filled while picked itself (`aria-pressed`),
 * reaching 32. Between two, a fainter one that makes a new point there; and
 * outside what can be turned, a ring to turn it by.
 */
const pointShape = "absolute -translate-1/2 touch-none rounded-full after:absolute after:-inset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
export const elementPoint = cx(pointShape, "z-2 size-3 cursor-move border-2 border-ink bg-surface hover:bg-ink/20 aria-pressed:bg-ink");
export const elementBetween = cx(pointShape, "z-1 size-2 cursor-move border border-ink/60 bg-surface/80 hover:border-ink hover:bg-surface");
export const elementTurn = cx(pointShape, "z-2 size-4 cursor-grab border-2 border-ink bg-surface shadow-control hover:bg-ink/20 before:absolute before:inset-[3px] before:rounded-full before:bg-ink active:cursor-grabbing");

/**
 * A pin that holds a plan's picture to the map (trace-layer.ts), pulled: a
 * ring with a dot in the map's drawing colour, so the spot it's on is seen
 * through it; washed while picked (`aria-pressed`), reaching 44.
 */
export const tracePin = cx(
  // Placed by the map, as its markers are: no position of its own.
  "touch-none rounded-full after:absolute after:-inset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
  "z-2 size-5 cursor-move border-2 border-(--map-draw) bg-transparent shadow-[0_0_0_1.5px_var(--color-surface),inset_0_0_0_1.5px_var(--color-surface)]",
  "before:absolute before:inset-1.5 before:rounded-full before:bg-(--map-draw) hover:bg-(--map-draw)/20 aria-pressed:bg-(--map-draw)/35",
);

/** A measure told on a drawing while it's pulled, on `ink`. */
export const drawnMeasureHeld = "pointer-events-none select-none absolute z-2 rounded-md bg-ink px-1.5 text-xs leading-5 font-medium whitespace-nowrap text-surface tabular-nums";

/**
 * A level of a section on its drawing in the editor, or one of its tubes, a
 * button over it: washed under the pointer, ringed in `ink` while picked
 * (`aria-pressed`).
 */
export const levelSpot = cx(
  "absolute cursor-pointer rounded-md",
  "hover:bg-ink/[0.06] pointer-coarse:active:bg-ink/[0.06] aria-pressed:bg-ink/[0.05] aria-pressed:ring-2 aria-pressed:ring-ink",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
);
/** What a picked level is moved by, up, down and aside: a knob on its roof. */
export const levelKnob = "absolute z-1 flex size-7 -translate-1/2 cursor-move touch-none items-center justify-center rounded-full border border-ink bg-ink text-surface shadow-control after:absolute after:-inset-2";

/**
 * A section's letter over a road's profile (`LongProfile`), as the map marks
 * it: a 22px round chip, washed under the pointer, in ink while chosen
 * (`aria-checked`), reaching 40 to touch.
 */
export const profileLetter = cx(
  "absolute z-1 flex size-5.5 -translate-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-surface text-2xs font-semibold text-muted",
  "after:absolute after:-inset-1.5 pointer-coarse:after:-inset-y-2.5",
  "hover:bg-surface-muted hover:text-ink aria-checked:border-ink aria-checked:bg-ink aria-checked:text-surface",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
);
/** Where one section gives over to the next along it, in the editor: a thin bar with a grip, dragged. */
export const profileEdge = cx(
  "absolute z-1 flex w-4 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center rounded-sm pointer-coarse:w-8",
  "before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-ink/35",
  "after:relative after:h-4 after:w-1.25 after:rounded-full after:bg-ink after:ring-2 after:ring-surface hover:after:h-5",
  "focus-visible:outline-2 focus-visible:outline-focus",
);

/**
 * A way to start, shown as what it gives: a small drawing over its name, in
 * a card beside others (`startGrid`). `startOwn` is the last, dashed: from
 * nothing.
 */
export const startGrid = "grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2";
const startFrame = cx(
  "group/start flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl border text-left text-ui leading-4.5 text-ink",
  "disabled:pointer-events-none disabled:opacity-45",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
);
export const startCard = cx(startFrame, "border-border bg-surface hover:border-border-strong hover:bg-surface-muted pointer-coarse:active:bg-surface-muted");
export const startOwn = cx(startFrame, "border-dashed border-border-strong text-ink-soft hover:border-solid hover:bg-surface-muted hover:text-ink pointer-coarse:active:bg-surface-muted");
/** One on its way, its picture pulsing: not faded as one that can't be used. */
export const startWaiting = "flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface text-left text-ui leading-4.5 text-muted";
/** The card's drawing, and its name under it. */
export const startPicture = "flex aspect-4/3 w-full items-center justify-center overflow-hidden border-b border-border bg-surface-subtle text-muted group-hover/start:text-ink";
export const startName = "line-clamp-2 px-2.5 py-2 wrap-anywhere";
/** What a picked strip's edge is dragged by, to make it wider or narrower: a short `ink` bar on it. */
export const stripHandle = cx(
  "absolute z-1 flex w-4 -translate-x-1/2 cursor-ew-resize touch-none items-end justify-center pointer-coarse:w-7",
  "before:h-6 before:w-1 before:rounded-full before:bg-ink before:ring-2 before:ring-surface",
);
