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
import { cx } from "../lib/cn";
import { trackKeyboard } from "../lib/media";
import { useBackgroundPush } from "../lib/background-push";
import {
  sheetBackdrop,
  openedByKeyboard,
  sheetTitle,
  sheetTitleGap,
  slideSheetAway,
} from "./action-sheet";
import { SheetGrip } from "./sheet-grip";
import { useSwipeDismiss } from "./use-swipe-dismiss";
import { useDropdownShield } from "./dropdown-shield";
import { unselectable } from "../lib/ui";

// What the filters choose from comes with their code.
export { default as CategoryFilter } from "./category-filter";
export { default as StatusFilter } from "./status-filter";

/**
 * A part of the filters under its name, set small and muted as the "Sted"
 * menu's headings are. Its options are there as the filters open: a
 * status by its dot, then the main categories, each opening onto its own.
 */
export function FilterGroup({
  label,
  compact = false,
  children,
}: {
  label: string;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx("shrink-0", compact ? "pt-3 first:pt-0.5" : "pt-5 first:pt-1")} data-filter-group={label}>
      {/* Names the listbox under it, which says so itself. */}
      <div aria-hidden="true" className={cx("text-xs leading-4 text-muted", compact ? "px-4 pb-1.5" : "px-5 pb-2")}>
        {label}
      </div>
      {children}
    </div>
  );
}

export default function FilterSheet({
  label,
  title,
  onReset,
  onClose,
  children,
}: {
  label: string;
  /** Shown at its top, under the handle. */
  title: string;
  /** Undoes the filters: given while any is set. */
  onReset?: () => void;
  onClose: () => void;
  /** Its groups (`FilterGroup`). */
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  // The groups, which scroll past the sheet's height; a drag waits for their top.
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
      dialog?.querySelector<HTMLElement>('[role="option"]')?.focus();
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
      <div ref={sheet} className="relative isolate" data-fold-sheet="">
        {/* Into the sheet's bottom padding by a pixel, so no seam shows
            where the sheet's edge stops between pixels. */}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-[calc(100%-1px)] h-dvh bg-surface"
        />
        <div
          data-fold-cut=""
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
          <div ref={scroller} data-fold-cut="" className="min-h-0 overflow-y-auto overscroll-contain">
            {children}
          </div>
        </div>
      </div>
    </dialog>
  );
}

// Between the popover and the window's edges.
const edge = 8;

/**
 * Desktop: the same groups in a popover under `anchor`, the button with
 * `popoverTarget={id}` that opens and closes it. A press outside it, or
 * Escape, closes it too.
 */
export function FilterPopover({
  id,
  label,
  anchor,
  onReset,
  onOpenChange,
  onMounted,
  children,
}: {
  id: string;
  /** Its name, also shown in its first line. */
  label: string;
  anchor: RefObject<HTMLElement | null>;
  /** Undoes the filters: given while any is set. */
  onReset?: () => void;
  onOpenChange?: (open: boolean) => void;
  /** Once it answers its button's presses (see filter-part.tsx). */
  onMounted?: () => void;
  /** Its groups (`FilterGroup`). */
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mounted = useRef(onMounted);
  useLayoutEffect(() => {
    mounted.current = onMounted;
  });
  // Its groups render the first time it opens, then stay: the first HTML
  // goes without them.
  const [opened, setOpened] = useState(false);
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
      // The layer goes as it does: `toggle` comes a while after, and a press
      // meanwhile would be lost on it.
      if ((event as ToggleEvent).newState !== "open") return hideShield();
      flushSync(() => setOpened(true));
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
      changed.current?.(open);
      if (open && openedByKeyboard(anchor.current))
        popover.querySelector<HTMLElement>('[role="option"]')?.focus();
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
                    ?.querySelector<HTMLElement>('[role="option"]')
                    ?.focus({ preventScroll: true });
                  onReset();
                }}
              >
                Nullstill
              </button>
            )}
          </div>
          {opened && (
            <div className="min-h-0 overflow-y-auto overscroll-contain">{children}</div>
          )}
        </div>
      </div>
    </>
  );
}
