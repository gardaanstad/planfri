"use client";
import { useMemo } from "react";
import { cx } from "../lib/cn";
import { numberIn, type Point } from "../lib/data";
import type { TransitHistory } from "../lib/transit";
import { rowWash, statusTone } from "../lib/ui";
import { useRailwayHistory } from "./use-railway-history";

/** A line that opened or closed: how long it is, and where, for the map to frame. */
type Event = { name: string; what: "opened" | "closed"; km: number; since?: number; box: Point[] };

/** What a year did to the railways, and how much of them there was then. */
function yearOf({ lines, openings, others }: TransitHistory, year: number) {
  const events: Event[] = [];
  let km = 0;
  for (const [opened, line, long, south, west, north, east] of openings) {
    if (opened > year) break;
    km += long;
    if (opened === year) events.push({ name: lines[line], what: "opened", km: long, box: [[south, west], [north, east]] });
  }
  for (const [opened, shut, points, name, long] of others) {
    if (opened <= year && (!shut || shut > year)) km += long;
    if (opened !== year && shut !== year) continue;
    const box = boxOf(points);
    events.push(shut === year ? { name, what: "closed", km: long, since: opened, box } : { name, what: "opened", km: long, box });
  }
  // The greatest first.
  return { km, events: events.sort((a, b) => b.km - a.km) };
}

/** The corners of a line's points, x and y in turn on the world (map-view.ts's `pointOf`, without its page). */
function boxOf(points: readonly number[]): Point[] {
  const place = (x: number, y: number): Point => [(Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 256))) * 180) / Math.PI, (x / 256) * 360 - 180];
  let box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i += 2) box = [Math.min(box[0], points[i]), Math.min(box[1], points[i + 1]), Math.max(box[2], points[i]), Math.max(box[3], points[i + 1])];
  return [place(box[0], box[3]), place(box[2], box[1])];
}

const long = (km: number) => `${numberIn(km, 1, km < 10 ? 1 : 0)} km`;

/**
 * In a year gone by, over the list's projects: how far the railways, metros
 * and trams reached then, and those that opened or closed that year, a row
 * each as a project's, pressed to see it on the map.
 */
export default function YearNetwork({ year, onShow }: { year: number; onShow: (box: Point[]) => void }) {
  const history = useRailwayHistory();
  const then = useMemo(() => history && yearOf(history, year), [history, year]);
  if (!then?.km) return null;
  return (
    <section aria-label={`Banenettet i ${year}`} data-year-network="">
      <p className="py-2 text-ui text-muted tabular-nums">
        Banenettet i {year}: <span className="font-medium text-ink">{long(then.km)}</span>
      </p>
      <ul>
        {then.events.map(({ name, what, km, since, box }) => (
          <li key={`${name} ${what}`} className="border-b border-border">
            <button type="button" className={cx(rowWash, "flex w-full flex-col items-start gap-1 py-3.5 text-left")} onClick={() => onShow(box)}>
              <span className="text-item text-ink">{name}</span>
              <span className="flex items-center gap-1.5 text-xs text-muted tabular-nums">
                <span className={what === "opened" ? statusTone.completed.mark : statusTone.proposed.mark} aria-hidden="true" />
                {what === "opened" ? "Åpnet" : `Nedlagt, åpnet ${since}`} · {long(km)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
