import type { ReactNode } from "react";
import { cx } from "../lib/cn";
import { statuses, statusOrder } from "../lib/data";
import { speedScale, speedUnknown } from "../lib/transit";
import type { BaseTone } from "./base-style";
import { proposedDashes, railDashes } from "./map-projects";

/**
 * What the map's colours and lines mean: a status each, its line as the map
 * draws it (proposed dashed, the rest solid); then the
 * kinds of line, and the forms a project takes, drawn in a neutral grey;
 * with the transit layer on, last, its lines' look.
 */
export default function MapLegend({
  offset,
  uncertain,
  transit,
  streets = false,
  tone,
}: {
  offset?: { top?: number | string; left?: number | string };
  /** Tidsreise: projects whose status that year can't be told are faint. */
  uncertain?: boolean;
  /** The transit layer's look: the railways being built; in the speed view, its limits' colours, slow to fast, too. */
  transit?: "lines" | "speeds";
  /** Gatebilde is on: last, what the streets' ground is. */
  streets?: boolean;
  tone: BaseTone;
}) {
  // A sample of a line as the map draws it (see `projectLayers`): a road a
  // double line, a railway a band with dashes down its middle, in the
  // legend's own surface as the map draws them in its tone.
  const sample = (color: string, kind?: "road" | "rail", faint = false, dashes?: string) => (
    <svg
      width="26"
      height="10"
      viewBox="0 0 26 10"
      aria-hidden="true"
      className={cx("shrink-0", faint && "opacity-35")}
      style={{ color }}
    >
      <line
        x1={kind || dashes ? 2 : 3}
        y1="5"
        x2={kind || dashes ? 24 : 23}
        y2="5"
        stroke="currentColor"
        strokeWidth={kind === "road" ? 8 : kind === "rail" ? 5 : 3.5}
        strokeLinecap={kind || dashes ? "butt" : "round"}
        strokeDasharray={dashes}
      />
      {kind && (
        <line
          x1="2"
          y1="5"
          x2="24"
          y2="5"
          stroke="var(--color-surface)"
          strokeWidth={kind === "road" ? 3.5 : 2}
          strokeDasharray={kind === "rail" ? railDashes.replace(",", "") : undefined}
          strokeDashoffset={kind === "rail" ? -2 : undefined}
        />
      )}
    </svg>
  );
  // Samples of a project's form, in a neutral grey (the status is above).
  const neutral = "var(--color-muted)";
  const form = (shape: ReactNode) => (
    <svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true" className="shrink-0">
      {shape}
    </svg>
  );
  const forms: [label: string, shape: ReactNode][] = [
    [
      "Punkt",
      <circle key="dot" cx="13" cy="8" r="5" fill={neutral} stroke="var(--map-halo)" strokeWidth="2" />,
    ],
    [
      "Område",
      <rect
        key="area"
        x="3"
        y="3"
        width="20"
        height="10"
        rx="1.5"
        fill={neutral}
        fillOpacity="0.2"
        stroke={neutral}
        strokeWidth="1.25"
      />,
    ],
    [
      "Gruppe",
      <g key="group">
        <circle
          cx="13"
          cy="8"
          r="7.25"
          fill="var(--color-surface)"
          stroke="var(--color-border)"
          strokeWidth="1"
        />
        <text
          x="13"
          y="8.5"
          textAnchor="middle"
          dominantBaseline="middle"
          fill="var(--color-ink)"
          className="text-[8px] font-semibold tabular-nums"
        >
          3
        </text>
      </g>,
    ],
    [
      "Byutviklingsområde",
      <g key="district">
        <rect x="5" y="5" width="16" height="6" fill="none" stroke={neutral} strokeWidth="4" strokeOpacity="0.2" />
        <rect x="3" y="3" width="20" height="10" rx="1.5" fill="none" stroke={neutral} strokeWidth="1.25" />
      </g>,
    ],
  ];
  const row = "flex items-center gap-2";
  return (
    <div
      // In the map's top-left corner, as far in as the controls are from
      // the right; clear of the corner tab or a panel over the map.
      className={cx(
        "absolute top-4.5 left-4.5 z-600 flex flex-col rounded-xl border border-border bg-surface text-xs leading-4 text-ink-soft shadow-popover",
        "max-lg:top-3.75 max-lg:left-3.75 max-sm:top-[calc(12px+env(safe-area-inset-top))] max-sm:left-3",
      )}
      style={
        offset && {
          marginTop: offset.top,
          marginLeft: offset.left,
        }
      }
      role="group"
      aria-label="Tegnforklaring"
      data-map-legend=""
    >
      <span className="flex flex-col gap-1.5 px-3 py-2.5">
        {statusOrder.map((status) => (
          <span key={status} className={row}>
            {sample(
              statuses[status].color,
              undefined,
              false,
              status === "proposed" ? proposedDashes.replace(",", "") : undefined,
            )}
            {statuses[status].label}
          </span>
        ))}
        {uncertain && (
          <span className={row} data-legend-uncertain="">
            {sample(statuses.planned.color, undefined, true)}
            Usikker status
          </span>
        )}
      </span>
      <span className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5">
        <span className={row}>
          {sample(neutral, "road")}
          Vei
        </span>
        <span className={row}>
          {sample(neutral, "rail")}
          Bane
        </span>
      </span>
      <span className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5" data-legend-forms="">
        {forms.map(([label, shape]) => (
          <span key={label} className={row}>
            {form(shape)}
            {label}
          </span>
        ))}
      </span>
      {transit === "lines" && <LineKey />}
      {transit === "speeds" && <SpeedKey tone={tone} />}
      {streets && <StreetKey />}
    </div>
  );
}
/** A railway being built, dashed, as the transit layer draws it: in the line view in Under bygging's colour, in the speed view its limit's. */
function BuildingRow({ color = "var(--color-muted)", label = "Under bygging" }: { color?: string; label?: string }) {
  return (
    <span className="flex items-center gap-2">
      <svg width="26" height="10" viewBox="0 0 26 10" aria-hidden="true" className="shrink-0">
        <line x1="2" y1="5" x2="24" y2="5" stroke={color} strokeWidth="2.5" strokeDasharray="5.5 3.25" />
      </svg>
      {label}
    </span>
  );
}
/** The line view's key: its lines are in their own colours, so only what's being built. */
function LineKey() {
  return (
    <span className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5" data-legend-lines="">
      <BuildingRow color={statuses.construction.color} label="Bane under bygging" />
    </span>
  );
}
/** The speed view's key, slow to fast as the map blends its colours, and the grey of a limit not known. */
const speedKeyRange: [number, number] = [20, 220];
const speedKeyTicks = [40, 80, 120, 160, 200];
function SpeedKey({ tone }: { tone: BaseTone }) {
  const [low, high] = speedKeyRange;
  const at = (kmh: number) => ((kmh - low) / (high - low)) * 100;
  const gradient = `linear-gradient(to right, ${speedScale[tone]
    .filter(([kmh]) => kmh <= high)
    .map(([kmh, color]) => `${color} ${at(kmh)}%`)
    .join(", ")})`;
  return (
    <span className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5" data-legend-speeds="">
      <span>Fartsgrense, km/t</span>
      <span className="flex flex-col gap-1">
        <span className="h-1.5 w-36 rounded-full" style={{ background: gradient }} aria-hidden="true" />
        <span className="relative h-3 w-36 text-2xs text-muted tabular-nums" aria-hidden="true">
          {speedKeyTicks.map((kmh) => (
            <span key={kmh} className="absolute top-0 -translate-x-1/2" style={{ left: `${at(kmh)}%` }}>
              {kmh}
            </span>
          ))}
        </span>
        <span className="sr-only">Fra blått for sakte til rødt for over 200 km/t</span>
      </span>
      <span className="flex items-center gap-2">
        <svg width="26" height="10" viewBox="0 0 26 10" aria-hidden="true" className="shrink-0">
          <line x1="3" y1="5" x2="23" y2="5" stroke={speedUnknown[tone]} strokeWidth="2.5" strokeLinecap="round" />
        </svg>
        Ikke registrert
      </span>
      <BuildingRow />
    </span>
  );
}

/** Gatebilde's key: the streets' ground, as the lanes are drawn on it, and a planned street's outline. */
function StreetKey() {
  const grounds: [string, string][] = [
    ["Fortau", "bg-street-walk"],
    ["Sykkelfelt", "bg-street-cycle"],
    ["Kollektivfelt", "bg-street-bus"],
    ["Kjørefelt", "bg-street-asphalt"],
    ["Parkering", "bg-street-parking"],
    ["Grønt", "bg-street-green"],
  ];
  return (
    <span className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5" data-legend-streets="">
      {grounds.map(([label, fill]) => (
        <span key={label} className="flex items-center gap-2">
          <span className={cx("h-2.5 w-[26px] shrink-0 rounded-xs ring-1 ring-ink/10 ring-inset", fill)} aria-hidden="true" />
          {label}
        </span>
      ))}
      <span className="flex items-center gap-2">
        <span className="h-2.5 w-[26px] shrink-0 border-y border-dashed border-street-wall bg-street-asphalt/15" aria-hidden="true" />
        Tunnel
      </span>
      <span className="flex items-center gap-2">
        <span className="h-2.5 w-[26px] shrink-0 rounded-xs border-y-2 border-accent bg-street-asphalt/40" aria-hidden="true" />
        Planlagt gate
      </span>
    </span>
  );
}
