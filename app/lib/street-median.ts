/**
 * The two ways of a road mapped as a line each: how far apart their asphalt
 * lies along them. Where a fast road's ways would touch or overlap, as
 * OpenStreetMap's lines and our guessed widths often have it, each is moved
 * out a little, so there's room for the median and its guard rail that such
 * a road has. Used by street-net.ts. Pure.
 */
import { type W, lengthOf, placeAt, rightOf } from "./street-line";
import type { StreetLine } from "./street-geometry";

/** How far apart the two ways' asphalt is at places along one of them, in metres; none where the other isn't there. */
export type Apart = { at: number; gap?: number }[];
/** How far to its right a road is moved at each of those places. */
export type Moved = { at: number; by: number }[];

/** How far apart the places are, how broad a fast road's median is at least, and how far each way is moved for it at most, in metres. */
const [step, leastMedian, farthest] = [5, 1.2, 2.2];

/** The gap at each few metres along a line, from its asphalt's edge on the other way's side; `gapAt` tells it. */
export function apartAlong(line: StreetLine, kerbAt: (at: number) => number, gapAt: (kerb: W, dir: W) => number | undefined): Apart {
  const count = Math.max(1, Math.ceil(lengthOf(line) / step));
  return Array.from({ length: count + 1 }, (_, k) => {
    const at = (lengthOf(line) * k) / count;
    const { at: here, dir } = placeAt(line, at);
    const right = rightOf(dir);
    const kerb = kerbAt(at) * line.perMetre;
    return { at, gap: gapAt([here[0] + right[0] * kerb, here[1] + right[1] * kerb], dir) };
  });
}

/** Over how many metres it's moved out from where it parts from the other way, in the road they're one in. */
const opening = 24;
/** How far each place of a fast road is moved out from the other way (`side`: 1 where that's to its right), evened out but at its ends, where the next way of it is moved as far; from nothing at an end where the two part (`parts`). */
export function movedOut(apart: Apart, side: 1 | -1, parts: readonly [start: boolean, end: boolean] = [false, false]): Moved | undefined {
  const by = apart.map(({ gap }) => (gap === undefined ? 0 : Math.max(0, Math.min(farthest, (leastMedian - gap) / 2))));
  if (!by.some((one) => one > 0.02)) return undefined;
  for (let k = 0; k < 2; k++) for (let i = 1; i < by.length - 1; i++) by[i] = (by[i - 1] + 2 * by[i] + by[i + 1]) / 4;
  const length = apart[apart.length - 1].at;
  const share = (at: number) => Math.min(1, parts[0] ? at / opening : 1, parts[1] ? (length - at) / opening : 1);
  return apart.map(({ at }, i) => ({ at, by: -side * by[i] * share(at) }));
}

/** A value told at places along a line, between two of them. */
export function between<T extends { at: number }>(told: readonly T[], at: number, value: (one: T) => number): number {
  const step = told.length > 1 ? told[1].at - told[0].at : 1;
  const i = Math.max(0, Math.min(told.length - 2, Math.floor((at - told[0].at) / step)));
  const [a, b] = [told[i], told[i + 1] ?? told[i]];
  const t = Math.max(0, Math.min(1, (at - a.at) / (b.at - a.at || 1)));
  return value(a) + (value(b) - value(a)) * t;
}
