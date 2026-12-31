/**
 * A plan's drawing laid under a map drawing, to be traced by hand: a picture
 * whose pixels are put on the map. It lies where its own printed coordinates
 * say, where it has any, or by spots on it pinned to where they are on the
 * map: the first brings it there, the second turns and sizes it, and more
 * even out what's off. The same fit as an agent's plans get (georef.ts).
 * It's never part of the project: it stays in the browser of whoever draws
 * (components/trace-store.ts). Pure.
 */
import type { Point } from "../data";
import { type Label, type Pair, type Transform, type XY, applyTransform, fitTransform, gridPlacing, localPlane, projections, residuals, unproject } from "../georef";

/** Where a picture lies: its top left corner, its top right and its bottom left. */
export type TraceLaid = { corner: Point; right: Point; down: Point };
export type TraceSize = { width: number; height: number };
/** A spot on it, in its pixels, and where on the map that is. */
export type TracePin = { px: XY; at: Point };
/** More than enough to even out what's off. */
export const mostPins = 8;
/** How far from the project a plan may say it lies and still be taken at its word, in metres. */
const roundabout = 30_000;

/** Its pixels on a plane in metres, as it lies. */
function onPlane({ corner, right, down }: TraceLaid, { width, height }: TraceSize) {
  const plane = localPlane(corner);
  const [[rx, ry], [dx, dy]] = [plane.to(right), plane.to(down)];
  const transform: Transform = { kind: "affine", m: [rx / width, dx / height, 0, ry / width, dy / height, 0] };
  return { plane, transform };
}
const laidOn = (plane: ReturnType<typeof localPlane>, transform: Transform, { width, height }: TraceSize): TraceLaid => {
  const at = (u: XY) => plane.from(applyTransform(transform, u));
  return { corner: at([0, 0]), right: at([width, 0]), down: at([0, height]) };
};
/** Where on the map a pixel of it is. */
export function spotAt(laid: TraceLaid, size: TraceSize, px: XY): Point {
  const { plane, transform } = onPlane(laid, size);
  return plane.from(applyTransform(transform, px));
}
/** The pixel of it at a place on the map; none past its edges. */
export function pixelAt(laid: TraceLaid, size: TraceSize, at: Point): XY | undefined {
  const { plane, transform } = onPlane(laid, size);
  const [a, b, , c, d] = transform.m;
  const [[x, y], whole] = [plane.to(at), a * d - b * c];
  const px: XY = [(d * x - b * y) / whole, (a * y - c * x) / whole];
  return px[0] >= 0 && px[1] >= 0 && px[0] <= size.width && px[1] <= size.height ? px : undefined;
}
/** Its corners, round it. */
export const cornersOf = (laid: TraceLaid, size: TraceSize): Point[] => [laid.corner, laid.right, spotAt(laid, size, [size.width, size.height]), laid.down];

/** North up in the middle of what's seen, `wide` metres across. */
export function laidAt(size: TraceSize, middle: Point, wide: number): TraceLaid {
  const by = wide / size.width;
  return laidOn(localPlane(middle), { kind: "similarity", m: [by, 0, -wide / 2, 0, -by, (size.height * by) / 2] }, size);
}

/** Laid by its pins, from how it lies; and how far off each of them it's then, in metres. */
export function laidBy(laid: TraceLaid, size: TraceSize, pins: readonly TracePin[]): { laid: TraceLaid; off: number[] } {
  if (!pins.length) return { laid, off: [] };
  const { plane, transform } = onPlane(laid, size);
  const pairs = pins.map(({ px, at }): Pair => ({ u: px, x: plane.to(at) }));
  if (pins.length === 1) {
    const [{ u, x }] = pairs;
    const was = applyTransform(transform, u);
    const [a, b, e, c, d, f] = transform.m;
    return { laid: laidOn(plane, { ...transform, m: [a, b, e + x[0] - was[0], c, d, f + x[1] - was[1]] }, size), off: [0] };
  }
  const fit = fitTransform(pairs);
  // Two on the same spot fix nothing.
  if (!fit || !(Math.hypot(fit.m[0], fit.m[1]) > 1e-6)) return { laid, off: pins.map(() => 0) };
  return { laid: laidOn(plane, fit, size), off: residuals(fit, pairs) };
}

/** Laid by the coordinates it prints, of the grids they could be in the one nearest the project; none where it prints none, or lies elsewhere. */
export function laidByGrid(labels: Label[], size: TraceSize, near: Point): TraceLaid | undefined {
  const grid = gridPlacing(labels, size);
  if (!grid) return undefined;
  const plane = localPlane(near);
  const places = grid.projections.flatMap((name) => {
    const at = (u: XY) => unproject(projections[name], applyTransform(grid.transform, u));
    const away = Math.hypot(...plane.to(at([size.width / 2, size.height / 2])));
    return away < roundabout ? [{ away, laid: { corner: at([0, 0]), right: at([size.width, 0]), down: at([0, size.height]) } }] : [];
  });
  return places.sort((a, b) => a.away - b.away)[0]?.laid;
}
