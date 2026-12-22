"use client";
import { type ReactNode } from "react";
import { LoaderCircle, X } from "lucide-react";
import { cx } from "../lib/cn";
import { statuses } from "../lib/data";
import { frequencyScale, speedScale, speedUnknown, transitModeColors, transitModeColorsDark } from "../lib/transit";
import {
  cellRing,
  cellWash,
  cellWashLabel,
  mapTile,
  phoneBar,
  phoneCellWash,
  phoneCellWashLabel,
  phoneKeyChip,
  phoneSegmentedFrame,
  phoneSegmentedOption,
  tileCell,
  tileKeyChip,
  tileSegmentedFrame,
  tileSegmentedOption,
} from "../lib/ui";
import { CheckBox } from "./check-box";
import type { TransitFilter, TransitView } from "./map-api";
import { radioKeys, radioTab } from "./radio-keys";
import { useVehiclesLoading } from "./use-transit";

const views: { id: TransitView; label: string; short?: string }[] = [
  { id: "lines", label: "Linjer" },
  { id: "frequency", label: "Hyppighet" },
  // On phones, short, for the row to fit.
  { id: "speeds", label: "Fartsgrenser", short: "Fart" },
];

/** The base map's tone picks a mode's colour, as on the map: the page's in the dark theme. */
const modeColor = (mode: "rail" | "tram" | "ferry") => ({ "--light": transitModeColors[mode], "--dark": transitModeColorsDark[mode] ?? transitModeColors[mode] }) as React.CSSProperties;
const sampleClass = "shrink-0 text-(--light) dark:text-(--dark)";

/** A line of a mode as the map draws it. */
function Sample({ mode }: { mode: TransitFilter }) {
  if (mode === "bus") return <span className="size-2 shrink-0 rounded-full bg-[#e60000] ring-2 ring-surface" aria-hidden="true" />;
  if (mode === "metro")
    // Side by side, each line its own colour: Oslo's.
    return (
      <svg width="18" height="10" viewBox="0 0 18 10" aria-hidden="true" className="shrink-0">
        {["#32aa35", "#ec700c", "#0073db"].map((color, i) => (
          <line key={color} x1="1" x2="17" y1={2 + i * 3} y2={2 + i * 3} stroke={color} strokeWidth="2.4" />
        ))}
      </svg>
    );
  return (
    <svg width="18" height="10" viewBox="0 0 18 10" aria-hidden="true" className={sampleClass} style={modeColor(mode as "rail")}>
      <line x1="1.5" x2="16.5" y1="5" y2="5" stroke="currentColor" strokeWidth={mode === "ferry" ? 2 : 3.5} strokeDasharray={mode === "ferry" ? "3.5 2.5" : undefined} strokeLinecap={mode === "ferry" ? undefined : "round"} />
    </svg>
  );
}

const modes: { id: TransitFilter; label: string }[] = [
  { id: "rail", label: "Tog" },
  { id: "metro", label: "T-bane" },
  { id: "tram", label: "Trikk" },
  { id: "ferry", label: "Båt" },
  { id: "bus", label: "Buss" },
];

/** A scale from its first colour to its last, with the values it's read by under it. */
function Scale({
  stops,
  ticks,
  at,
  unit,
  short,
  label,
  more,
}: {
  stops: Record<"light" | "dark", [value: number, color: string][]>;
  ticks: number[];
  /** Where on it a value is, from 0 to 1. */
  at: (value: number) => number;
  unit: string;
  /** On phones, the unit after the last value, past the scale's end, for the whole of it to fit. */
  short?: string;
  label: string;
  more?: ReactNode;
}) {
  const gradient = (tone: "light" | "dark") => `linear-gradient(to right, ${stops[tone].map(([value, color]) => `${color} ${Math.max(0, Math.min(100, at(value) * 100)).toFixed(1)}%`).join(", ")})`;
  return (
    <div className="flex min-w-0 items-center gap-3 px-2.5 text-xs text-muted" data-transit-scale="">
      <span className={cx("flex shrink-0 flex-col gap-0.5", short ? "mr-5 w-27" : "w-44")} role="img" aria-label={label}>
        <span className="h-1.5 w-full rounded-full bg-(image:--light) dark:bg-(image:--dark)" style={{ "--light": gradient("light"), "--dark": gradient("dark") } as React.CSSProperties} />
        <span className="relative h-3.5 text-2xs leading-3.5 tabular-nums" aria-hidden="true">
          {ticks.map((tick, index) => (
            <span key={tick} className="absolute top-0 -translate-x-1/2 whitespace-nowrap" style={{ left: `${at(tick) * 100}%` }}>
              {tick}
              {short && index === ticks.length - 1 && <span className="absolute left-full pl-0.5">{short}</span>}
            </span>
          ))}
        </span>
      </span>
      {!short && <span className="shrink-0 whitespace-nowrap">{unit}</span>}
      {more}
    </div>
  );
}

const lowest = Math.log2(0.25);
const highest = Math.log2(30);

/**
 * The transit layer's bar over the top of the map, while it's on: what its
 * lines are coloured by (what runs on them, how often, or how fast it may),
 * whether the live vehicles and the projects show with them, and a way to
 * turn it off. Under it, the key to the view, which in Linjer also leaves
 * modes out: each is drawn as the map draws it.
 */
export function TransitBar({
  view,
  onView,
  hidden,
  onMode,
  projects,
  onProjects,
  vehicles,
  onVehicles,
  onClose,
  phone = false,
  className,
}: {
  view: TransitView;
  onView: (view: TransitView) => void;
  /** Modes left out, and one pressed: left out, or back. */
  hidden: TransitFilter[];
  onMode: (mode: TransitFilter) => void;
  projects: boolean;
  onProjects: () => void;
  vehicles: boolean;
  onVehicles: () => void;
  onClose: () => void;
  phone?: boolean;
  className?: string;
}) {
  const loading = useVehiclesLoading() && vehicles;
  // Each cell fills its row's height, its wash 36px tall, as the corner
  // card's and the phone's bar's are.
  const cell = cx(tileCell, cellRing, "h-full aria-checked:text-ink");
  const segmented = (
    <div
      role="radiogroup"
      aria-label="Linjenes farger"
      className={phone ? cx(phoneSegmentedFrame, "min-w-0 flex-1") : cx(tileSegmentedFrame, "mr-1.5 ml-0.5")}
      onKeyDown={radioKeys}
      data-transit-view={view}
    >
      {views.map(({ id, label, short }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={id === view}
          aria-label={phone && short ? label : undefined}
          tabIndex={radioTab(id === view)}
          className={phone ? cx(phoneSegmentedOption, "flex-1") : tileSegmentedOption}
          onClick={() => onView(id)}
        >
          {(phone && short) || label}
        </button>
      ))}
    </div>
  );
  const switches = [
    { label: "Kjøretøy", on: vehicles, toggle: onVehicles, busy: loading },
    { label: "Prosjekter", on: projects, toggle: onProjects, busy: false },
  ].map(({ label, on, toggle, busy }) => (
    <button key={label} type="button" role="checkbox" aria-checked={on} aria-busy={busy || undefined} className={cell} onClick={toggle} data-vehicles-loading={busy ? "" : undefined}>
      <span className={phone ? phoneCellWashLabel : cellWashLabel}>
        {busy ? <LoaderCircle size={18} className="shrink-0 animate-spin text-accent" aria-hidden="true" /> : <CheckBox checked={on} />}
        {label}
      </span>
    </button>
  ));
  const close = (
    <button type="button" className={cx(cell, "w-9")} aria-label="Slå av kollektivtransport" data-tooltip="Slå av kollektivtransport" onClick={onClose}>
      <span className={phone ? phoneCellWash : cellWash}>
        <X size={18} aria-hidden="true" />
      </span>
    </button>
  );
  const key =
    view === "lines" ? (
      <div role="group" aria-label="Vis på kartet" className="flex items-center gap-0.5">
        {modes.map(({ id, label }) => {
          // Buses are only vehicles.
          const off = id === "bus" && !vehicles;
          return (
            <button key={id} type="button" role="checkbox" aria-checked={!hidden.includes(id) && !off} disabled={off} className={phone ? phoneKeyChip : tileKeyChip} onClick={() => onMode(id)} data-transit-mode={id}>
              <Sample mode={id} />
              {label}
            </button>
          );
        })}
        <span className="ml-1 flex items-center gap-1.5 px-1.5 text-xs whitespace-nowrap text-muted">
          <svg width="18" height="10" viewBox="0 0 18 10" aria-hidden="true" className="shrink-0">
            <line x1="1" x2="17" y1="5" y2="5" stroke={statuses.construction.color} strokeWidth="3" strokeDasharray="4 2.5" />
          </svg>
          Under bygging
        </span>
      </div>
    ) : view === "frequency" ? (
      <Scale
        stops={frequencyScale}
        ticks={[1, 2, 4, 8, 16]}
        at={(value) => (Math.log2(value) - lowest) / (highest - lowest)}
        unit="i timen, hver vei"
        short={phone ? "/ t" : undefined}
        label="Fra lyst for sjelden til mørkt for over 16 avganger i timen hver vei"
      />
    ) : (
      <Scale
        stops={speedScale}
        ticks={phone ? [40, 120, 200] : [40, 80, 120, 160, 200]}
        at={(value) => (value - 20) / 200}
        unit="km/t"
        short={phone ? "km/t" : undefined}
        label="Fra blått for sakte til rødt for over 200 km/t"
        more={
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
            <span className="h-[3px] w-4 rounded-full bg-(--light) dark:bg-(--dark)" style={{ "--light": speedUnknown.light, "--dark": speedUnknown.dark } as React.CSSProperties} aria-hidden="true" />
            Ukjent
          </span>
        }
      />
    );
  const frame = { role: "group", "aria-label": "Kollektivtransport", "data-transit-bar": "" } as const;
  const scrolls = "flex items-stretch overflow-x-auto [scrollbar-width:none]";
  if (phone)
    return (
      <div {...frame} className={cx(phoneBar, "flex w-full flex-col", className)}>
        <div className="flex h-11 items-stretch gap-1 px-[3px]">
          {segmented}
          {close}
        </div>
        {/* On from the switches to the key, by scrolling. */}
        <div className={cx(scrolls, "h-11 rounded-b-sheet border-t border-border px-[3px]")}>
          {switches}
          <span className="mx-1 h-5 w-px shrink-0 self-center bg-border" aria-hidden="true" />
          {key}
        </div>
      </div>
    );
  return (
    <div {...frame} className={cx(mapTile, "flex max-w-full flex-col", className)}>
      <div className="flex h-[54px] items-stretch px-2">
        <div className={cx(scrolls, "min-w-0 flex-1")}>
          {segmented}
          {switches}
        </div>
        {/* Closer to the ✕, whose wash then reads as far from it as from
            the tile's edge. */}
        <span className="mr-1.5 ml-2 h-5 w-px shrink-0 self-center bg-border" aria-hidden="true" />
        {close}
      </div>
      <div className={cx(scrolls, "h-10 items-center border-t border-border px-2")}>{key}</div>
    </div>
  );
}
