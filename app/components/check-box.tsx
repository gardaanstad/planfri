import { Check } from "lucide-react";
import { cx } from "../lib/cn";

/** A checkbox, filled with the given colour (or the accent) when checked: `checkChip`'s mark. */
export function CheckBox({ checked, color }: { checked: boolean; color?: string }) {
  return (
    <span
      className={cx(
        "flex size-3.5 shrink-0 items-center justify-center rounded-sm border-[1.5px] text-surface",
        checked ? "border-transparent" : "border-border-strong bg-surface",
        checked && !color && "bg-accent",
      )}
      style={checked && color ? { backgroundColor: color } : undefined}
      aria-hidden="true"
    >
      {checked && <Check size={10} strokeWidth={3.5} />}
    </span>
  );
}
