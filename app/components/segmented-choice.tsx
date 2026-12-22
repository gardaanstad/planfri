import { type ReactNode, useRef } from "react";
import { cx } from "../lib/cn";
import { segmentedFrame, segmentedOption } from "../lib/ui";

const steps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * A few options side by side (`segmentedFrame`), one chosen: a radio group,
 * one stop for Tab, the arrows going round its options and choosing as they
 * go. `className` adds to each option.
 */
export function SegmentedChoice<T extends string | number>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  /** What's chosen, for a screen reader. */
  label: string;
  options: readonly { value: T; text: ReactNode; name?: string; tooltip?: string }[];
  value: T | undefined;
  onChange: (value: T) => void;
  className?: string;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const chosen = options.findIndex((option) => option.value === value);
  return (
    <div className={cx(segmentedFrame, "shrink-0")} role="radiogroup" aria-label={label}>
      {options.map((option, i) => (
        <button
          key={option.value}
          ref={(element) => {
            buttons.current[i] = element;
          }}
          type="button"
          role="radio"
          aria-checked={i === chosen}
          // None chosen yet, the first is the way in.
          tabIndex={i === Math.max(0, chosen) ? 0 : -1}
          className={cx(segmentedOption, className)}
          aria-label={option.name}
          data-tooltip={option.tooltip}
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => {
            const step = steps[event.key];
            if (!step) return;
            event.preventDefault();
            const next = (i + step + options.length) % options.length;
            onChange(options[next].value);
            buttons.current[next]?.focus();
          }}
        >
          {option.text}
        </button>
      ))}
    </div>
  );
}
