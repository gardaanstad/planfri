/**
 * How a live vehicle glides: along a way of one or more legs (the track
 * round a curve, see transit-snap.ts) at an even speed, on its own strand
 * of its line, shifted sideways as far as the strands are spaced at the
 * map's zoom, and lies along its track, bent as that is.
 */
import { ladderAt, type TransitMode, transitStrandSpacing } from "../lib/transit";
import { bearingOf } from "../lib/transit-snap";

/** The track under a vehicle and on from it, both ways. */
export type Track = {
  /** World pixels at zoom 0, x, y pairs. */
  points: number[];
  /** How far along it the vehicle ends up, in world pixels. */
  to: number;
  /** Whether it glides there along it, or from off it. */
  along: boolean;
  /** 1 facing the way the points go, -1 the other way, 0 not known. */
  way: 1 | -1 | 0;
};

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
  /** Degrees clockwise from north, if known: which way it faces, where it has no track to lie along. */
  bearing: number | null;
  /** The track it's on, which it lies along; null for a bus, or one off any. */
  track: Track | null;
  /** What it is, which it's drawn as; buses lie under the rest and show closer in. */
  kind: TransitMode | "bus";
  bus: boolean;
  /** `#rrggbb`, and the ink its code is written in on it. */
  color: string;
  ink: string;
  code: string;
  faded: boolean;
  open: boolean;
  /** The pointer is on it. */
  pointed: boolean;
};

/**
 * A way with places added near each end of its longer legs, at each of
 * `rooms` (world pixels) from it: between two places a vehicle turns evenly,
 * and on a long straight it's to turn only as it comes to the bend.
 */
export function eased(path: number[], shifts: number[] | null, rooms: number[]): { path: number[]; shifts: number[] | null } {
  const last = path.length / 2 - 1;
  if (last < 1) return { path, shifts };
  const points = path.slice(0, 2);
  const sides = shifts && shifts.slice(0, 2);
  for (let leg = 0; leg < last; leg++) {
    const put = (t: number) => {
      const at = (list: number[], k: number) => list[leg * 2 + k] + (list[leg * 2 + 2 + k] - list[leg * 2 + k]) * t;
      points.push(at(path, 0), at(path, 1));
      if (shifts) sides!.push(at(shifts, 0), at(shifts, 1));
    };
    const length = Math.hypot(path[leg * 2 + 2] - path[leg * 2], path[leg * 2 + 3] - path[leg * 2 + 1]);
    const near = rooms.filter((room) => room < length * 0.45).map((room) => room / length);
    for (const t of near) put(t);
    for (const t of near.toReversed()) put(1 - t);
    put(1);
  }
  return { path: points, shifts: sides };
}

/** From one heading to another the short way, in degrees: -180 to 180. */
const shortTurn = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/** How a vehicle lies: which way it faces, in degrees, and how far to its right its track has turned by its ends, in world pixels. */
export type Stance = { facing: number; bow: number };

/** The place `at` along a line of points, straight on past its ends. */
function pointAlong(points: number[], at: number): [number, number] {
  const along = lengthsOf(points);
  let low = 0;
  let high = along.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (along[mid] <= at) low = mid;
    else high = mid;
  }
  const t = (at - along[low]) / (along[high] - along[low] || 1);
  return [points[low * 2] + (points[high * 2] - points[low * 2]) * t, points[low * 2 + 1] + (points[high * 2 + 1] - points[low * 2 + 1]) * t];
}
/** A bend is drawn no deeper than this much of half a vehicle's length. */
const deepest = 0.4;
/** How far back it looks for the way its track comes to a place, as much of half its length. */
const hair = 0.04;
/** How one `half` as long lies with its middle `at` along its track, its ends on the track too. */
function lying({ points, way }: Track, at: number, half: number): Stance {
  const place = pointAlong(points, at);
  const facing = (dx: number, dy: number) => (way < 0 ? bearingOf(-dx, -dy) : bearingOf(dx, dy));
  // Where the track doubles back under it (a line drawn in to a stop and out
  // again), the way between its ends is across it: taken shorter, it isn't.
  for (const reach of [half, half / 2]) {
    const [a, b] = [pointAlong(points, at - reach), pointAlong(points, at + reach)];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const length = Math.hypot(dx, dy);
    if (length < reach * 1.2) continue;
    // From its middle to halfway between its ends, across; drawn straight where that's not at its own.
    const aside = reach < half ? 0 : (((a[0] + b[0]) / 2 - place[0]) * -dy + ((a[1] + b[1]) / 2 - place[1]) * dx) / length;
    const bow = Math.max(-deepest * half, Math.min(deepest * half, aside));
    return { facing: facing(dx, dy), bow: way < 0 ? -bow : bow };
  }
  // At the very turn: as the track comes to it.
  const before = pointAlong(points, at - half * hair);
  return { facing: facing(place[0] - before[0], place[1] - before[1]), bow: 0 };
}

/** How a vehicle `half` as long as it's drawn, in world pixels, lies as it sets off on a leg and as it comes to its end; null where that isn't known. */
export function stance(item: Drawn, leg: number, half: number): [Stance, Stance] | null {
  const { track, bearing, path } = item;
  if (!track) return bearing === null ? null : [{ facing: bearing, bow: 0 }, { facing: bearing, bow: 0 }];
  const along = lengthsOf(path);
  const last = along.length - 1;
  const at = (i: number) => (track.along ? track.to - along[last] + along[Math.min(i, last)] : track.to);
  // A hair in from the leg's ends, where the track may turn sharply.
  const inside = Math.min((at(leg + 1) - at(leg)) / 2, half * hair * 1.5);
  const from = lying(track, at(leg) + inside, half);
  const to = lying(track, at(leg + 1) - inside, half);
  return [from, { ...to, facing: from.facing + shortTurn(from.facing, to.facing) }];
}
/** How it lies at `now`. */
export function stanceAt(item: Drawn, now: number, half: number): Stance | null {
  const { leg, begin, end } = legAt(item, now);
  const way = stance(item, leg, half);
  if (!way) return null;
  const t = end > begin ? Math.min(1, Math.max(0, (now - begin) / (end - begin))) : 1;
  const mix = (key: keyof Stance) => way[0][key] + (way[1][key] - way[0][key]) * t;
  return { facing: mix("facing"), bow: mix("bow") };
}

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
