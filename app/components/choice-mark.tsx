import { Check } from "lucide-react";
import { cx } from "../lib/cn";

/**
 * One choice of several: a ring on every row, filled in the middle once
 * chosen, both in the chosen row's ink. `large` on phones' sheets.
 */
// Drawn, not boxed, so the dot sits exactly in the middle at any scale.
export function Radio({
  chosen,
  large = false,
  className,
}: {
  chosen: boolean;
  large?: boolean;
  className?: string;
}) {
  const size = large ? 18 : 15;
  const middle = size / 2;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
      data-slot="choice-radio"
      // Its edge's smoothing may fall past a box at a fractional place.
      className={cx(
        "shrink-0 overflow-visible",
        chosen ? "text-ink" : "text-ink/35",
        className,
      )}
    >
      <circle
        cx={middle}
        cy={middle}
        r={middle - 1}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
      />
      {chosen && (
        <circle cx={middle} cy={middle} r={large ? 5 : 4} fill="currentColor" />
      )}
    </svg>
  );
}

/**
 * One choice among several that can all be chosen: a box on every row,
 * filled in the accent with a check once chosen. Sized as `Radio`, `large`
 * on phones' sheets.
 */
export function Checkbox({
  chosen,
  large = false,
  className,
}: {
  chosen: boolean;
  large?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-slot="choice-checkbox"
      data-chosen={chosen || undefined}
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-sm border-[1.5px]",
        "transition-[background-color,border-color] duration-150 motion-reduce:transition-none",
        large ? "size-4.5" : "size-[15px]",
        chosen
          ? "border-accent bg-accent text-on-accent"
          : "border-border-strong",
        className,
      )}
    >
      {chosen &&
        (large ? (
          <Check size={14} />
        ) : (
          // In a mark under 16px, a heavier stroke so it still reads.
          <Check size={12} strokeWidth={3} />
        ))}
    </span>
  );
}
