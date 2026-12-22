/**
 * Whether lines on the map lie in a view, and whether they run along a
 * street laid out in it: what tells Gatebilde that nothing is planned where
 * it looks, and which other projects' lines would lie over a street's lanes.
 * Pure, in world pixels as street-line.ts is.
 */
import type { Point } from "./data";
import { type GroundLine, type W, distinct, groundLine, heading, nearest } from "./street-line";

/** West, north, east and south, in world pixels. */
type Box = readonly [number, number, number, number];

/** The part of a segment inside a box, as shares of it; none where it passes outside. */
function inside([ax, ay]: W, [bx, by]: W, [west, north, east, south]: Box): [from: number, to: number] | undefined {
  let [from, to] = [0, 1];
  for (const [step, room] of [
    [ax - bx, ax - west],
    [bx - ax, east - ax],
    [ay - by, ay - north],
    [by - ay, south - ay],
  ]) {
    if (step === 0) {
      if (room < 0) return undefined;
    } else if (step < 0) from = Math.max(from, room / step);
    else to = Math.min(to, room / step);
  }
  return from <= to ? [from, to] : undefined;
}

/** Whether a line passes through a box, or a lone point lies in it. */
export const meetsBox = (points: readonly W[], box: Box) =>
  points.length === 1 ? Boolean(inside(points[0], points[0], box)) : points.some((point, i) => i > 0 && inside(points[i - 1], point, box));

/** How far off a street's middle a line still lies over it, in metres, and how much of what shows of the line must. */
const over = 10;
const most = 0.7;
const step = 6;
/** Whether what a box shows of a line runs along one of some streets, for most of it. */
export function runsAlong(line: GroundLine, streets: readonly GroundLine[], box: Box) {
  let [along, all] = [0, 0];
  for (let i = 1; i < line.points.length; i++) {
    const [a, b] = [line.points[i - 1], line.points[i]];
    const share = inside(a, b, box);
    if (!share) continue;
    const length = (share[1] - share[0]) * (line.at[i] - line.at[i - 1]);
    const [dx, dy] = heading(a, b);
    const count = Math.max(1, Math.round(length / step));
    for (let k = 0; k < count; k++) {
      const t = share[0] + ((share[1] - share[0]) * (k + 0.5)) / count;
      const at: W = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      all += length / count;
      if (
        streets.some((street) => {
          const foot = nearest(street, at);
          return foot.distance <= over && foot.beyond <= 0 && Math.abs(foot.dir[0] * dx + foot.dir[1] * dy) > 0.8;
        })
      )
        along += length / count;
    }
  }
  return all > 0 && along / all >= most;
}

const grounds = new WeakMap<readonly Point[], GroundLine>();
/** A project's line on the ground, worked out once. */
export function groundOf(geometry: readonly Point[]) {
  const known = grounds.get(geometry);
  if (known) return known;
  const made = groundLine(distinct(geometry));
  grounds.set(geometry, made);
  return made;
}
