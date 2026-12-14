"use client";

/**
 * A select: its trigger, and its options in a menu anchored to it, a sheet
 * on phones, or a list in place (`inline`). The options are their own
 * module (choice-menu.tsx), loaded as one may be wanted: a pointer over
 * the trigger or focus on it (or ahead, as the explorer preloads its
 * panels), so the first load carries the triggers alone.
 */
import {
  memo,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";
import { cx } from "../lib/cn";
import { reducedMotion } from "../lib/media";
import { lazyPart } from "./lazy-part";

export const choiceMenuPart = lazyPart(() => import("./choice-menu"));
const ChoiceMenu = choiceMenuPart.component((menu) => menu.default);

export type Option = {
  value: string;
  label: string;
  count?: number;
  /** Classes for a leading mark, such as a status's (`statusTone.mark`). */
  mark?: string;
  icon?: ReactNode;
  /**
   * Narrower choices, shown under the option once it's chosen. Choosing the
   * option again clears them along with it.
   */
  children?: Option[];
  /** Kept under "Vis flere" until asked for, or while it's chosen. */
  more?: boolean;
  /** A line above it, setting it and those after apart from those before. */
  divider?: boolean;
  /**
   * Starts a section under this heading: it and the options after it, up
   * to the next that starts one.
   */
  section?: string;
  /** In a sheet two to a row (`sheetColumns`), a row of its own. */
  wide?: boolean;
  /** What choosing it does, as the row's tooltip and description. */
  hint?: string;
};

export const flatten = (options: Option[]): Option[] =>
  options.flatMap((option) => [option, ...(option.children ?? [])]);

type ChoiceSelectBase = {
  label: string;
  options: Option[];
  icon?: ReactNode;
  className?: string;
  /**
   * The trigger's look in place of its own (`choiceTriggerFrame`):
   * its frame, fill, size, type and ink, e.g. to match a form's fields.
   */
  triggerClassName?: string;
  triggerLabel?: string;
  /** A tooltip on the trigger, for pointers. */
  triggerTooltip?: string;
  /** A dot on the trigger's icon: a choice other than the usual one. */
  triggerDot?: boolean;
  /** Names the anchored menu above its options, as the phone sheet does. */
  menuTitle?: boolean;
  /**
   * Which of the trigger's edges the anchored menu lines up with: its
   * start, or its end, for a trigger at the end of a row.
   */
  menuAlign?: "start" | "end";
  /**
   * Grows and shrinks to a new label smoothly, so what sits beside it in a
   * row follows along rather than jumping.
   */
  smoothWidth?: boolean;
  /**
   * Just the options, in place and always shown, styled as on a phone's
   * sheet: for a sheet of filters holding several of them.
   */
  inline?: boolean;
  /**
   * Inline, with the anchored menu's rows, sized for a pointer: for a
   * desktop popover of filters.
   */
  compact?: boolean;
  /**
   * Options are places to go rather than a state to keep: none shows as
   * chosen, and the menu opens on its first.
   */
  goTo?: boolean;
  /**
   * With `goTo`: the option standing for where one is now (the place the
   * list shows), marked in ink and medium weight, as `aria-current` rather
   * than chosen.
   */
  current?: string;
  /**
   * On a phone's sheet, options two to a row, so a short set of names
   * shows whole at a glance rather than as a long column.
   */
  sheetColumns?: boolean;
};

export type ChoiceSelectProps =
  | (ChoiceSelectBase & {
      multiple?: false;
      value: string;
      onChange: (value: string) => void;
    })
  | (ChoiceSelectBase & {
      multiple: true;
      value: string[];
      onChange: (value: string[]) => void;
    });

const widthMotion = "choice-width";

const triggerClasses = cx(
  "group/trigger flex w-full items-center gap-2.5 whitespace-nowrap border text-left",
  "transition-[color,border-color,background-color,box-shadow] duration-150 motion-reduce:transition-none",
  // Phones open a sheet over it, so the trigger keeps still: no
  // hover, press or open states, and no turning chevron.
  "[-webkit-tap-highlight-color:transparent]",
);
/**
 * The trigger's look as a field: its frame, fill, size and type, but for
 * its ink (`text-ink`). A restyled trigger (`triggerClassName`) gives its
 * own.
 */
export const choiceTriggerFrame = cx(
  "min-h-11 rounded-xl border-border bg-surface px-3.25 text-ui",
  "md:hover:border-border-strong md:hover:bg-surface-muted",
  "md:aria-expanded:border-border-strong",
);

/**
 * Memoized: a list or map beside it re-renders often, and a menu is costly
 * to redraw. Pass it stable options, icons and handlers.
 */
export default memo(function ChoiceSelect(props: ChoiceSelectProps) {
  const {
    label,
    options,
    icon,
    className = "",
    triggerClassName,
    triggerLabel,
    triggerTooltip,
    triggerDot = false,
    smoothWidth = false,
    inline = false,
    goTo = false,
    current,
  } = props;
  const multiple = props.multiple === true;
  const selectedValues = new Set(
    props.multiple === true ? props.value : [props.value],
  );
  // What the menu marks as chosen: nothing, for places to go.
  const marked = goTo ? new Set<string>() : selectedValues;
  const chosenOptions = flatten(options).filter((option) =>
    selectedValues.has(option.value),
  );
  // Places to go: the one standing for where one is names it, when the
  // place isn't listed in its own spot.
  const currentOption = goTo
    ? options.find((option) => option.value === current)
    : undefined;
  const selectedOptions =
    chosenOptions.length || !currentOption ? chosenOptions : [currentOption];
  // A chosen option counts as its chosen children, or as one without any.
  const selectedCount = options
    .filter((option) => selectedValues.has(option.value))
    .reduce(
      (sum, option) =>
        sum +
        Math.max(
          1,
          option.children?.filter((child) => selectedValues.has(child.value))
            .length ?? 0,
        ),
      0,
    );
  const [open, setOpen] = useState(false);
  // The menu mounts once it may be wanted: a pointer coming over the
  // trigger, or focus reaching it. The first HTML goes without the menus
  // and their options, yet one is in place, closed, before it first opens.
  const [armed, setArmed] = useState(false);
  if (open && !armed) setArmed(true);
  const arm = () => {
    if (!armed) setArmed(true);
  };
  const extraChosen = options.some(
    (option) => option.more && marked.has(option.value),
  );
  // Opens expanded when something under it is chosen.
  const [expanded, setExpanded] = useState(inline && extraChosen);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // The menu's close, which slides a phone's sheet away.
  const closeMenu = useRef<((animate?: boolean) => void) | null>(null);
  // The width it last rested at, for `smoothWidth`.
  const restingWidth = useRef<number | null>(null);
  // Touch browsers don't focus tapped buttons, so a press inside (the trigger,
  // the scrim) blurs to nothing first; let its click decide instead.
  const pressing = useRef(false);
  const id = useId();
  const selectedSummary = selectedOptions
    .map((option) => option.label)
    .join(", ");
  const shownLabel =
    props.multiple === true
      ? triggerLabel || label
      : triggerLabel || selectedSummary || props.value;
  const menu = (
    <ChoiceMenu
      props={props}
      open={open}
      setOpen={setOpen}
      expanded={expanded}
      setExpanded={setExpanded}
      root={root}
      trigger={trigger}
      id={id}
      closeRef={closeMenu}
    />
  );

  // A sheet sliding away; its animations are let go once it has closed.
  // Kept current while it rests, whatever resizes it.
  useLayoutEffect(() => {
    const element = root.current;
    if (!smoothWidth || !element) return;
    const observer = new ResizeObserver(() => {
      if (!element.getAnimations().some((a) => a.id === widthMotion))
        restingWidth.current = element.getBoundingClientRect().width;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [smoothWidth]);
  // A new label: from where it was (or is, midway), to its new width.
  useLayoutEffect(() => {
    const element = root.current;
    if (!smoothWidth || !element) return;
    const running = element
      .getAnimations()
      .filter((animation) => animation.id === widthMotion);
    const from = running.length
      ? element.getBoundingClientRect().width
      : restingWidth.current;
    running.forEach((animation) => animation.cancel());
    delete element.dataset.growing;
    const to = element.getBoundingClientRect().width;
    restingWidth.current = to;
    if (from === null || Math.abs(from - to) < 1 || reducedMotion()) return;
    const motion = element.animate(
      [{ width: `${from}px` }, { width: `${to}px` }],
      { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    motion.id = widthMotion;
    // Set off by a slow handler (a pan ending moves the list and the map),
    // it would take its start from that frame's clock, read before the
    // handler ran, and be mostly over when first drawn. It waits for a
    // fresh frame instead.
    motion.pause();
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (motion.playState === "paused") motion.play();
      });
    });
    const stop = () => cancelAnimationFrame(frame);
    if (to <= from) return stop;
    // Growing, the new words are laid out whole and the pill uncovers them
    // as it opens, rather than ending them in "…" until it has room.
    element.dataset.growing = "";
    const done = () => {
      if (!element.getAnimations().some((a) => a.id === widthMotion))
        delete element.dataset.growing;
    };
    motion.finished.then(done, done);
    return stop;
  }, [smoothWidth, shownLabel]);
  if (inline) return menu;

  return (
    <div
      ref={root}
      data-slot="choice-select"
      // No `flex-shrink` of its own: callers say whether it gives way.
      className={cx("group/choice relative min-w-0", className)}
      onPointerEnter={arm}
      onFocus={arm}
      onPointerDown={() => {
        pressing.current = true;
        const release = () => (pressing.current = false);
        window.addEventListener("pointerup", release, { once: true });
        window.addEventListener("pointercancel", release, { once: true });
      }}
      onBlur={(event) => {
        if (pressing.current) return;
        const next = event.relatedTarget;
        if (!event.currentTarget.contains(next) && !inToasts(next))
          setOpen(false);
      }}
      onKeyDown={(event) => {
        // Escape in the sheet's own menu closes just that.
        const inMenu = (event.target as Element).closest?.(
          '[data-slot="choice-sheet-menu"]',
        );
        if (event.key === "Escape" && open && !inMenu) {
          event.preventDefault();
          event.stopPropagation();
          if (closeMenu.current) closeMenu.current();
          else setOpen(false);
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        data-slot="choice-trigger"
        className={cx(
          triggerClasses,
          triggerClassName ?? cx(choiceTriggerFrame, "text-ink"),
        )}
        aria-label={
          selectedSummary && selectedSummary !== label
            ? `${label}: ${selectedSummary}`
            : label
        }
        aria-haspopup="listbox"
        data-press=""
        data-tooltip={triggerTooltip}
        // Set (its dot showing): styled as `tileCell`'s set controls are.
        data-active={triggerDot || undefined}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (!open) setExpanded(extraChosen);
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (["ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            if (!open) setExpanded(extraChosen);
            setOpen(true);
          }
        }}
      >
        {triggerDot ? (
          // Not a span: the triggers' classes fold their label spans.
          <i className="relative flex shrink-0 not-italic">
            {icon}
            <span
              aria-hidden="true"
              data-slot="choice-dot"
              className="absolute -top-1 -right-1 size-2 rounded-full border-[1.5px] border-surface bg-accent box-content"
            />
          </i>
        ) : (
          icon
        )}
        <span
          className="min-w-0 overflow-hidden text-ellipsis group-data-growing/choice:text-clip"
        >
          {shownLabel}
        </span>
        {multiple && selectedCount > 0 && (
          <span className="text-2xs font-semibold tabular-nums">
            {selectedCount}
          </span>
        )}
        <ChevronDown
          size={14}
          className="ml-auto shrink-0 transition-transform duration-150 motion-reduce:transition-none max-md:transition-none md:group-aria-expanded/trigger:rotate-180"
        />
      </button>
      {armed && menu}
    </div>
  );
});

/** Whether `node` is in a toast, which a press leaves the menu open for. */
export const inToasts = (node: Element | null) =>
  !!node?.closest?.(".toast-viewport");
