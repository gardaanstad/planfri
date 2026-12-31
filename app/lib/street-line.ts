/**
 * Lines on the ground and places along them, for streets (street-geometry.ts,
 * street-cut.ts, the section's editor): in world pixels at zoom 0, the maps'
 * own coordinates (the world 256 wide, y down), with distances in metres.
 * `right` is to the right walking along the line, as seen on a map with north
 * up. Pure, without the maps, so specs and the server can use it.
 */
import type { Point } from "./data";

export type W = [number, number];

/** Metres to a world pixel at a latitude. */
export const metresPerWorld = (lat: number) => (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / 256;
export function worldOf([lat, lng]: Point): W {
  const s = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180);
  return [((lng + 180) / 360) * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256];
}
export function pointOf([x, y]: W): Point {
  const n = Math.PI - (2 * Math.PI * y) / 256;
  return [(180 / Math.PI) * Math.atan(Math.sinh(n)), (x / 256) * 360 - 180];
}

/** A line, its points and how far along it each lies, in metres. */
export type Run = { points: W[]; at: number[] };
/** A run with its scale: world pixels to a metre where it lies. */
export type GroundLine = Run & { perMetre: number };

/** A line's points with those on the one before them left out: they head nowhere. */
export const distinct = (line: readonly Point[]) => line.filter((point, i) => !i || point[0] !== line[i - 1][0] || point[1] !== line[i - 1][1]);

/** A line of distinct `[lat, lng]` points as a run on the ground. */
export function groundLine(line: readonly Point[]): GroundLine {
  const points = line.map(worldOf);
  const perMetre = 1 / metresPerWorld(line[Math.floor(line.length / 2)]?.[0] ?? 0);
  const at = [0];
  for (let i = 1; i < points.length; i++)
    at.push(at[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]) / perMetre);
  return { points, at, perMetre };
}
export const lengthOf = (run: Run) => run.at[run.at.length - 1] ?? 0;

/** What's left of a way a plan has cut has a number from here on, above all of OpenStreetMap's (map-drawing/joining.ts). */
export const cutWays = 1e10;

/** The direction from `a` to `b`, a unit vector. */
export function heading(a: W, b: W): W {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  // Not Math.hypot, some ten times slower, here where most of it's asked.
  const length = Math.sqrt(dx * dx + dy * dy) || 1;
  return [dx / length, dy / length];
}
/** The direction to the right of `dir` (y grows downward). */
export const rightOf = ([x, y]: W): W => [-y, x];

/** A direction as a bearing, in degrees clockwise from north. */
export const bearingOf = ([x, y]: W) => ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
/** How far apart two bearings are, 0–180 degrees. */
export const bearingsApart = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
/** Whether two bearings look opposite ways rather than the same. */
export const opposed = (a: number, b: number) => bearingsApart(a, b) > 90;

/** The first of a run's segments that ends at a distance along it or past it; its last, where none does. Halved in on: a long road is asked for each of its dashes. */
function segmentAt({ at }: Run, distance: number) {
  let [low, high] = [0, Math.max(0, at.length - 2)];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (at[middle + 1] < distance) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The place a distance along a run, and the way it heads there; its ends past them. */
export function placeAt(run: Run, distance: number): { at: W; dir: W } {
  const { points, at } = run;
  const i = segmentAt(run, distance);
  const a = points[i];
  const b = points[i + 1] ?? a;
  const t = Math.max(0, Math.min(1, (distance - at[i]) / ((at[i + 1] ?? at[i]) - at[i] || 1)));
  return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: heading(a, b) };
}

/** The place on a line nearest a point. Distances are in metres. */
export type Nearest = {
  foot: W;
  /** The way the line heads there. */
  dir: W;
  /** How far along the line. */
  along: number;
  distance: number;
  /** How far to the line's right the point lies; to its left negative. */
  offset: number;
  /** How far past the line's end it lies, where it's past one. */
  beyond: number;
};
export function nearest(line: GroundLine, at: W): Nearest {
  const { points, perMetre } = line;
  let best = Infinity;
  let index = 0;
  let share = 0;
  let raw = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const dx = points[i + 1][0] - a[0];
    const dy = points[i + 1][1] - a[1];
    const span = dx * dx + dy * dy;
    const along = span ? ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / span : 0;
    const t = along < 0 ? 0 : along > 1 ? 1 : along;
    const [x, y] = [at[0] - a[0] - dx * t, at[1] - a[1] - dy * t];
    const distance = Math.sqrt(x * x + y * y);
    if (distance < best) {
      best = distance;
      index = i;
      share = t;
      raw = along;
    }
  }
  const a = points[index];
  const b = points[index + 1] ?? a;
  const dir = heading(a, b);
  const right = rightOf(dir);
  const foot: W = [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
  const span = (line.at[index + 1] ?? line.at[index]) - line.at[index];
  const past = (index === 0 && raw < 0) || (index === points.length - 2 && raw > 1);
  return {
    foot,
    dir,
    along: line.at[index] + span * share,
    distance: best / perMetre,
    offset: ((at[0] - foot[0]) * right[0] + (at[1] - foot[1]) * right[1]) / perMetre,
    beyond: past ? (raw < 0 ? -raw : raw - 1) * span : 0,
  };
}

/** Two places this near each other along a run, in metres, are one: from the one to the other it heads nowhere. */
const samePlace = 1e-4;
/** The run between two distances along it, cut where they fall. */
export function slice(run: Run, from: number, to: number): Run | undefined {
  const { points, at } = run;
  if (to - from < 0.05 || points.length < 2) return undefined;
  const out: W[] = [];
  const outAt: number[] = [];
  const lerp = (i: number, d: number): W => {
    const span = at[i + 1] - at[i] || 1;
    const t = Math.min(1, Math.max(0, (d - at[i]) / span));
    return [points[i][0] + (points[i + 1][0] - points[i][0]) * t, points[i][1] + (points[i + 1][1] - points[i][1]) * t];
  };
  for (let i = segmentAt(run, from); i < points.length - 1 && at[i] < to - samePlace; i++) {
    if (at[i + 1] <= from + samePlace) continue;
    if (!out.length) {
      out.push(at[i] >= from - samePlace ? points[i] : lerp(i, from));
      outAt.push(Math.max(at[i], from));
    }
    if (at[i + 1] <= to + samePlace) {
      out.push(points[i + 1]);
      outAt.push(at[i + 1]);
    } else {
      out.push(lerp(i, to));
      outAt.push(to);
      break;
    }
  }
  return out.length >= 2 ? { points: out, at: outAt } : undefined;
}

/** A run with a place put in at each of some distances along it. */
export function denser(run: Run, places: readonly number[]): Run {
  const out: Run = { points: [run.points[0]], at: [run.at[0]] };
  const stops = [...places].sort((a, b) => a - b);
  for (let i = 1; i < run.points.length; i++) {
    for (const stop of stops) {
      // Nor twice at one place: a line's way there is told by the two beside it.
      if (stop <= Math.max(run.at[i - 1], out.at[out.at.length - 1]) + 0.1 || stop >= run.at[i] - 0.1) continue;
      out.points.push(placeAt(run, stop).at);
      out.at.push(stop);
    }
    out.points.push(run.points[i]);
    out.at.push(run.at[i]);
  }
  return out;
}

/** A stretch along a run, from one distance to another. */
export type Stretch = [from: number, to: number];

/** The stretches of something this long where it's so, asked every `step` metres and where it changes found to within `fine`. */
export function stretchesWhere(length: number, step: number, fine: number, so: (at: number) => boolean): Stretch[] {
  const out: Stretch[] = [];
  const count = Math.max(1, Math.ceil(length / step));
  let before = so(0);
  let start = 0;
  for (let k = 1; k <= count; k++) {
    let [from, to] = [(length * (k - 1)) / count, (length * k) / count];
    const now = so(to);
    if (now === before) continue;
    while (to - from > fine) {
      const middle = (from + to) / 2;
      if (so(middle) === before) from = middle;
      else to = middle;
    }
    if (now) start = (from + to) / 2;
    else out.push([start, (from + to) / 2]);
    before = now;
  }
  if (before) out.push([start, length]);
  return out;
}
/** Stretches in order, those with less than `scrap` between them made one. */
export function bridged(stretches: readonly Stretch[], scrap: number): Stretch[] {
  const joined: Stretch[] = [];
  for (const [from, to] of [...stretches].sort((a, b) => a[0] - b[0])) {
    const last = joined.at(-1);
    if (last && from - last[1] < scrap) last[1] = Math.max(last[1], to);
    else joined.push([from, to]);
  }
  return joined;
}

/** The stretches of a run outside every gap. */
export function outside(run: Run, gaps: readonly Stretch[]): Stretch[] {
  const kept: Stretch[] = [];
  let start = run.at[0];
  const end = lengthOf(run);
  for (const [from, to] of [...gaps].sort((a, b) => a[0] - b[0])) {
    if (to <= start || from >= end) continue;
    if (from > start) kept.push([start, from]);
    start = Math.max(start, to);
  }
  if (start < end) kept.push([start, end]);
  return kept;
}

/**
 * A line with its bends rounded, no further than `most` metres off where
 * they turn, over `longest` to each side; those of its points that are
 * `kept` stay as they are. Points lie closer in `zones`, where what's laid
 * along it is led aside, `fine` metres apart, and in a bend `turn` radians
 * from one to the next. Distances along it are the given line's own, whatever a bend's rounding saves.
 */
export function smoothed(line: GroundLine, most: number, kept: (index: number) => boolean = () => false, zones: readonly Stretch[] = [], fine = 1.5, longest = 16, turn = 0.16): Run {
  const points: W[] = [line.points[0]];
  const at = [line.at[0]];
  const last = line.points.length - 1;
  for (let i = 1; i < last; i++) {
    const [before, here, after] = [line.points[i - 1], line.points[i], line.points[i + 1]];
    const [into, out] = [heading(before, here), heading(here, after)];
    const straight = into[0] * out[0] + into[1] * out[1];
    // Less than 3 degrees isn't seen, but along a broad road's edge half a one is.
    if (straight > (turn < 0.1 ? 0.99996 : 0.9986) || kept(i)) {
      points.push(here);
      at.push(line.at[i]);
      continue;
    }
    const half = Math.sqrt((1 - straight) / 2);
    const reach = Math.min((line.at[i] - line.at[i - 1]) * 0.48, (line.at[i + 1] - line.at[i]) * 0.48, (2 * most) / half, longest);
    const steps = Math.max(2, Math.min(turn < 0.1 ? 32 : 8, Math.ceil(Math.acos(Math.max(-1, straight)) / turn)));
    const by = reach * line.perMetre;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const [a, b] = [(1 - t) * (1 - t) * by, t * t * by];
      points.push([here[0] - into[0] * a + out[0] * b, here[1] - into[1] * a + out[1] * b]);
      at.push(line.at[i] + (2 * t - 1) * reach);
    }
  }
  if (last > 0) {
    points.push(line.points[last]);
    at.push(line.at[last]);
  }
  const stops = zones.flatMap(([from, to]) => Array.from({ length: Math.ceil((to - from) / fine) + 1 }, (_, k) => Math.min(to, from + k * fine))).sort((a, b) => a - b);
  if (!stops.length) return { points, at };
  const run: Run = { points: [points[0]], at: [at[0]] };
  let next = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    for (; next < stops.length && stops[next] < at[i] - 0.1; next++) {
      const share = (stops[next] - at[i - 1]) / (at[i] - at[i - 1]);
      if (stops[next] <= run.at[run.at.length - 1] + 0.1) continue;
      run.points.push([a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share]);
      run.at.push(stops[next]);
    }
    run.points.push(b);
    run.at.push(at[i]);
  }
  return run;
}

/**
 * A line that goes round, drawn as the curve it is through all its points,
 * which stay where they are: `before` and `after` are where it comes from
 * and goes on to past its ends, if it does.
 */
export function curved(line: GroundLine, before?: W, after?: W): Run {
  const points = [before ?? line.points[0], ...line.points, after ?? line.points[line.points.length - 1]];
  const run: Run = { points: [line.points[0]], at: [line.at[0]] };
  for (let i = 1; i < points.length - 2; i++) {
    const [p, a, b, q] = points.slice(i - 1, i + 3);
    const span = line.at[i] - line.at[i - 1];
    // Each point's way on, by the two beside it, as long as the stretch it's for (Catmull–Rom).
    const way = (from: W, to: W): W => {
      const [x, y] = heading(from, to);
      return [x * span * line.perMetre, y * span * line.perMetre];
    };
    const [u, v] = [way(p, b), way(a, q)];
    const steps = Math.max(1, Math.min(12, Math.round(span / 1.5)));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const [h1, h2, h3, h4] = [2 * t ** 3 - 3 * t ** 2 + 1, t ** 3 - 2 * t ** 2 + t, -2 * t ** 3 + 3 * t ** 2, t ** 3 - t ** 2];
      run.points.push(k === steps ? b : [a[0] * h1 + u[0] * h2 + b[0] * h3 + v[0] * h4, a[1] * h1 + u[1] * h2 + b[1] * h3 + v[1] * h4]);
      run.at.push(line.at[i - 1] + span * t);
    }
  }
  return run;
}

/**
 * Each point's direction to the right of the line, mitred at bends: how far
 * a strip's edge a metre away lies along it. A sharp bend's mitre is cut
 * short, as a drawn street's corner is.
 */
export function normals(points: readonly W[]): { n: W; scale: number }[] {
  /** To the right of the way to the next point: from the next one's, the way it comes from. */
  let after: W | undefined;
  return points.map((point, i) => {
    const before = after;
    after = i < points.length - 1 ? rightOf(heading(point, points[i + 1])) : undefined;
    if (!before || !after) return { n: before ?? after ?? [0, 0], scale: 1 };
    const [x, y] = [before[0] + after[0], before[1] + after[1]];
    const sum = Math.sqrt(x * x + y * y);
    if (sum < 1e-6) return { n: after, scale: 1 };
    const n: W = [x / sum, y / sum];
    return { n, scale: Math.min(2.5, 1 / Math.max(n[0] * after[0] + n[1] * after[1], 1e-3)) };
  });
}

/** Each section placed on a line, in their order along it, and the stretch it holds: from where it takes over (`from`), or half way from the one before. */
export function sectionStretches<S extends { at?: Point; from?: Point }>(line: GroundLine, sections: readonly S[]): { section: S; along: number; dir: W; from: number; to: number }[] {
  const placed = sections
    .flatMap((section) => (section.at ? [{ section, ...nearest(line, worldOf(section.at)) }] : []))
    .sort((a, b) => a.along - b.along);
  const starts = placed.map(({ section, along }, i) => {
    if (!i) return 0;
    const before = placed[i - 1].along;
    const said = section.from && nearest(line, worldOf(section.from)).along;
    // Never past the cuts on either side, wherever the line's been drawn since.
    return said !== undefined && said >= before && said <= along ? said : (before + along) / 2;
  });
  return placed.map(({ section, along, dir }, i) => ({ section, along, dir, from: starts[i], to: starts[i + 1] ?? lengthOf(line) }));
}
