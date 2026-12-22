"use client";
import type { ComponentProps } from "react";
import { X } from "lucide-react";
import { cx } from "../lib/cn";
import { cellRing, cellWash, mapTile, phoneBar, phoneCellWash, tileCell } from "../lib/ui";
import YearSlider from "./year-slider";

/**
 * Tidsreise's bar over the top of the map, while it's on, as the transit
 * layer's is: the year and its slider, and a way to turn it off.
 */
export function TimeTravelBar({
  slider,
  onClose,
  phone = false,
  className,
}: {
  slider: ComponentProps<typeof YearSlider>;
  onClose: () => void;
  phone?: boolean;
  className?: string;
}) {
  return (
    <div
      data-time-travel-bar=""
      className={cx(
        phone
          ? cx(phoneBar, "pr-[3px] pl-3")
          : cx(mapTile, "h-[54px] pr-2 pl-3.5"),
        "flex w-full max-w-full items-stretch",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center">
        <div className="min-w-0 flex-1">
          <YearSlider {...slider} />
        </div>
      </div>
      <span
        className={cx("h-5 w-px shrink-0 self-center bg-border", phone ? "mr-0.5 ml-1" : "mr-1.5 ml-2")}
        aria-hidden="true"
      />
      <button
        type="button"
        className={cx(tileCell, cellRing, "h-auto w-9")}
        aria-label="Slå av tidsreise"
        data-tooltip="Slå av tidsreise"
        onClick={onClose}
      >
        <span className={phone ? phoneCellWash : cellWash}>
          <X size={18} aria-hidden="true" />
        </span>
      </button>
    </div>
  );
}
