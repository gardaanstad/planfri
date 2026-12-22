"use client";
import { memo } from "react";
import { cx } from "../lib/cn";
import { statuses, statusOrder } from "../lib/data";
import { statusTone } from "../lib/ui";
import FilterChip, { navigateOptions } from "./filter-chip";
import { pressStatus } from "./status-key";

/**
 * The filter's statuses, in its sheet (phones) or popover: a chip each,
 * led by the dot the map and the list draw it with, "Alle" first, chosen
 * while every status shows. Pressed, they follow the quick filters' rule
 * (`pressStatus`).
 */
export default memo(function StatusFilter({
  value,
  onChange,
  compact = false,
}: {
  /** The statuses shown. */
  value: readonly string[];
  onChange: (value: string[]) => void;
  /** Desktop: sized for a pointer, in the interface's text size. */
  compact?: boolean;
}) {
  const all = statusOrder.every((status) => value.includes(status));
  return (
    <div
      role="listbox"
      aria-label="Prosjektstatus"
      aria-multiselectable
      data-status-filter=""
      className={cx("flex flex-wrap gap-1.5", compact ? "px-4" : "px-5")}
      onKeyDown={navigateOptions}
    >
      <FilterChip
        label="Alle"
        chosen={all}
        compact={compact}
        tabIndex={0}
        onClick={() => onChange([...statusOrder])}
      />
      {statusOrder.map((status) => (
        <FilterChip
          key={status}
          label={statuses[status].label}
          mark={<i aria-hidden="true" className={statusTone[status].mark} />}
          chosen={!all && value.includes(status)}
          compact={compact}
          onClick={() => onChange(pressStatus(value, status))}
        />
      ))}
    </div>
  );
});
