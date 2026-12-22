/**
 * How big the live vehicles are, how they lie, and where their line codes
 * go, at a zoom: what draws them (gl-map/transit/vehicles.ts) and what finds
 * the one under the pointer (transit-vehicles.ts) go by the same.
 */
import { ladderAt, type TransitLadder } from "../lib/transit";
import { type Drawn, positionOf, type Stance, stance, stanceAt } from "./transit-vehicle-glide";

/** Buses show from this zoom. */
export const busZoom = 13;
/** Line codes show beside vehicles from this zoom, beside buses from the next. */
export const codeZoom = 15;
const busCodeZoom = 16;

/**
 * Each kind as it's drawn from above, in CSS pixels by zoom: half its width
 * and half its length, not to scale, but in proportion: a train is the
 * longest, then a metro, a tram; a boat is broad; a bus far out is a dot,
 * and a body from where its streets can be told apart. The number is its
 * kind's in the shaders.
 */
const kinds = {
  rail: { at: 0, wide: [[6, 1.7], [9, 2], [12, 2.6], [14, 3.7], [16, 4.8], [18, 6.6]], long: [[6, 3.2], [9, 4.2], [12, 6.2], [13, 9], [14.2, 18], [16, 28], [18, 44]], rim: [[6, 0.9], [12, 1.2], [14, 1.6], [16, 1.8]] },
  metro: { at: 1, wide: [[12, 2.5], [14, 3.5], [16, 4.6], [18, 6.2]], long: [[12, 5.2], [13, 7.2], [14.2, 13], [16, 20], [18, 32]], rim: [[12, 1.1], [14, 1.6], [16, 1.8]] },
  tram: { at: 2, wide: [[12, 2.1], [14, 3.1], [16, 4], [18, 5.4]], long: [[12, 3.9], [13, 5.3], [14.2, 9], [16, 14], [18, 22]], rim: [[12, 1], [14, 1.4], [16, 1.6]] },
  ferry: { at: 3, wide: [[12, 3.2], [14, 4.1], [16, 5.8], [18, 8.5]], long: [[12, 6.4], [14, 9], [16, 14], [18, 22]], rim: [[12, 1.1], [16, 1.5]] },
  cable: { at: 4, wide: [[12, 2.6], [16, 4]], long: [[12, 4], [16, 7]], rim: [[12, 1.1], [16, 1.5]] },
  bus: { at: 5, wide: [[13, 1.8], [14, 2.2], [15, 2.7], [16, 3.4], [18, 5]], long: [[13, 1.8], [13.5, 2.4], [14, 4.2], [15, 5.8], [16, 7.8], [18, 12.5]], rim: [[13, 0.8], [16, 1.3]] },
} satisfies Record<Drawn["kind"], { at: number; wide: TransitLadder; long: TransitLadder; rim: TransitLadder }>;
export const kindAt = (kind: Drawn["kind"]) => kinds[kind].at;
/** Every kind's measures at a zoom, in the shaders' order: half its width, half its length, its rim, and whether it shows. */
export const kindsAt = (zoom: number) =>
  Object.values(kinds)
    .sort((a, b) => a.at - b.at)
    .flatMap((kind) => [ladderAt(kind.wide, zoom), ladderAt(kind.long, zoom), ladderAt(kind.rim, zoom), kind === kinds.bus && zoom < busZoom ? 0 : 1]);
export const shows = (item: Drawn, zoom: number) => !item.bus || zoom >= busZoom;

/** One whose heading isn't known, off any track, is a disc, this much wider than a body. */
export const discOf = 1.15;
/** Half a vehicle's width and half its length at a zoom. */
export function sizeOf({ kind, bearing, track }: Drawn, zoom: number): [number, number] {
  const wide = ladderAt(kinds[kind].wide, zoom);
  return bearing === null && !track ? [wide * discOf, wide * discOf] : [wide, ladderAt(kinds[kind].long, zoom)];
}
/** Half its length in world pixels, which its track is bent over. */
const reachOf = (item: Drawn, zoom: number) => ladderAt(kinds[item.kind].long, zoom) / 2 ** zoom;

/**
 * How much of its shape what runs on rails has at a zoom, 0 to 1: further
 * out it's a short straight dash, round at both ends, and comes to bend with
 * its track, and to have a nose, as it's long enough for either to be seen.
 */
export const shapeAt = (zoom: number) => Math.max(0, Math.min(1, (zoom - 13.2) / 1));
const bent = (lies: Stance, zoom: number): Stance => ({ ...lies, bow: lies.bow * shapeAt(zoom) });
/** How it lies as it sets off on a leg and as it comes to its end; null where that isn't known. */
export function liesOn(item: Drawn, leg: number, zoom: number): [Stance, Stance] | null {
  const lies = stance(item, leg, reachOf(item, zoom));
  return lies && [bent(lies[0], zoom), bent(lies[1], zoom)];
}
/** How it lies at `now`. */
export function liesAt(item: Drawn, now: number, zoom: number): Stance | null {
  const lies = stanceAt(item, now, reachOf(item, zoom));
  return lies && bent(lies, zoom);
}

/** A view: its zoom (the world 256 wide at 0), the world pixels at its top-left corner, and its size. */
export type VehicleView = { zoom: number; left: number; top: number; width: number; height: number };

/** A line code beside its vehicle: its left edge and its middle's height in the view, and its width. */
export type VehicleCode = { item: Drawn; x: number; y: number; width: number };
/**
 * The line codes to show, close in where few fit: the topmost vehicles'
 * first (the last given), leaving out any that would overlap another as
 * they pass each other. `widthOf` a code's chip.
 */
export function codesIn(items: readonly Drawn[], now: number, { zoom, left, top, width, height }: VehicleView, widthOf: (code: string) => number): VehicleCode[] {
  if (zoom < codeZoom) return [];
  const codes: VehicleCode[] = [];
  const scale = 2 ** zoom;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!item.code || item.faded || (item.bus && zoom < busCodeZoom)) continue;
    const [wx, wy] = positionOf(item, now, zoom);
    const [mx, y] = [wx * scale - left, wy * scale - top];
    if (mx < -80 || y < -20 || mx > width + 40 || y > height + 20) continue;
    // Clear of the vehicle, however it's turned.
    const [wide, long] = sizeOf(item, zoom);
    const x = mx + Math.abs(Math.sin(((liesAt(item, now, zoom)?.facing ?? 0) * Math.PI) / 180)) * (long - wide) + wide + 4.5;
    const code = { item, x, y, width: widthOf(item.code) };
    if (codes.every((other) => other.x > code.x + code.width + 6 || code.x > other.x + other.width + 6 || Math.abs(other.y - y) > 20)) codes.push(code);
  }
  return codes;
}
