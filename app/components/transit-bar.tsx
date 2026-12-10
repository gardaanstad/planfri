"use client";
import { X } from "lucide-react";
import { cx } from "../lib/cn";
import { cellWash, cellWashLabel, mapTile, tileCell } from "../lib/ui";
import { CheckBox } from "./check-box";

// Each cell fills the tile's height, its wash 36px tall: on desktop 8px in
// from the tile's edges, as tall as the corner card (54px); on phones 4px
// in, as the bar over the map is (44px).
const cell = cx(tileCell, "h-full aria-checked:text-ink");

/**
 * The transit layer's bar over the top of the map, while it's on: what the
 * map shows with it (projects, off as it turns on, and its lines and
 * vehicles), and a way to turn it off.
 */
export function TransitBar({
  projects,
  onProjects,
  lines,
  onLines,
  vehicles,
  onVehicles,
  onClose,
  phone = false,
  className,
}: {
  projects: boolean;
  onProjects: () => void;
  lines: boolean;
  onLines: () => void;
  vehicles: boolean;
  onVehicles: () => void;
  onClose: () => void;
  phone?: boolean;
  className?: string;
}) {
  const chips = [
    { label: "Prosjekter", on: projects, toggle: onProjects },
    { label: "Linjer", on: lines, toggle: onLines },
    { label: "Kjøretøy", on: vehicles, toggle: onVehicles },
  ];
  return (
    <div
      role="group"
      aria-label="Kollektivtransport"
      data-transit-bar=""
      className={cx(
        phone
          ? "h-11 rounded-sheet border border-border bg-surface px-1 shadow-control"
          : cx(mapTile, "h-[54px] px-2"),
        "flex items-stretch",
        className,
      )}
    >
      {chips.map((chip) => (
        <button
          key={chip.label}
          type="button"
          role="checkbox"
          aria-checked={chip.on}
          className={cell}
          onClick={chip.toggle}
        >
          <span className={cellWashLabel}>
            <CheckBox checked={chip.on} />
            {chip.label}
          </span>
        </button>
      ))}
      {/* Closer to the ✕, whose wash then reads as far from it as from
          the tile's edge. */}
      <span
        className={cx("h-5 w-px shrink-0 self-center bg-border", phone ? "mr-0.5 ml-1" : "mr-1.5 ml-2")}
        aria-hidden="true"
      />
      <button
        type="button"
        className={cx(cell, "w-9")}
        aria-label="Slå av kollektivtransport"
        data-tooltip="Slå av kollektivtransport"
        onClick={onClose}
      >
        <span className={cellWash}>
          <X size={18} aria-hidden="true" />
        </span>
      </button>
    </div>
  );
}
