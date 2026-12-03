import { TickIcon } from "./drawn-icons";
import { cx } from "../lib/cn";

/**
 * One choice of several: a square on every row, outlined, its frame in ink
 * with a small ink square in the middle once chosen. Square as everything
 * else is; a box filled with a tick (`Checkbox`) is the many-choice mark.
 * `large` on phones' sheets.
 */
export function Radio({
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
      data-slot="choice-radio"
      data-chosen={chosen || undefined}
      className={cx(
        "inline-flex shrink-0 items-center justify-center border-[1.5px]",
        large ? "size-4.5" : "size-3.5",
        chosen ? "border-ink" : "border-border-strong",
        className,
      )}
    >
      {chosen && <span className={cx("bg-ink", large ? "size-2" : "size-1.5")} />}
    </span>
  );
}

/**
 * One choice among several that can all be chosen: a box on every row,
 * filled in ink with a paper tick once chosen. Sized as `Radio`, `large`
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
        // In a mark under 16px, the drawn tick, heavier so it still reads.
        (large ? <TickIcon size={14} strokeWidth={3.5} /> : <TickIcon size={12} strokeWidth={4} />)}
    </span>
  );
}
