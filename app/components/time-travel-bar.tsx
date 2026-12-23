"use client";
import { type ComponentProps, useMemo } from "react";
import { X } from "lucide-react";
import { cx } from "../lib/cn";
import { cellRing, mapTile, phoneBar, phoneCellWash, tileCell } from "../lib/ui";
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
 * The time rail in its tile: along the map's foot on desktop, always there;
 * on phones over the map's top, brought up by its button and put away by its
 * ✕ (`onClose`).
 */
export function TimeTravelBar({
  slider,
  onClose,
  className,
}: {
  slider: Omit<ComponentProps<typeof YearSlider>, "track">;
  onClose?: () => void;
  className?: string;
}) {
  const history = useRailwayHistory();
  const track = useMemo(() => trackYears(history), [history]);
  return (
    <div
      data-time-travel-bar=""
      className={cx(
        onClose ? cx(phoneBar, "pr-[3px] pl-3") : cx(mapTile, "pointer-events-auto h-[54px] max-w-[640px] pr-3.5 pl-3.5 @max-[380px]:hidden"),
        "flex w-full items-stretch",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center">
        <div className="min-w-0 flex-1">
          <YearSlider {...slider} track={track} />
        </div>
      </div>
      {onClose && (
        <>
          <span className="mr-0.5 ml-1 h-5 w-px shrink-0 self-center bg-border" aria-hidden="true" />
          <button type="button" className={cx(tileCell, cellRing, "h-auto w-9")} aria-label="Slå av tidsreise" data-tooltip="Slå av tidsreise" onClick={onClose}>
            <span className={phoneCellWash}>
              <X size={18} aria-hidden="true" />
            </span>
          </button>
        </>
      )}
    </div>
  );
}
