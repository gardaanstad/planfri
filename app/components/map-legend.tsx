import type { ReactNode } from "react";
import { cx } from "../lib/cn";
import { type Status, statuses, statusOrder } from "../lib/data";
import type { BaseTone } from "./base-style";
import { restPaint } from "./gl-map/transit/look";
import { ringOf } from "./map-groups";
import { palettes } from "./map-palette";
import { todayPalette } from "./street-palette";

/** The forms a project takes on the map, a column each. */
const forms = ["Bane", "Vei", "Område", "Punkt"] as const;
type Form = (typeof forms)[number];
/** How much of its status's colour an area takes, and how large a dot is (project-paint.ts). */
const tint: Record<Status, number> = { proposed: 0.2, planned: 0.4, construction: 0.6, completed: 0.32 };
const radius: Record<Status, number> = { proposed: 3.5, planned: 4.25, construction: 5, completed: 3.75 };

/** What the map has, between a project's two lines. */
function Outlined({ color, weight, inside, children }: { color: string; weight: number; inside: number; children: ReactNode }) {
  return (
    <>
      {children}
      {[-1, 1].map((side) => (
        <line key={side} x1="1" x2="25" y1={8 + side * (inside / 2 + weight / 2)} y2={8 + side * (inside / 2 + weight / 2)} stroke={color} strokeWidth={weight} />
      ))}
    </>
  );
}

const Swatch = ({ children }: { children: ReactNode }) => (
  <svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true" className="shrink-0">
    {children}
  </svg>
);

/** A project as the map draws it: tinted whole in its status's colour; on what the map has already, that between two lines. */
function Sample({ form, status, tone }: { form: Form; status: Status; tone: BaseTone }) {
  const { color } = statuses[status];
  const { road, land } = palettes[tone];
  const across = { x1: 1, x2: 25, y1: 8, y2: 8 };
  if (form === "Område")
    return (
      <Swatch>
        <rect x="4" y="2.5" width="18" height="11" rx="1" fill={color} fillOpacity={tint[status]} stroke={color} strokeOpacity="0.6" strokeWidth="0.8" strokeDasharray={status === "proposed" ? "3 2.5" : undefined} />
      </Swatch>
    );
  if (form === "Punkt")
    return (
      <Swatch>
        <circle cx="13" cy="8" r={radius[status]} fill={color} />
      </Swatch>
    );
  // A line only proposed is no more than where it would run.
  if (status === "proposed")
    return (
      <Swatch>
        <line {...across} stroke={color} strokeWidth="1.6" strokeDasharray="4 3" />
      </Swatch>
    );
  const rail = form === "Bane";
  if (status === "planned" || (status === "construction" && !rail))
    return (
      <Swatch>
        <line {...across} stroke={color} strokeWidth={rail ? 2.4 : 4.5} />
      </Swatch>
    );
  return (
    <Swatch>
      <Outlined color={color} weight={status === "construction" ? 1.9 : 1.3} inside={rail ? 6 : 4.5}>
        {rail ? (
          <>
            <line {...across} stroke={tone === "dark" ? land : "#ffffff"} strokeWidth="6" />
            <line {...across} stroke={restPaint[tone].rail} strokeWidth="2.4" strokeDasharray={status === "construction" ? "5 3" : undefined} />
          </>
        ) : (
          <line {...across} stroke={road} strokeWidth="4.5" />
        )}
      </Outlined>
    </Swatch>
  );
}

/**
 * What the map says of a project, a row for each status and a column for
 * each form. Then what the map has besides: what runs on rails today, a
 * street a project does up, a group of projects and a whole district; close
 * in, last, the streets' ground. The network's key brought forward is in its
 * own bar (transit-bar.tsx).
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
      <table className="mx-3 my-2.5 border-separate border-spacing-0" data-legend-projects="">
        <thead className="text-2xs text-muted">
          <tr>
            <td />
            {forms.map((form) => (
              <th key={form} scope="col" className="px-1.5 pb-1 text-center font-normal">
                {form}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {statusOrder.map((status) => (
            <tr key={status}>
              <th scope="row" className="py-0.5 pr-2 text-left font-normal">
                {statuses[status].label}
              </th>
              {forms.map((form) => (
                <td key={form} className="px-1.5 py-0.5">
                  <span className="flex justify-center">
                    <Sample form={form} status={status} tone={tone} />
                  </span>
                </td>
              ))}
            </tr>
          ))}
          {uncertain && (
            <tr data-legend-uncertain="">
              <th scope="row" className="py-0.5 pr-2 text-left font-normal">
                Usikker status
              </th>
              {forms.map((form) => (
                <td key={form} className="px-1.5 py-0.5 opacity-35">
                  <span className="flex justify-center">
                    <Sample form={form} status="planned" tone={tone} />
                  </span>
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
      <span className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-border px-3 py-2.5" data-legend-network="">
        {([["rail", "Jernbane"], ["metro", "T-bane"], ["tram", "Trikk"]] as const).map(([mode, label]) => (
          <span key={mode} className={row}>
            <svg width="26" height="10" viewBox="0 0 26 10" aria-hidden="true" className="shrink-0">
              <line x1="1" y1="5" x2="25" y2="5" stroke={restPaint[tone][mode]} strokeWidth={{ rail: 2.6, metro: 2.1, tram: 1.3 }[mode]} />
              {mode !== "tram" && <circle cx="13" cy="5" r="2.6" fill="var(--color-surface)" stroke="var(--color-ink)" strokeWidth="1.2" />}
            </svg>
            {label}
          </span>
        ))}
        <span className={row}>
          <span className="flex w-6.5 shrink-0 justify-center" aria-hidden="true">
            <span className="grid size-4 place-items-center rounded-full p-[1.75px]" style={{ background: ringOf(["construction", "planned", "completed"]) }}>
              <span className="grid size-full place-items-center rounded-full bg-surface text-[8px] leading-none font-semibold text-ink tabular-nums">3</span>
            </span>
          </span>
          Flere prosjekter
        </span>
        <span className={cx(row, "col-span-2")}>
          <Swatch>
            <Outlined color={statuses.planned.color} weight={1.4} inside={4.5}>
              <line x1="1" x2="25" y1="8" y2="8" stroke={palettes[tone].road} strokeWidth="4.5" />
            </Outlined>
          </Swatch>
          Gate eller vei som oppgraderes
        </span>
        <span className={cx(row, "col-span-2")}>
          <svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true" className="shrink-0 text-muted">
            <rect x="4.5" y="4" width="17" height="6" fill="none" stroke="currentColor" strokeWidth="4" strokeOpacity="0.2" />
            <rect x="2.5" y="2" width="21" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.25" />
          </svg>
          Byutviklingsområde
        </span>
      </span>
      {streets && <StreetKey tone={tone} />}
    </div>
  );
}

/** The streets' key, close in: their ground as the map draws it. A planned one is the same, between its project's two lines. */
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
    <span className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-border px-3 py-2.5" data-legend-streets="">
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
    </span>
  );
}
