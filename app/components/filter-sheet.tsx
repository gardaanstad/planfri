"use client";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { ChevronDown } from "lucide-react";
import { cx } from "../lib/cn";
import { reducedMotion, trackKeyboard } from "../lib/media";
import { useBackgroundPush } from "../lib/background-push";
import {
  SheetGrip,
  sheetBackdrop,
  openedByKeyboard,
  sheetTitle,
  sheetTitleGap,
  slideSheetAway,
} from "./action-sheet";
import { useSwipeDismiss } from "./use-swipe-dismiss";
import { useDropdownShield } from "./dropdown-shield";
import { unselectable } from "../lib/ui";

// The category filter, a section's content, comes with the filters' code.
export { default as CategoryFilter } from "./category-filter";

export type FilterSection = {
  id: string;
  label: string;
  /** What it is set to, on the right of its row. */
  summary: ReactNode;
  /** Its options, shown once its row is chosen. */
  content: ReactNode;
};

// Options fold in the sheets' own easing.
const fold = { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

/**
 * Which section is open, all of them closed to begin with, and the motion
 * between them: the options opening grow from nothing to their height and
 * fade in, those closing shrink away and fade out, so the rows under them,
 * and the box around them, follow. `panel` holds the rows.
 */
function useFold({ lift = false }: { lift?: boolean } = {}) {
  const panel = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);
  // The options folding away, kept in view until they have.
  const [leaving, setLeaving] = useState<string | null>(null);

  function toggle(id: string) {
    const next = active === id ? null : id;
    const box = panel.current;
    if (!box || reducedMotion()) {
      setLeaving(null);
      setActive(next);
      return;
    }
    if (lift) return slide(box, next);
    const options = () => [
      ...box.querySelectorAll<HTMLElement>("[data-filter-options]"),
    ];
    // Where each is now, mid-move or not.
    const from = new Map(
      options().map((element) => [
        element.dataset.filterOptions,
        element.hidden
          ? { height: 0, opacity: 0 }
          : {
              height: element.offsetHeight,
              opacity: Number(getComputedStyle(element).opacity),
            },
      ]),
    );
    for (const animation of box.getAnimations({ subtree: true }))
      if (animation.id === "fold") animation.cancel();
    for (const element of options())
      (element.firstElementChild as HTMLElement | null)?.style.removeProperty(
        "overflow-y",
      );
    const going =
      active && active !== next
        ? active
        : leaving && leaving !== next
          ? leaving
          : null;
    flushSync(() => {
      setActive(next);
      setLeaving(going);
    });
    // Then each moves to where it goes.
    const moves = options().flatMap((element) => {
      if (element.hidden) return [];
      const start = from.get(element.dataset.filterOptions)!;
      const opening = element.dataset.filterOptions === next;
      const end = opening ? element.offsetHeight : 0;
      if (Math.abs(start.height - end) < 0.5) return [];
      // Clipped while it moves: no scrollbar for the moment it is short.
      const scroller = element.firstElementChild as HTMLElement | null;
      if (scroller) scroller.style.overflowY = "hidden";
      const move = element.animate(
        [
          { height: `${start.height}px`, opacity: start.opacity },
          { height: `${end}px`, opacity: opening ? 1 : 0 },
        ],
        // Closing, it stays folded until it is hidden, not back at its
        // height for the frame between.
        { ...fold, id: "fold", fill: opening ? "none" : "forwards" },
      );
      // Cut short, the next move has already let it be.
      move.finished.then(
        () => scroller?.style.removeProperty("overflow-y"),
        () => {},
      );
      return [move];
    });
    Promise.all(moves.map((move) => move.finished)).then(
      () => {
        flushSync(() => setLeaving(null));
        for (const move of moves) move.cancel();
      },
      // Cut short by the next move, which carries on from here.
      () => {},
    );
  }

  /**
   * The phone's sheet, which stands on the screen's bottom: the same fold
   * by transforms and opacity alone, which the compositor plays, where
   * animating heights laid out and painted the whole sheet each frame on
   * the main thread, beside the map. The rows are laid out where they end
   * at once; the sheet (`box`) is drawn where its top was and slides to
   * where it is, each section's group follows the change in its own place,
   * and the options are revealed by their box moving one way and their
   * content the other, so its clip uncovers them from the top.
   */
  function slide(box: HTMLElement, next: string | null) {
    const options = () => [
      ...box.querySelectorAll<HTMLElement>("[data-filter-options]"),
    ];
    const groups = () => [
      ...box.querySelectorAll<HTMLElement>("[data-filter-group]"),
    ];
    // Where each is seen now, mid-move or not.
    const boxTop = box.getBoundingClientRect().top;
    const tops = new Map(
      groups().map((group) => [
        group.dataset.filterGroup,
        group.getBoundingClientRect().top,
      ]),
    );
    const from = new Map(
      options().map((element) => {
        if (element.hidden) return [element.dataset.filterOptions, null];
        const style = getComputedStyle(element);
        return [
          element.dataset.filterOptions,
          {
            height:
              element.offsetHeight + new DOMMatrixReadOnly(style.transform).m42,
            opacity: Number(style.opacity),
          },
        ];
      }),
    );
    for (const animation of box.getAnimations({ subtree: true }))
      if (animation.id === "fold") animation.cancel();
    for (const element of options()) letBe(element);
    const clip = box.querySelector<HTMLElement>("[data-fold-clip]");
    const going =
      active && active !== next
        ? active
        : leaving && leaving !== next
          ? leaving
          : null;
    flushSync(() => {
      setActive(next);
      setLeaving(going);
    });
    // The options folding away are out of the rows' flow, over the place
    // they had under their row, so the rows are laid out where they end.
    const goingOptions = going
      ? box.querySelector<HTMLElement>(`[data-filter-options="${going}"]`)
      : null;
    const row = goingOptions?.previousElementSibling as HTMLElement | null;
    if (goingOptions && row)
      Object.assign(goingOptions.style, {
        position: "absolute",
        insetInline: "0",
        top: `${row.offsetTop + row.offsetHeight}px`,
        height: `${from.get(going!)?.height ?? 0}px`,
      });
    // Rows below a section folding away move down past the sheet's edge,
    // over the surface under it, until they're back in place.
    clip?.style.setProperty("overflow", "visible");
    const shift = boxTop - box.getBoundingClientRect().top;
    const moves: Animation[] = [];
    const move = (
      element: Element,
      start: number,
      end: number,
      opacity?: [number, number],
      fill: FillMode = "none",
    ) =>
      moves.push(
        element.animate(
          [
            {
              transform: `translateY(${start}px)`,
              ...(opacity && { opacity: opacity[0] }),
            },
            {
              transform: `translateY(${end}px)`,
              ...(opacity && { opacity: opacity[1] }),
            },
          ],
          { ...fold, id: "fold", fill },
        ),
      );
    // Measured where they end before any moves.
    const offsets = groups().flatMap((group) => {
      const top = tops.get(group.dataset.filterGroup);
      return top === undefined
        ? []
        : [[group, top - group.getBoundingClientRect().top - shift] as const];
    });
    const heights = options().map((element) => element.offsetHeight);
    if (Math.abs(shift) >= 0.5) move(box, shift, 0);
    for (const [group, offset] of offsets)
      if (Math.abs(offset) >= 0.5) move(group, offset, 0);
    for (const [index, element] of options().entries()) {
      if (element.hidden) continue;
      const id = element.dataset.filterOptions!;
      const opening = id === next;
      const height = heights[index];
      const start = Math.min(from.get(id)?.height ?? 0, height);
      const end = opening ? height : 0;
      if (Math.abs(start - end) < 0.5) continue;
      // Closing, it stays folded until it is hidden, not back for the
      // frame between.
      const fill = opening ? "none" : "forwards";
      const opacity: [number, number] = [
        from.get(id)?.opacity ?? 0,
        opening ? 1 : 0,
      ];
      move(element, start - height, end - height, opacity, fill);
      const content = element.firstElementChild;
      if (content) move(content, height - start, height - end, undefined, fill);
    }
    Promise.all(moves.map((animation) => animation.finished)).then(
      () => {
        flushSync(() => setLeaving(null));
        for (const animation of moves) animation.cancel();
        for (const element of options()) letBe(element);
        clip?.style.removeProperty("overflow");
      },
      // Cut short by the next move, which carries on from here.
      () => {},
    );
  }

  // All closed, without motion: as the menu opens.
  function reset() {
    setLeaving(null);
    setActive(null);
  }

  return { panel, active, leaving, toggle, reset };
}

/** Options that folded away back in the rows' flow. */
function letBe(element: HTMLElement) {
  for (const property of ["position", "inset-inline", "top", "height"])
    element.style.removeProperty(property);
}

/** The sections' rows, each opening onto its options under it. */
function FilterRows({
  sections,
  active,
  leaving,
  onToggle,
  scroller,
  compact = false,
}: {
  sections: FilterSection[];
  active: string | null;
  leaving: string | null;
  onToggle: (id: string) => void;
  /** Set to the open section's scrolling options. */
  scroller?: RefObject<HTMLDivElement | null>;
  /** Desktop: rows for a pointer, in the interface's text size. */
  compact?: boolean;
}) {
  return sections.map((section, index) => {
    const open = active === section.id;
    const going = leaving === section.id;
    return (
      <div
        key={section.id}
        className={cx(
          "relative flex min-h-0 flex-col",
          open || going ? "shrink" : "shrink-0",
          // Room above each row after the first, clear of the options
          // before it, so a row's tint doesn't touch them.
          index > 0 && "pt-[5px]",
        )}
        data-filter-group={section.id}
        data-open={open || undefined}
      >
        <div className={cx("shrink-0", compact ? "px-1.5" : "px-2")}>
          {/* Hover and press tint at once, as the options do. */}
          <button
            type="button"
            data-filter-section={section.id}
            aria-expanded={open}
            data-press=""
            className={cx(
              "flex w-full items-center rounded-lg text-left -outline-offset-2",
              // Reaching up across its room, to the options or row above, and down to the options under it.
              "relative before:absolute before:inset-x-0 before:-bottom-0.5",
              index > 0 ? "before:-top-[5px]" : "before:top-0",
              "pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65",
              compact
                ? // In line with the options' labels, inside their border.
                  "min-h-9 gap-2 px-2.75 hover:bg-surface-muted focus-visible:bg-surface-muted"
                : "min-h-13 gap-3 px-3",
            )}
            onClick={() => onToggle(section.id)}
          >
            <span
              className={
                compact ? "text-ui font-medium" : "text-body font-medium"
              }
            >
              {section.label}
            </span>
            <span className="ml-auto min-w-0 truncate text-ui text-muted">
              {section.summary}
            </span>
            <ChevronDown
              size={compact ? 14 : 18}
              aria-hidden="true"
              className={cx(
                "shrink-0 text-muted transition-transform duration-300 ease-out-soft motion-reduce:transition-none",
                open && "rotate-180",
              )}
            />
          </button>
        </div>
        <div
          data-filter-options={section.id}
          hidden={!open && !going}
          inert={!open}
          className="flex min-h-0 flex-col overflow-hidden"
        >
          <div
            ref={(element) => {
              if (open && scroller) scroller.current = element;
            }}
            className={cx(
              `min-h-0 overflow-y-auto overscroll-contain`,
              compact ? "pt-0.5 pb-1.5" : "pt-1.5",
            )}
          >
            {section.content}
          </div>
        </div>
      </div>
    );
  });
}

export default function FilterSheet({
  label,
  title,
  sections,
  onReset,
  onClose,
}: {
  label: string;
  /** Shown at its top, under the handle. */
  title: string;
  sections: FilterSection[];
  /** Undoes the filters: given while any is set. */
  onReset?: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // It opens with its sections closed.
  const { panel: sheet, active, leaving, toggle } = useFold({ lift: true });
  // The open section's options, which scroll; a drag waits for their top.
  const scroller = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<Element | null>(null);
  const closing = useRef(false);
  const releasePush = useBackgroundPush(true);

  useLayoutEffect(() => {
    const dialog = ref.current;
    trigger.current = document.activeElement;
    dialog?.showModal();
    // It rides above the on-screen keyboard.
    const untrack = dialog ? trackKeyboard(dialog) : undefined;
    if (openedByKeyboard(trigger.current))
      dialog?.querySelector<HTMLElement>("[data-filter-section]")?.focus();
    else dialog?.focus();
    return () => {
      untrack?.();
      dialog?.close();
    };
  }, []);

  useSwipeDismiss({
    enabled: true,
    sheet,
    scroller,
    backdrop: ref,
    onDismiss: () => close(false),
  });

  function close(animate = true, after?: () => void) {
    const dialog = ref.current;
    const panel = sheet.current;
    if (closing.current) return;
    closing.current = true;
    releasePush();
    const done = () => {
      dialog?.close();
      const target = trigger.current;
      if (target instanceof HTMLElement && target.isConnected)
        target.focus({ preventScroll: true });
      onClose();
      after?.();
    };
    if (!dialog || !panel || !animate) return done();
    slideSheetAway(dialog, panel, done);
  }

  return (
    <dialog
      ref={ref}
      aria-label={label}
      data-filter-sheet=""
      // Its swipes are its own, not those of the drawer it opened from.
      data-base-ui-swipe-ignore=""
      tabIndex={-1}
      className={cx(
        "m-auto mb-(--keyboard,0px) w-full max-w-none overflow-visible border-0 bg-transparent p-0 text-ink outline-none",
        sheetBackdrop,
        unselectable,
      )}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      {/* Moves as one with what it holds; the surface under it fills the
          gap below as it springs in or is dragged. */}
      <div ref={sheet} className="relative isolate">
        {/* Into the sheet's bottom padding by a pixel, so no seam shows
            where the sheet's edge stops between pixels; under the rows,
            which pass over it as a section folds away (they're
            positioned, and come after it). */}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-[calc(100%-1px)] h-dvh bg-surface"
        />
        <div
          data-fold-clip=""
          className={cx(
            // Short of the top, over the keyboard too.
            "flex max-h-[min(85dvh,calc(100dvh-var(--keyboard,0px)-24px),640px)] flex-col overflow-hidden rounded-t-sheet border-t border-border bg-surface shadow-bar",
            // The home bar's inset, until the keyboard covers it.
            "pb-[calc(10px+max(0px,env(safe-area-inset-bottom)-var(--keyboard,0px)))] motion-safe:animate-sheet-in",
          )}
        >
          {/* The handle and title, as the choice sheets have them. */}
          <div
            data-swipe-handle
            className="flex shrink-0 touch-none flex-col items-center px-4 pt-2 pb-2.5"
          >
            <SheetGrip />
            <div
              className={cx(sheetTitleGap, "flex items-center self-stretch")}
            >
              <span
                aria-hidden="true"
                data-slot="filter-title"
                className={cx(sheetTitle, "px-1")}
              >
                {title}
              </span>
              {/* At the title's end, while there is something to undo. */}
              {onReset && (
                <button
                  type="button"
                  className="-my-2.5 -mr-2 ml-auto inline-flex min-h-11 shrink-0 items-center rounded-xl px-3 text-ui font-medium text-muted active:bg-ink/[0.05]"
                  aria-label="Nullstill filtre"
                  data-press=""
                  onClick={() => {
                    // It goes as it acts; focus stays in the sheet.
                    ref.current?.focus({ preventScroll: true });
                    onReset();
                  }}
                >
                  Nullstill
                </button>
              )}
            </div>
          </div>
          <FilterRows
            sections={sections}
            active={active}
            leaving={leaving}
            onToggle={toggle}
            scroller={scroller}
          />
        </div>
      </div>
    </dialog>
  );
}

// Between the popover and the window's edges.
const edge = 8;

/**
 * Desktop: the same sections in a popover under `anchor`, the button with
 * `popoverTarget={id}` that opens and closes it. A press outside it, or
 * Escape, closes it too.
 */
export function FilterPopover({
  id,
  label,
  sections,
  anchor,
  onReset,
  onOpenChange,
  onMounted,
}: {
  id: string;
  /** Its name, also shown in its first line. */
  label: string;
  sections: FilterSection[];
  anchor: RefObject<HTMLElement | null>;
  /** Undoes the filters: given while any is set. */
  onReset?: () => void;
  onOpenChange?: (open: boolean) => void;
  /** Once it answers its button's presses (see filter-part.tsx). */
  onMounted?: () => void;
}) {
  const { panel: ref, active, leaving, toggle, reset } = useFold();
  const mounted = useRef(onMounted);
  useLayoutEffect(() => {
    mounted.current = onMounted;
  });
  // Its rows render the first time it opens, then stay: the first HTML goes
  // without them.
  const [opened, setOpened] = useState(false);
  // Each time it opens, it opens with its sections closed.
  const opening = useRef(reset);
  useLayoutEffect(() => {
    opening.current = () => {
      setOpened(true);
      reset();
    };
  });
  const changed = useRef(onOpenChange);
  useLayoutEffect(() => {
    changed.current = onOpenChange;
  });
  const {
    shield,
    show: showShield,
    hide: hideShield,
  } = useDropdownShield(anchor, () => ref.current?.hidePopover());

  useEffect(() => {
    const popover = ref.current;
    if (!popover) return;
    // Under its button, their right edges lined up, inside the window.
    const place = () => {
      const button = anchor.current?.getBoundingClientRect();
      if (!button) return;
      // Read before it shows, so from its style, not its box.
      const width = parseFloat(getComputedStyle(popover).width);
      const left = Math.min(
        Math.max(button.right - width, edge),
        window.innerWidth - width - edge,
      );
      const top = button.bottom + 4;
      popover.style.translate = `${Math.round(left)}px ${Math.round(top)}px`;
      popover.style.maxHeight = `${Math.round(window.innerHeight - top - edge)}px`;
    };
    const onBeforeToggle = (event: Event) => {
      if ((event as ToggleEvent).newState !== "open") return;
      flushSync(() => opening.current());
      place();
    };
    // The button opens it by hand, the layer first so it lands under it (a
    // popover can't be shown while another is showing). `popoverTarget`
    // stays for its tie to the button: a press there isn't a press outside.
    // Listened for on the document: the button may be drawn anew (it sits
    // in the list's quick filters' row) while this stays.
    const onPress = (event: MouseEvent) => {
      const button = anchor.current;
      if (!button || !(event.target instanceof Node) || !button.contains(event.target))
        return;
      event.preventDefault();
      if (popover.matches(":popover-open")) return popover.hidePopover();
      showShield();
      popover.showPopover();
    };
    const onToggle = (event: Event) => {
      const open = (event as ToggleEvent).newState === "open";
      if (!open) hideShield();
      changed.current?.(open);
      if (open && openedByKeyboard(anchor.current))
        popover.querySelector<HTMLElement>("[data-filter-section]")?.focus();
    };
    popover.addEventListener("beforetoggle", onBeforeToggle);
    popover.addEventListener("toggle", onToggle);
    document.addEventListener("click", onPress);
    window.addEventListener("resize", place);
    mounted.current?.();
    return () => {
      document.removeEventListener("click", onPress);
      popover.removeEventListener("beforetoggle", onBeforeToggle);
      popover.removeEventListener("toggle", onToggle);
      window.removeEventListener("resize", place);
    };
  }, [anchor, ref, showShield, hideShield]);

  return (
    <>
      {shield}
      <div
        ref={ref}
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        data-filter-popover=""
        className={cx(
          // Shows at once, as the other menus do.
          "fixed inset-auto top-0 left-0 m-0 w-80 flex-col overflow-visible border-0 bg-transparent p-0 text-ink open:flex",
        )}
      >
        <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-surface py-1.5 shadow-popover">
          {/* It names itself, as the menus do, and offers the reset at the
              line's end while there is something to undo; the line stays,
              so nothing moves as it comes and goes. */}
          <div className="flex min-h-8 shrink-0 items-center px-1.5 pb-0.5">
            <span
              aria-hidden="true"
              data-slot="filter-title"
              className="px-2.75 text-body leading-5 font-semibold text-ink"
            >
              {label}
            </span>
            {onReset && (
              <button
                type="button"
                className="ml-auto inline-flex h-7 shrink-0 items-center rounded-lg px-2.75 text-ui font-medium text-muted -outline-offset-2 hover:bg-ink/[0.05] hover:text-ink"
                aria-label="Nullstill filtre"
                onClick={() => {
                  // It goes as it acts; focus stays in the popover.
                  ref.current
                    ?.querySelector<HTMLElement>("[data-filter-section]")
                    ?.focus({ preventScroll: true });
                  onReset();
                }}
              >
                Nullstill
              </button>
            )}
          </div>
          {opened && (
            <FilterRows
              sections={sections}
              active={active}
              leaving={leaving}
              onToggle={toggle}
              compact
            />
          )}
        </div>
      </div>
    </>
  );
}
