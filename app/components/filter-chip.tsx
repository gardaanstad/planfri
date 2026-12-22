"use client";
import type { KeyboardEvent, ReactNode } from "react";
import { cx } from "../lib/cn";

// A chip's press washes only for a fine pointer: a tap lets go before its
// choice paints, so the wash would blink off for a frame first.
const chipWash =
  "hover:bg-surface-muted focus-visible:bg-surface-muted pointer-fine:active:bg-surface-muted";

/** Chosen: a set filter pill's ink border, over a pressed view's wash. */
const chipChosen =
  "bg-ink/[0.08] hover:bg-ink/[0.12] focus-visible:bg-ink/[0.12] pointer-fine:active:bg-ink/[0.12]";

/**
 * A choice among the filters, in their sheet or popover: a status, or a
 * chosen category's subcategory. Outlined, as the app's pills; chosen, set
 * as a filter pill is: a firmer border, a wash and medium weight, its width
 * kept. An option of the listbox it stands in (`navigateOptions`).
 */
export default function FilterChip({
  label,
  mark,
  chosen,
  compact,
  tabIndex = -1,
  onClick,
}: {
  label: string;
  /** Leading it: a status's dot. */
  mark?: ReactNode;
  chosen: boolean;
  /** Desktop: sized for a pointer, in the interface's text size. */
  compact: boolean;
  tabIndex?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={chosen}
      data-label={label}
      tabIndex={tabIndex}
      className={cx(
        "relative inline-flex items-center gap-1.5 rounded-full border whitespace-nowrap text-ink -outline-offset-2",
        compact ? "h-7.5 text-ui" : "h-9 text-sm",
        // A mark leading it takes 2px of its side's padding.
        compact ? (mark ? "pr-2.5 pl-2" : "px-2.5") : mark ? "pr-3 pl-2.5" : "px-3",
        // Reaches 44px on a coarse pointer.
        "pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1 pointer-coarse:after:inset-x-0",
        chosen
          ? cx("border-ink font-medium", chipChosen)
          : cx("border-border-strong", chipWash),
      )}
      onClick={onClick}
    >
      {mark}
      {/* Sized for its label in medium weight, so a chip keeps its width,
          and the chips their places, as it's chosen. */}
      <span className="grid text-center">
        <span className="col-start-1 row-start-1">{label}</span>
        <span
          aria-hidden="true"
          className="invisible col-start-1 row-start-1 font-medium"
        >
          {label}
        </span>
      </span>
    </button>
  );
}

/** Arrows, Home and End move between a listbox's options shown. */
export function navigateOptions(event: KeyboardEvent<HTMLElement>) {
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
      '[role="option"]',
    ),
  ].filter((item) => !item.closest("[inert]"));
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  let next: number;
  if (event.key === "ArrowDown" || event.key === "ArrowRight")
    next = (current + 1) % items.length;
  else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
    next = (current - 1 + items.length) % items.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = items.length - 1;
  else return;
  event.preventDefault();
  items[next]?.focus();
}
