"use client";
import { memo } from "react";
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

/** The statuses with a chip: what's being decided and built. */
const chipStatuses = ["planned", "construction"] as const;
/** The main categories with a chip, after the statuses. */
const chipCategories = ["Samferdsel", "Byutvikling"] as const;
/** Short enough for the row to hold all four (read out in full). */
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
 * The quick filters at the top of the list: Planlegges and Under bygging
 * (their chips the key to those status dots too), then Samferdsel and
 * Byutvikling. A status's press follows `pressStatus`; a category's adds
 * or takes away that main category, as the filter's own row does. Each a
 * chip, its mark (a status's dot, a category's icon) and name, outlined in
 * `border-strong`; picked, set as a chosen chip is (an `ink` border,
 * `font-medium`, an `ink/[0.08]` wash), its width kept (`SteadyLabel`). A
 * status left out goes muted, its dot faded.
 *
 * Desktop: one row, which scrolls sideways where they don't fit (a narrow
 * sidebar), out to the sheet's edges (`className` bleeds it). Phones
 * (`compact`): tighter, each taking a share of the row, a little into the
 * gutter, the categories without their icons; a step smaller on the
 * smallest phones.
 */
export default memo(function StatusKey({
  value,
  onChange,
  category,
  onCategory,
  className,
  compact = false,
}: {
  /** The statuses shown; none is all. */
  value: readonly string[];
  onChange: (next: string[]) => void;
  /** The categories chosen (`CategoryFilter`'s value). */
  category: readonly string[];
  onCategory: (next: string[]) => void;
  className?: string;
  compact?: boolean;
}) {
  const shown = value.length ? value : statusOrder;
  const all = statusOrder.every((status) => shown.includes(status));
  const chip = (state: "picked" | "on" | "off") =>
    cx(
      "inline-flex items-center rounded-full border whitespace-nowrap",
      compact
        ? "h-8 w-full justify-center gap-1 px-1.5 max-xs:text-2xs"
        : "h-7 gap-1.5 pr-2.5 pl-2",
      state === "picked"
        ? "border-ink bg-ink/[0.08] font-medium text-ink"
        : state === "on"
          ? "border-border-strong text-ink pointer-fine:group-hover/chip:bg-surface-muted"
          : "border-border text-muted pointer-fine:group-hover/chip:bg-surface-muted pointer-fine:group-hover/chip:text-ink",
    );
  // On touch the press takes the row's height, 44px; on phones each takes
  // a share of what the row has left.
  const button = cx(
    "group/chip flex items-center [-webkit-tap-highlight-color:transparent]",
    compact ? "h-11 min-w-0 flex-auto" : "shrink-0 pointer-coarse:h-11",
  );
  return (
    <div
      role="group"
      aria-label="Hurtigfiltre"
      className={cx(
        "flex items-center overflow-x-auto overscroll-x-contain text-xs",
        compact ? "-mx-1.5 gap-1 px-1.5" : "gap-1.5",
        "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
      data-status-key=""
    >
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
              {!compact && (
                <CategoryIcon
                  category={main}
                  size={12}
                  className={cx("shrink-0", picked ? "text-ink" : "text-muted")}
                />
              )}
              <SteadyLabel>{main}</SteadyLabel>
            </span>
          </button>
        );
      })}
    </div>
  );
});
