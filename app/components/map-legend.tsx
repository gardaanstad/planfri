import type { ReactNode } from "react";
import { cx } from "../lib/cn";
import { statuses, statusOrder } from "../lib/data";
import { proposedDashes, railDashes } from "./map-projects";
import type { BaseTone } from "./base-style";
import { todayPalette } from "./street-palette";

/**
 * What the map's colours and lines mean: a status each, its line as the map
 * draws it (proposed dashed, the rest solid); then the
 * kinds of line, and the forms a project takes, drawn in a neutral grey;
 * close in, last, the streets' ground. The transit layer's key is in its own bar (transit-bar.tsx).
 */
export default function MapLegend({
  offset,
  uncertain,
  streets = false,
  tone,
}: {
  offset?: { top?: number | string; left?: number | string };
  /** Tidsreise: projects whose status that year can't be told are faint. */
  uncertain?: boolean;
  /** Close in, where streets are drawn lane by lane: last, what their ground is. */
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
      {streets && <StreetKey tone={tone} />}
    </div>
  );
}

/** The streets' key, close in: their ground as the map draws it, and a planned street, between two lines in its project's colour. */
function StreetKey({ tone }: { tone: BaseTone }) {
  const colours = todayPalette[tone];
  const grounds: [string, string][] = [
    ["Fortau", colours.walk],
    ["Sykkelfelt", colours.cycle],
    ["Kollektivfelt", colours.bus],
    ["Kjørefelt", colours.asphalt],
    ["Parkering", colours.parking],
  ];
  return (
    <span className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5" data-legend-streets="">
      {grounds.map(([label, background]) => (
        <span key={label} className="flex items-center gap-2">
          <span className="h-2.5 w-[26px] shrink-0 rounded-xs ring-1 ring-ink/15 ring-inset" style={{ background }} aria-hidden="true" />
          {label}
        </span>
      ))}
      <span className="flex items-center gap-2">
        <span className="h-2.5 w-[26px] shrink-0 border-y border-dashed" style={{ borderColor: colours.portal }} aria-hidden="true" />
        Tunnel
      </span>
      <span className="flex items-center gap-2">
        <span className="h-2.5 w-[26px] shrink-0 border-y-2 border-status-planned bg-street-asphalt" aria-hidden="true" />
        Planlagt gate
      </span>
    </span>
  );
}
