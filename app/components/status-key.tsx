"use client";
import { memo } from "react";
import { statuses, statusOrder } from "../lib/data";
import { cn } from "../lib/cn";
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

/**
 * The status filter under the list's count, its chips the key to the
 * status marks: each mark with its name, outlined as a button is, and a
 * press on it the filter (`pressStatus`). With all shown none is picked;
 * once filtered, those shown are framed in ink and washed, the others
 * muted with the mark faded.
 * One row: where the four don't fit (a narrow sidebar, a phone), it
 * scrolls sideways, out to the sheet's edges (`className` bleeds it).
 */
export default memo(function StatusKey({
  value,
  onChange,
  className,
}: {
  /** The statuses shown; none is all. */
  value: readonly string[];
  onChange: (next: string[]) => void;
  className?: string;
}) {
  const shown = value.length ? value : statusOrder;
  const all = statusOrder.every((status) => shown.includes(status));
  return (
    <div
      role="group"
      aria-label="Vis status"
      className={cn(
        "flex items-center gap-1.5 overflow-x-auto overscroll-x-contain text-xs",
        "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
      data-status-key=""
    >
      {statusOrder.map((status) => {
        const on = shown.includes(status);
        const picked = on && !all;
        const label = statuses[status].label;
        return (
          <button
            key={status}
            type="button"
            aria-pressed={picked}
            // On touch the press takes the row's height, 44px, round a
            // chip as tall as on desktop.
            className="group/chip flex shrink-0 items-center pointer-coarse:h-11"
            data-status={status}
            data-press=""
            onClick={() => onChange(pressStatus(shown, status))}
          >
            <span
              className={cn(
                "inline-flex h-7 items-center gap-1.5 border px-2 whitespace-nowrap",
                picked
                  ? "border-ink bg-ink/[0.07] font-medium text-ink"
                  : on
                    ? "border-border-strong text-ink group-hover/chip:border-ink group-hover/chip:bg-ink/[0.04]"
                    : "border-border text-muted group-hover/chip:border-border-strong group-hover/chip:text-ink",
                "pointer-coarse:group-active/chip:bg-ink/[0.07]",
              )}
            >
              <i
                aria-hidden="true"
                className={cn(statusTone[status].mark, !on && "opacity-35")}
              />
              {label}
            </span>
          </button>
        );
      })}
    </div>
  );
});
