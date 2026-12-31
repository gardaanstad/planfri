"use client";
import { type ComponentProps, useMemo } from "react";
import { X } from "lucide-react";
import { cx } from "../lib/cn";
import { cellRing, cellWash, mapTile, phoneBar, phoneCellWash, tileCell } from "../lib/ui";
import type { TransitHistory } from "../lib/transit";
import { useRailwayHistory } from "./use-railway-history";
import YearSlider from "./year-slider";

/** Kilometres of track opened by year, those since closed among them. */
function trackYears(history: TransitHistory | null): ReadonlyMap<number, number> {
  const years = new Map<number, number>();
  const add = (year: number, km: number) => years.set(year, (years.get(year) ?? 0) + km);
  for (const [year, , km] of history?.openings ?? []) add(year, km);
  for (const [opened, , , , km] of history?.others ?? []) add(opened, km);
  return years;
}

/**
 * The time rail in its tile, along the map's foot on desktop and over its
 * top on phones: brought up by its button among the map's controls, put away
 * by that or its ✕ (`onClose`).
 */
export function TimeTravelBar({
  slider,
  onClose,
  phone = false,
  className,
}: {
  slider: Omit<ComponentProps<typeof YearSlider>, "track">;
  onClose: () => void;
  phone?: boolean;
  className?: string;
}) {
  const history = useRailwayHistory();
  const track = useMemo(() => trackYears(history), [history]);
  return (
    <div
      data-time-travel-bar=""
      className={cx(
        phone ? cx(phoneBar, "pr-[3px] pl-3") : cx(mapTile, "pointer-events-auto h-[54px] max-w-[640px] pr-2 pl-3.5"),
        "flex w-full items-stretch",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center">
        <div className="min-w-0 flex-1">
          <YearSlider {...slider} track={track} />
        </div>
      </div>
      <span className={cx("h-5 w-px shrink-0 self-center bg-border", phone ? "mr-0.5 ml-1" : "mr-1.5 ml-2")} aria-hidden="true" />
      <button type="button" className={cx(tileCell, cellRing, "h-auto w-9")} aria-label="Slå av tidsreise" data-tooltip="Slå av tidsreise" onClick={onClose}>
        <span className={phone ? phoneCellWash : cellWash}>
          <X size={18} aria-hidden="true" />
        </span>
      </button>
    </div>
  );
}
