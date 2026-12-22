/**
 * Roads a plan takes the place of, for the map to leave their number plates
 * out where they ran (gl-map/plates.ts): apart from what works out which
 * they are (street-replaced.ts), which brings all that lays out a street.
 */
import type { W } from "./street-line";

/** The number of a road a plan takes the place of, the plan's line in world pixels, and how far off it the road is gone, in them: from where it's no longer the planned one's to where it's another. */
export type GoneRoad = { number: string; line: readonly W[]; from: number; to: number };
/** Whether a road with these numbers is gone at a place. */
export function isGone(ref: string, [x, y]: W, roads: readonly GoneRoad[]) {
  let gone = false;
  for (const { number, line, from, to } of roads) {
    if (!hasNumber(ref, number)) continue;
    const off = line.reduce((least, [ax, ay], i) => {
      const [bx, by] = line[Math.max(0, i - 1)];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      return Math.min(least, Math.hypot(ax + dx * t - x, ay + dy * t - y));
    }, Infinity);
    if (off < from) return false;
    gone ||= off < to;
  }
  return gone;
}
/** How far off the plan's line a plate of its road still stands for it, in metres. */
export const onPlan = 20;
/** Whether a road's numbers, as OpenStreetMap has them (`E 6;47`), hold one. */
export const hasNumber = (ref: string | undefined, number: string) => (ref ?? "").split(";").some((one) => one.replace(/\s/g, "") === number);
