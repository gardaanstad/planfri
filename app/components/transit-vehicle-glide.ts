/**
 * How a live vehicle glides: along a way of one or more legs (the track
 * round a curve, see transit-snap.ts) at an even speed, on its own strand
 * of its line, shifted sideways as far as the strands are spaced at the
 * map's zoom.
 */
import { ladderAt, type TransitMode, transitStrandSpacing } from "../lib/transit";

/** One vehicle as drawn. */
export type Drawn = {
  /**
   * The way it glides, in world pixels at zoom 0 (the world 256 wide): x, y pairs from
   * where it set off to where it's going, at an even speed; one pair where
   * it stands.
   */
  path: number[];
  /** Each point's shift sideways, in strands of `strands`' spacing, as x, y pairs; null for none. */
  shifts: number[] | null;
  strands: TransitMode | null;
  /** When it set off, by `performance.now()`, and how long it takes to get there. */
  start: number;
  glide: number;
  /** Degrees clockwise from north, if known: where it stands, or all the way unless it turns. */
  bearing: number | null;
  /** Turning with its way as it glides: 1 facing along it, -1 facing back (backing up), 0 not. */
  turns: 1 | -1 | 0;
  bus: boolean;
  /** `#rrggbb`, and the ink its code is written in on it. */
  color: string;
  ink: string;
  code: string;
  faded: boolean;
  open: boolean;
};

const lengths = new WeakMap<number[], Float64Array>();
/** How far along its path each point is. */
export function lengthsOf(path: number[]) {
  let known = lengths.get(path);
  if (!known) {
    known = new Float64Array(path.length / 2);
    for (let i = 1; i < known.length; i++)
      known[i] = known[i - 1] + Math.hypot(path[i * 2] - path[i * 2 - 2], path[i * 2 + 1] - path[i * 2 - 1]);
    lengths.set(path, known);
  }
  return known;
}

/** The leg a vehicle is on at `now`, and when it set off on it and comes to its end. */
export function legAt(item: Drawn, now: number) {
  const along = lengthsOf(item.path);
  const last = along.length - 1;
  const total = along[last];
  const f = item.glide > 0 ? Math.min(1, Math.max(0, (now - item.start) / item.glide)) : 1;
  // There: at the end of the last leg.
  if (!last || total <= 0 || f >= 1) {
    const end = item.start + Math.max(0, item.glide);
    return { leg: Math.max(0, last - 1), begin: end, end };
  }
  const at = f * total;
  // Past legs without length, too, where only the shift steps.
  let leg = 0;
  while (leg < last - 1 && along[leg + 1] <= at) leg++;
  const time = (distance: number) => item.start + (item.glide * distance) / total;
  return { leg, begin: time(along[leg]), end: time(along[leg + 1]) };
}

/**
 * Where a vehicle is at `now`: on its path, in world pixels at zoom 0, and
 * its shift sideways, in strands.
 */
export function placeOf(item: Drawn, now: number): [x: number, y: number, sx: number, sy: number] {
  const { path, shifts } = item;
  const { leg, begin, end } = legAt(item, now);
  const b = Math.min(leg + 1, path.length / 2 - 1);
  const t = end > begin ? Math.min(1, Math.max(0, (now - begin) / (end - begin))) : now >= end ? 1 : 0;
  const mix = (list: number[], k: number) => list[leg * 2 + k] + (list[b * 2 + k] - list[leg * 2 + k]) * t;
  return [mix(path, 0), mix(path, 1), shifts ? mix(shifts, 0) : 0, shifts ? mix(shifts, 1) : 0];
}

/**
 * Whether vehicles ride their corridor's middle rather than their own
 * strands: the speed view draws each corridor as one line.
 */
let collapsed = false;
export function collapseVehicleStrands(on: boolean) {
  collapsed = on;
}

/** How far apart a vehicle's strands are at a zoom, in CSS pixels. */
export const spacingAt = (item: Drawn, zoom: number) =>
  item.strands && !collapsed ? ladderAt(transitStrandSpacing(item.strands), zoom) : 0;

/**
 * Where a vehicle is drawn at `now`, in world pixels at zoom 0: shifted
 * onto its strand as the map spaces them at `zoom`.
 */
export function positionOf(item: Drawn, now: number, zoom: number): [number, number] {
  const [x, y, sx, sy] = placeOf(item, now);
  const k = spacingAt(item, zoom) / 2 ** zoom;
  return [x + sx * k, y + sy * k];
}

/** Where a vehicle ends up, as `positionOf`. */
export function endOf(item: Drawn, zoom: number): [number, number] {
  const { path, shifts } = item;
  const i = path.length - 2;
  const k = shifts ? spacingAt(item, zoom) / 2 ** zoom : 0;
  return [path[i] + (shifts ? shifts[i] * k : 0), path[i + 1] + (shifts ? shifts[i + 1] * k : 0)];
}
