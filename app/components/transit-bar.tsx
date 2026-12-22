"use client";
import { X } from "lucide-react";
import { cx } from "../lib/cn";
import {
  cellWash,
  cellWashLabel,
  mapTile,
  phoneBar,
  phoneCellWash,
  phoneCellWashLabel,
  phoneSegmentedFrame,
  phoneSegmentedOption,
  tileCell,
  tileSegmentedFrame,
  tileSegmentedOption,
} from "../lib/ui";
import { CheckBox } from "./check-box";
import { radioKeys, radioTab } from "./radio-keys";

// Each cell fills the tile's height, its wash 36px tall: on desktop 8px in
// from the tile's edges, as tall as the corner card (54px); on phones 4px
// in, as the bar over the map is (44px).
const cell = cx(tileCell, "h-full aria-checked:text-ink");

/**
 * The transit layer's bar over the top of the map, while it's on. Its lines
 * always show; first, how they're drawn: by what runs on them (Linjer) or
 * by their speed limits (Fartsgrenser), the railways being built dashed in
 * either. Then what else the map shows with them (the projects, off as the
 * layer turns on, and the live vehicles), and a way to turn it off.
 */
export function TransitBar({
  speeds,
  onSpeeds,
  projects,
  onProjects,
  vehicles,
  onVehicles,
  onClose,
  phone = false,
  className,
}: {
  /** The speed view: the lines coloured by their speed limits. */
  speeds: boolean;
  onSpeeds: (speeds: boolean) => void;
  projects: boolean;
  onProjects: () => void;
  vehicles: boolean;
  onVehicles: () => void;
  onClose: () => void;
  phone?: boolean;
  className?: string;
}) {
  const views: { label: string; short?: string; speeds: boolean }[] = [
    { label: "Linjer", speeds: false },
    // On phones, short, for the row to fit.
    { label: "Fartsgrenser", short: "Fart", speeds: true },
  ];
  const chips: { label: string; on: boolean; toggle: () => void }[] = [
    { label: "Prosjekter", on: projects, toggle: onProjects },
    { label: "Kjøretøy", on: vehicles, toggle: onVehicles },
  ];
  return (
    <div
      role="group"
      aria-label="Kollektivtransport"
      data-transit-bar=""
      className={cx(
        phone ? cx(phoneBar, "h-11 px-[3px]") : cx(mapTile, "h-[54px] px-2"),
        "flex max-w-full items-stretch",
        className,
      )}
    >
      {/* On the narrowest phones, the choices scroll; the ✕ stays. */}
      <div className="flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none]">
        <div
          role="radiogroup"
          aria-label="Linjenes farger"
          className={phone ? cx(phoneSegmentedFrame, "mr-0.5") : cx(tileSegmentedFrame, "mr-1.5 ml-0.5")}
          onKeyDown={radioKeys}
          data-transit-view={speeds ? "speeds" : "lines"}
        >
          {views.map((view) => (
            <button
              key={view.label}
              type="button"
              role="radio"
              aria-checked={view.speeds === speeds}
              aria-label={phone && view.short ? view.label : undefined}
              tabIndex={radioTab(view.speeds === speeds)}
              className={phone ? phoneSegmentedOption : tileSegmentedOption}
              onClick={() => onSpeeds(view.speeds)}
            >
              {(phone && view.short) || view.label}
            </button>
          ))}
        </div>
        {chips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            role="checkbox"
            aria-checked={chip.on}
            className={cell}
            onClick={chip.toggle}
          >
            <span className={phone ? phoneCellWashLabel : cellWashLabel}>
              <CheckBox checked={chip.on} />
              {chip.label}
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
        <span className={phone ? phoneCellWash : cellWash}>
          <X size={18} aria-hidden="true" />
        </span>
      </button>
    </div>
  );
}
