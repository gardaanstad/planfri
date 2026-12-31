/**
 * The ground round a place in metres, east and south of it (y grows downward,
 * as in street-line.ts, whose lines then have a metre for a world pixel): what
 * stamps (stamps.ts) and recipes (recipe.ts) are worked out on. Pure.
 */
import type { Point } from "../data";
import { type GroundLine, type W, lengthOf, metresPerWorld, nearest, normals, placeAt, pointOf, slice, worldOf } from "../street-line";
import { placeOf } from "./model";

export type Ground = { to: (point: Point) => W; from: (at: W) => Point };
export function groundAt(origin: Point): Ground {
  const [x0, y0] = worldOf(origin);
  const metres = metresPerWorld(origin[0]);
  return {
    to(point) {
      const [x, y] = worldOf(point);
      return [(x - x0) * metres, (y - y0) * metres];
    },
    from: ([x, y]) => placeOf(pointOf([x0 + x / metres, y0 + y / metres])),
  };
}

export const between = (a: W, b: W) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The way a bearing points. */
export const wayOf = (bearing: number): W => [Math.sin((bearing * Math.PI) / 180), -Math.cos((bearing * Math.PI) / 180)];
export const moved = ([x, y]: W, [dx, dy]: W, by: number): W => [x + dx * by, y + dy * by];

/** Places in metres as a line, those on the one before them left out. */
export function runOf(places: readonly W[]): GroundLine {
  const points = places.filter((at, i) => !i || between(at, places[i - 1]) > 0.01);
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + between(points[i], points[i - 1]));
  return { points, at, perMetre: 1 };
}
/** A line laid to the right of another, as far as `by` says where it is along it. */
export function beside(run: GroundLine, by: (along: number) => number): W[] {
  const out = normals(run.points);
  return run.points.map((at, i) => moved(at, out[i].n, by(run.at[i]) * out[i].scale));
}
/** The stretch of a line between two distances along it, the way they're given: back along it where the first is the farther. */
export function stretchOf(run: GroundLine, from: number, to: number): GroundLine | undefined {
  const [low, high] = [Math.max(0, Math.min(from, to)), Math.min(lengthOf(run), Math.max(from, to))];
  const piece = slice(run, low, high);
  return piece && runOf(from > to ? [...piece.points].reverse() : piece.points);
}
/** A line with a point where another place lies on it, within `most` metres: that place itself, for what ends there to meet it. The same line where it has it already, none where it lies off it. */
export function pointedAt(points: readonly W[], place: W, most = 0.3): W[] | undefined {
  if (points.some((at) => between(at, place) < 0.06)) return [...points];
  const run = runOf(points);
  const { distance, along, beyond } = nearest(run, place);
  if (distance > most || beyond > most) return undefined;
  const i = run.at.findIndex((at) => at > along);
  return i < 1 ? undefined : [...run.points.slice(0, i), place, ...run.points.slice(i)];
}
/** Where two lines cross, or come nearest within `most` metres of each other: on the first, nearest `to` of several. */
export function crossingOf(a: GroundLine, b: GroundLine, most: number, to?: W): W | undefined {
  const found: { at: W; off: number }[] = [];
  for (let i = 0; i < a.points.length - 1; i++)
    for (let k = 0; k < b.points.length - 1; k++) {
      const at = segmentsMeet(a.points[i], a.points[i + 1], b.points[k], b.points[k + 1]);
      if (at) found.push({ at, off: 0 });
    }
  if (!found.length) {
    for (const end of [b.points[0], b.points[b.points.length - 1]]) {
      const { foot, distance } = nearest(a, end);
      if (distance <= most) found.push({ at: foot, off: distance });
    }
    for (const end of [a.points[0], a.points[a.points.length - 1]]) {
      const { distance } = nearest(b, end);
      if (distance <= most) found.push({ at: end, off: distance });
    }
  }
  return found.sort((x, y) => (to ? between(x.at, to) - between(y.at, to) : x.off - y.off))[0]?.at;
}
export function segmentsMeet([ax, ay]: W, [bx, by]: W, [cx, cy]: W, [dx, dy]: W): W | undefined {
  const across = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (Math.abs(across) < 1e-9) return undefined;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / across;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / across;
  return t < 0 || t > 1 || u < 0 || u > 1 ? undefined : [ax + (bx - ax) * t, ay + (by - ay) * t];
}
/** How far along a line it first gets this far from a place, none where it never does. */
export function outOf(run: GroundLine, from: W, radius: number, start = 0): number | undefined {
  const length = lengthOf(run);
  const inside = (along: number) => between(placeAt(run, along).at, from) < radius;
  for (let along = start; along < length; along += 1) {
    if (inside(along) === inside(Math.min(length, along + 1))) continue;
    let [low, high] = [along, Math.min(length, along + 1)];
    const first = inside(low);
    while (high - low > 0.005) {
      const middle = (low + high) / 2;
      if (inside(middle) === first) low = middle;
      else high = middle;
    }
    return high;
  }
  return undefined;
}
