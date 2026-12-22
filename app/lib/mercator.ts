/**
 * Where a place lies on the map's world, 256 pixels wide at zoom 0
 * (spherical Mercator). In a file of its own as the page places the view it
 * opens on before the map's code is in (gl-map/ahead.ts).
 */
import type { Point } from "./data";

const maxLatitude = 85.0511287798;

/** A point in world pixels at zoom 0. */
export function worldOf(point: Point): [x: number, y: number] {
  const s = Math.sin((Math.max(-maxLatitude, Math.min(maxLatitude, point[0])) * Math.PI) / 180);
  return [((point[1] + 180) / 360) * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256];
}

/** The point at a place in world pixels at zoom 0. */
export function pointOf([x, y]: readonly [x: number, y: number]): Point {
  const n = Math.PI - (2 * Math.PI * y) / 256;
  return [(180 / Math.PI) * Math.atan(Math.sinh(n)), (x / 256) * 360 - 180];
}

/** How far apart two places are, in metres, where they're close. */
export function metresApart(a: Point, b: Point) {
  const [[ax, ay], [bx, by]] = [worldOf(a), worldOf(b)];
  return (Math.hypot(ax - bx, ay - by) * 40_075_016.686 * Math.cos((a[0] * Math.PI) / 180)) / 256;
}
