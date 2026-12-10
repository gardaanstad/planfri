"use client";
import { X } from "lucide-react";
import { cx } from "../lib/cn";
import { cellWash, cellWashLabel, cellWashLabelTight, mapTile, tileCell } from "../lib/ui";
import { CheckBox } from "./check-box";

// Each cell fills the tile's height, its wash 36px tall: on desktop 8px in
// from the tile's edges, as tall as the corner card (54px); on phones 4px
// in, as the bar over the map is (44px).
const cell = cx(tileCell, "h-full aria-checked:text-ink");

/**
 * The transit layer's bar over the top of the map, while it's on: what the
 * map shows with it (projects, off as it turns on, its lines, their speed
 * limits, and its vehicles), and a way to turn it off.
 */
export function TransitBar({
  projects,
  onProjects,
  lines,
  onLines,
  vehicles,
  onVehicles,
  speeds,
  onSpeeds,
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
  /** The speed view: the lines coloured by their speed limits. */
  speeds: boolean;
  onSpeeds: () => void;
  onClose: () => void;
  phone?: boolean;
  className?: string;
}) {
  const chips: { label: string; short?: string; on: boolean; toggle: () => void }[] = [
    { label: "Prosjekter", on: projects, toggle: onProjects },
    { label: "Linjer", on: lines, toggle: onLines },
    // On phones, short, for the row to fit.
    { label: "Fartsgrenser", short: "Fart", on: speeds, toggle: onSpeeds },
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
        "flex max-w-full items-stretch",
        className,
      )}
    >
      {/* On the narrowest phones, the switches scroll; the ✕ stays. */}
      <div className="flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none]">
        {chips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            role="checkbox"
            aria-checked={chip.on}
            aria-label={phone && chip.short ? chip.label : undefined}
            className={cell}
            onClick={chip.toggle}
          >
            <span className={phone ? cellWashLabelTight : cellWashLabel}>
              <CheckBox checked={chip.on} />
              {(phone && chip.short) || chip.label}
            </span>
          </button>
        ))}
      </div>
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
