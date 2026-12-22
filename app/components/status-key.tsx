"use client";
import { memo, useLayoutEffect, useRef, type ReactNode } from "react";
import { categoryTree } from "../lib/categories";
import { statuses, statusOrder } from "../lib/data";
import CategoryIcon from "./category-icon";
import { cx } from "../lib/cn";
import { statusTone } from "../lib/ui";

/**
 * The statuses shown after a press on one. With all shown, a press shows
 * that one alone; with it alone, all again; otherwise it comes or goes.
 * Never none.
 */
export function pressStatus(shown: readonly string[], pressed: string) {
  const all = statusOrder.every((value) => shown.includes(value));
  if (all) return [pressed];
  if (shown.length === 1 && shown[0] === pressed) return [...statusOrder];
  return shown.includes(pressed)
    ? shown.filter((value) => value !== pressed)
    : statusOrder.filter((value) => value === pressed || shown.includes(value));
}

/** The statuses with a chip: what's being built. */
const chipStatuses = ["construction"] as const;
/** The main categories with a chip, after the statuses. */
const chipCategories = ["Samferdsel", "Byutvikling"] as const;
/** Short enough for the row to hold all of them (read out in full). */
const shortLabels: Record<string, string> = { construction: "Bygges" };

/** A main category's press: on with all of it, or off with its narrowing. */
function pressCategory(value: readonly string[], main: string) {
  const node = categoryTree.find((item) => item.name === main)!;
  const subs = new Set<string>(node.subcategories);
  return value.includes(main)
    ? value.filter((item) => item !== main && !subs.has(item))
    : [...value, main];
}

/**
 * A label set at the width it takes in medium, so a chip that's picked
 * (and set in medium) moves nothing beside it.
 */
function SteadyLabel({ children }: { children: string }) {
  return (
    <span className="inline-grid" aria-hidden="true">
      <span className="invisible col-start-1 row-start-1 font-medium">{children}</span>
      <span className="col-start-1 row-start-1">{children}</span>
    </span>
  );
}

/**
 * The quick filters at the top of the list: Alle, picked while nothing is
 * filtered (every status shown, no category, whether set here or under
 * Filtre), its press undoing both; Under bygging (its chip the key to
 * that status's dot too), then Samferdsel and
 * Byutvikling. A status's press follows `pressStatus`; a category's adds
 * or takes away that main category, as the filter's own row does. Each a
 * chip, its mark (a status's dot, a category's icon) and name, outlined in
 * `border-strong`; picked, set as a chosen chip is (an `ink` border,
 * `font-medium`, an `ink/[0.08]` wash), its width kept (`SteadyLabel`). A
 * status left out goes muted, its dot faded.
 *
 * Desktop: one row, the sort (`end`) at its end. Where the chips don't fit
 * (a narrow sidebar) they scroll sideways, the wheel's turn too, from the
 * sheet's left edge (the row 16px in, as the sidebar's header puts it) to
 * 16px short of the sort, fading out at whichever end has more
 * (`ChipScroller`). Phones (`compact`): the same row, the chips a step
 * taller (32px), the press the row's 44px, from the sheet's left edge to
 * the order and the filters at its end (or to its right edge, without).
 */
export default memo(function StatusKey({
  value,
  onChange,
  category,
  onCategory,
  className,
  compact = false,
  end,
}: {
  /** The statuses shown; none is all. */
  value: readonly string[];
  onChange: (next: string[]) => void;
  /** The categories chosen (`CategoryFilter`'s value). */
  category: readonly string[];
  onCategory: (next: string[]) => void;
  className?: string;
  compact?: boolean;
  /** What ends the row, right-aligned: the sort (and on phones the filters). */
  end?: ReactNode;
}) {
  const shown = value.length ? value : statusOrder;
  const all = statusOrder.every((status) => shown.includes(status));
  // A mark (dot or icon) leading it takes 2px of its side's padding.
  const chip = (state: "picked" | "on" | "off", marked = true) =>
    cx(
      "inline-flex items-center rounded-full border whitespace-nowrap",
      compact
        ? ["h-8 gap-[5px] pr-3", marked ? "pl-2.5" : "pl-3"]
        : ["h-7 gap-[5px] pr-2.5", marked ? "pl-2" : "pl-2.5"],
      state === "picked"
        ? "border-ink bg-ink/[0.08] font-medium text-ink"
        : state === "on"
          ? "border-border-strong text-ink pointer-fine:group-hover/chip:bg-surface-muted"
          : "border-border text-muted pointer-fine:group-hover/chip:bg-surface-muted pointer-fine:group-hover/chip:text-ink",
    );
  // On touch the press takes the row's height, 44px.
  const button = cx(
    "group/chip flex shrink-0 items-center [-webkit-tap-highlight-color:transparent]",
    compact ? "h-11" : "pointer-coarse:h-11",
  );
  const unfiltered = all && category.length === 0;
  const chips = (
    <>
      <button
        type="button"
        aria-pressed={unfiltered}
        aria-label="Alle"
        className={button}
        data-all=""
        data-press=""
        onClick={() => {
          if (unfiltered) return;
          onChange([...statusOrder]);
          onCategory([]);
        }}
      >
        <span className={chip(unfiltered ? "picked" : "on", false)}>
          <SteadyLabel>Alle</SteadyLabel>
        </span>
      </button>
      {chipStatuses.map((status) => {
        const on = shown.includes(status);
        const picked = on && !all;
        const label = statuses[status].label;
        return (
          <button
            key={status}
            type="button"
            aria-pressed={picked}
            aria-label={label}
            className={button}
            data-status={status}
            data-press=""
            onClick={() => onChange(pressStatus(shown, status))}
          >
            <span className={chip(picked ? "picked" : on ? "on" : "off")}>
              <i
                aria-hidden="true"
                className={cx(statusTone[status].mark, !on && "opacity-35")}
              />
              <SteadyLabel>{shortLabels[status] ?? label}</SteadyLabel>
            </span>
          </button>
        );
      })}
      {chipCategories.map((main) => {
        const picked = category.includes(main);
        return (
          <button
            key={main}
            type="button"
            aria-pressed={picked}
            aria-label={main}
            className={button}
            data-category={main}
            data-press=""
            onClick={() => onCategory(pressCategory(category, main))}
          >
            <span className={chip(picked ? "picked" : "on")}>
              <CategoryIcon
                category={main}
                size={12}
                className={cx("shrink-0", picked ? "text-ink" : "text-muted")}
              />
              <SteadyLabel>{main}</SteadyLabel>
            </span>
          </button>
        );
      })}
    </>
  );
  return (
    <ChipScroller
      className={className}
      // Desktop: from the sheet's left edge, the row 16px in (the sidebar
      // header's). Phones: out to both of the sheet's edges, past the
      // list's 18px gutter, the chips starting and ending on it.
      bleed={
        compact
          ? end
            ? "-ml-4.5 pl-4.5 pr-0.5"
            : "-mx-4.5 px-4.5"
          : "-ml-4 pl-4 pr-0.5"
      }
      end={end}
    >
      {chips}
    </ChipScroller>
  );
});

/** How far in the chips fade at an end with more past it, in px. */
const fadeReach = 28;

/**
 * The chips' row and what ends it (on desktop, the sort). The chips take what's left
 * beside it and scroll sideways past that, under a trackpad's swipe and
 * the wheel's turn, which glides there and, over the chips, never passes
 * on to the list, an end with more past it fading out over `fadeReach`.
 * With room for all, the end sits on its own at the right, no nearer them
 * than when they don't fit.
 */
export function ChipScroller({
  children,
  label,
  className,
  bleed,
  end,
}: {
  children: ReactNode;
  /** What another row of its kind is called (a street's new strips); the quick filters' without. */
  label?: string;
  className?: string;
  /** How far past the row the chips scroll, and their padding there. */
  bleed: string;
  end?: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    const scroller = scrollerRef.current;
    if (!row || !scroller) return;
    const update = () => {
      const more = scroller.scrollWidth - scroller.clientWidth;
      const overflowing = more > 0.5;
      if (row.hasAttribute("data-overflow") !== overflowing)
        row.toggleAttribute("data-overflow", overflowing);
      const left = Math.max(0, scroller.scrollLeft);
      const right = Math.max(0, more - left);
      // In full wherever there's more, however little is cut off, so no
      // chip ever looks cut; at an end it eases out (and back in leaving
      // it), not shrinking with the scroll.
      const fade = (past: number) => (overflowing && past > 0.5 ? fadeReach : 0);
      scroller.style.setProperty("--fade-start", `${fade(left)}px`);
      scroller.style.setProperty("--fade-end", `${fade(right)}px`);
    };
    // A wheel's turn scrolls the chips sideways, gliding a third of the way
    // left each frame, turns adding up; a sideways swipe the browser does
    // itself. While they overflow, a turn over them is theirs even at an
    // end, so the list doesn't move under the pointer.
    // It keeps its own position: the browser rounds `scrollLeft` to its
    // pixels, so read back, the last third of a pixel would never land.
    let target: number | null = null;
    let position = 0;
    let frame = 0;
    const stopGlide = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      target = null;
    };
    const glide = () => {
      if (target === null) return;
      position += (target - position) / 3;
      if (Math.abs(target - position) < 0.5) {
        scroller.scrollLeft = target;
        stopGlide();
        return;
      }
      scroller.scrollLeft = position;
      frame = requestAnimationFrame(glide);
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      const more = scroller.scrollWidth - scroller.clientWidth;
      if (more <= 1) return;
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) {
        stopGlide();
        return;
      }
      event.preventDefault();
      const step =
        event.deltaY *
        (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientWidth : 1);
      if (target === null) position = scroller.scrollLeft;
      target = Math.min(more, Math.max(0, (target ?? position) + step));
      if (!frame) frame = requestAnimationFrame(glide);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    for (const child of scroller.children) observer.observe(child);
    scroller.addEventListener("scroll", update, { passive: true });
    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      stopGlide();
      scroller.removeEventListener("scroll", update);
      scroller.removeEventListener("wheel", onWheel);
    };
  }, []);
  return (
    <div
      ref={rowRef}
      className={cx("group/chips flex items-center", className)}
      data-status-key-row={label ? undefined : ""}
    >
      <div
        ref={scrollerRef}
        role="group"
        aria-label={label ?? "Hurtigfiltre"}
        className={cx(
          "flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain text-xs",
          // Out to the sheet's edge, so chips scroll out under it; with
          // room past the last chip, so the scroll's whole pixels reach all
          // of it, its border too, however wide the chips come out.
          bleed,
          "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          "[transition:--fade-start_150ms,--fade-end_150ms] motion-reduce:transition-none",
          "group-data-overflow/chips:[mask-image:linear-gradient(to_right,transparent,#000_var(--fade-start,0px),#000_calc(100%-var(--fade-end,0px)),transparent)]",
        )}
        data-status-key={label ? undefined : ""}
      >
        {children}
      </div>
      {end && (
        <>
          {/* As far from the chips (16px, with their room past the last),
              faded or not, whether or not they fit. */}
          <div className="ml-auto flex shrink-0 items-center pl-3.5">{end}</div>
        </>
      )}
    </div>
  );
}
