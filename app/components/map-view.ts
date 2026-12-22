/**
 * The map's measures. The app speaks the zoom of 256-pixel tiles (as it
 * did while the map was Leaflet), the world 256 pixels wide at zoom 0: stored views, links (`?kart=`), `MapView`, where shapes
 * collapse to dots, snapping's and the transit layer's world pixels.
 * MapLibre's tiles are 512 pixels, its zoom one less; the map converts at
 * its edge, here. Also the plane geometry finding and framing use, in world
 * pixels at zoom 0.
 */
import type maplibregl from "maplibre-gl";
import type { Point } from "../lib/data";

export type XY = [number, number];
export type Box = [minX: number, minY: number, maxX: number, maxY: number];

const removedMaps = new WeakSet<maplibregl.Map>();
/** Keeps track of the map being removed, for `mapAlive`; once, as it's made. */
export function watchRemoval(map: maplibregl.Map) {
  map.once("remove", () => removedMaps.add(map));
}
/**
 * Whether the map is still there: once removed, it has no style, and what
 * asks it for sources or layers throws. React cleans up effects in the
 * order they were made, so the map is gone before what was added to it.
 */
export const mapAlive = (map: maplibregl.Map) => !removedMaps.has(map);

/** The furthest in a map zooms. */
export const mapMaxZoom = 19;

/** MapLibre's zoom for one of ours. */
export const glZoom = (zoom: number) => zoom - 1;
/** Our zoom, as the map stands. */
export const zoomOf = (map: maplibregl.Map) => map.getZoom() + 1;

const maxLatitude = 85.0511287798;

/** A point in world pixels at zoom 0, the world 256 wide (spherical Mercator). */
export function worldOf(point: Point): XY {
  const s = Math.sin((Math.max(-maxLatitude, Math.min(maxLatitude, point[0])) * Math.PI) / 180);
  return [((point[1] + 180) / 360) * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256];
}

/** The point at a place in world pixels at zoom 0. */
export function pointOf([x, y]: XY): Point {
  const n = Math.PI - (2 * Math.PI * y) / 256;
  return [(180 / Math.PI) * Math.atan(Math.sinh(n)), (x / 256) * 360 - 180];
}

/** The view as the map stands: its size, zoom, and its top-left corner in world pixels at that zoom. */
export type View = {
  width: number;
  height: number;
  zoom: number;
  scale: number;
  left: number;
  top: number;
};

export function viewOf(map: maplibregl.Map): View {
  // The size the map last took (it follows its container: see ProjectMap),
  // as it draws, rather than the container's, read off a page that may
  // have to be laid out for it first.
  const { width, height } = map.transform;
  const zoom = zoomOf(map);
  const scale = 2 ** zoom;
  const center = map.getCenter();
  const [x, y] = worldOf([center.lat, center.lng]);
  return { width, height, zoom, scale, left: x * scale - width / 2, top: y * scale - height / 2 };
}

/** Where a world point lies in the view, in pixels from its top-left corner. */
export const screenOf = (view: View, at: XY): XY => [at[0] * view.scale - view.left, at[1] * view.scale - view.top];
/** The world point at a pixel of the view. */
export const worldAt = (view: View, at: XY): XY => [(at[0] + view.left) / view.scale, (at[1] + view.top) / view.scale];

/**
 * The metric scale bar's length and label: a round distance at most `max`
 * pixels long, measured along the parallel through the view's middle, as
 * Leaflet measured.
 */
export function scaleBar(view: View, max: number) {
  const y = view.height / 2;
  const [lat1, lng1] = pointOf(worldAt(view, [0, y]));
  const [lat2, lng2] = pointOf(worldAt(view, [max, y]));
  // The great-circle distance (haversine), on MapLibre's earth.
  const radians = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * radians) / 2) ** 2 +
    Math.cos(lat1 * radians) * Math.cos(lat2 * radians) * Math.sin(((lng2 - lng1) * radians) / 2) ** 2;
  const metres = 2 * 6371008.8 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const round = (value: number) => {
    const power = 10 ** (`${Math.floor(value)}`.length - 1);
    const d = value / power;
    return power * (d >= 10 ? 10 : d >= 5 ? 5 : d >= 3 ? 3 : d >= 2 ? 2 : 1);
  };
  const length = round(metres);
  return {
    width: Math.round((max * length) / metres),
    label: length < 1000 ? `${length} m` : `${length / 1000} km`,
  };
}

/** The extent of some points in world pixels. */
export function boxOf(points: Point[]): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const point of points) {
    const [x, y] = worldOf(point);
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box;
}

/** A box grown by a fraction of its size each way, as Leaflet's `pad`. */
export function padBox([x0, y0, x1, y1]: Box, ratio: number): Box {
  const dx = (x1 - x0) * ratio;
  const dy = (y1 - y0) * ratio;
  return [x0 - dx, y0 - dy, x1 + dx, y1 + dy];
}

export const boxContains = ([x0, y0, x1, y1]: Box, [x, y]: XY) => x >= x0 && x <= x1 && y >= y0 && y <= y1;

type Limits = { min: number; max: number; snap: number };

export const limitsOf = (map: maplibregl.Map): Limits => ({
  min: map.getMinZoom() + 1,
  max: map.getMaxZoom() + 1,
  snap: map.getZoomSnap(),
});

/**
 * The zoom at which a box fits in the view less `padding` (its two sides'
 * pixels added), on the zoom steps, as Leaflet's `getBoundsZoom`.
 */
export function boundsZoom(
  view: Pick<View, "width" | "height">,
  [x0, y0, x1, y1]: Box,
  [padX, padY]: XY,
  { min, max, snap }: Limits,
) {
  const width = (x1 - x0) || 1e-9;
  const height = (y1 - y0) || 1e-9;
  const scale = Math.min((view.width - padX) / width, (view.height - padY) / height);
  let zoom = Math.log2(Math.max(scale, 1e-9));
  if (snap) {
    // Within a hundredth of a step, it's that step.
    zoom = Math.round(zoom / (snap / 100)) * (snap / 100);
    zoom = Math.floor(zoom / snap) * snap;
  }
  return Math.max(min, Math.min(max, zoom));
}

/**
 * Where to centre, and at what zoom, to frame a box with room left at the
 * top left and bottom right, as Leaflet's `fitBounds` frames it.
 */
export function framing(
  view: Pick<View, "width" | "height">,
  box: Box,
  { topLeft = [0, 0], bottomRight = [0, 0], maxZoom }: { topLeft?: XY; bottomRight?: XY; maxZoom?: number },
  limits: Limits,
): { center: Point; zoom: number } {
  let zoom = boundsZoom(view, box, [topLeft[0] + bottomRight[0], topLeft[1] + bottomRight[1]], limits);
  if (maxZoom !== undefined) zoom = Math.min(maxZoom, zoom);
  const scale = 2 ** zoom;
  const x = ((box[0] + box[2]) / 2) * scale + (bottomRight[0] - topLeft[0]) / 2;
  const y = ((box[1] + box[3]) / 2) * scale + (bottomRight[1] - topLeft[1]) / 2;
  return { center: pointOf([x / scale, y / scale]), zoom };
}

// ---------------------------------------------------------------------------
// Plane geometry. The loops index their points rather than destructure them:
// they run first as the map comes up, before the engine has optimized them,
// where unpacking an array goes through its iterator, several times slower.

const distanceToSegment = (p: XY, a: XY, b: XY) => {
  const px = p[0];
  const py = p[1];
  const ax = a[0];
  const ay = a[1];
  const dx = b[0] - ax;
  const dy = b[1] - ay;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

/** The nearest point on a segment. */
export function closestOnSegment([px, py]: XY, [ax, ay]: XY, [bx, by]: XY): XY {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return [ax + t * dx, ay + t * dy];
}

/** How far a point is from a line through the points, or round them if `closed`. */
export function distanceToPath(at: XY, points: XY[], closed: boolean) {
  let nearest = Infinity;
  const count = closed ? points.length : points.length - 1;
  for (let index = 0; index < count; index++)
    nearest = Math.min(nearest, distanceToSegment(at, points[index], points[(index + 1) % points.length]));
  return nearest;
}

/** Whether a point lies inside a ring (even-odd). */
/**
 * About how wide a ring is inside, in its units: twice the radius of the
 * largest circle that fits in it, found on a grid over it and refined
 * twice around the best spot.
 */
export function innerWidth(ring: XY[]): number {
  if (ring.length < 3) return 0;
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const point of ring) {
    box[0] = Math.min(box[0], point[0]);
    box[1] = Math.min(box[1], point[1]);
    box[2] = Math.max(box[2], point[0]);
    box[3] = Math.max(box[3], point[1]);
  }
  let best: XY = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  let radius = insideRing(best, ring) ? distanceToPath(best, ring, true) : 0;
  let cell = Math.max(box[2] - box[0], box[3] - box[1]) / 16;
  let around: XY = best;
  // The side that last came as near as the best yet: the next spot, close
  // by, is most often as near to it too.
  let near = 0;
  for (let round = 0; round < 3 && cell > 0; round++) {
    const steps = round ? 4 : 8;
    for (let i = -steps; i <= steps; i++)
      for (let j = -steps; j <= steps; j++) {
        const at: XY = [around[0] + i * cell, around[1] + j * cell];
        if (!insideRing(at, ring)) continue;
        // Only a spot further from every side than the best yet counts: the
        // sides are measured until one is as near, mostly the first few.
        near = nearSide(at, ring, radius, near);
        if (near >= 0) continue;
        near = 0;
        radius = distanceToPath(at, ring, true);
        best = at;
      }
    around = best;
    cell /= 4;
  }
  return radius * 2;
}

/**
 * A side of a ring within `radius` of a point, looked for from the side
 * `from` on, or -1 if every side is further.
 */
function nearSide(at: XY, ring: XY[], radius: number, from: number) {
  const count = ring.length;
  for (let step = 0; step < count; step++) {
    const index = (from + step) % count;
    if (distanceToSegment(at, ring[index], ring[(index + 1) % count]) <= radius) return index;
  }
  return -1;
}

export function insideRing(at: XY, ring: XY[]) {
  const x = at[0];
  const y = at[1];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The part of a segment inside a box, if any (Liang–Barsky). */
function clipSegment([ax, ay]: XY, [bx, by]: XY, [x0, y0, x1, y1]: Box): [XY, XY] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  for (const [p, q] of [
    [-dx, ax - x0],
    [dx, x1 - ax],
    [-dy, ay - y0],
    [dy, y1 - ay],
  ]) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      t0 = Math.max(t0, r);
    } else {
      if (r < t0) return null;
      t1 = Math.min(t1, r);
    }
  }
  return [
    [ax + t0 * dx, ay + t0 * dy],
    [ax + t1 * dx, ay + t1 * dy],
  ];
}

/** How much of a line's length lies within a box, from 0 to 1. */
export function lineInSight(points: XY[], view: Box) {
  let total = 0;
  let inside = 0;
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1];
    const b = points[index];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    const clipped = clipSegment(a, b, view);
    if (clipped) inside += Math.hypot(clipped[1][0] - clipped[0][0], clipped[1][1] - clipped[0][1]);
  }
  return total ? inside / total : 0;
}

const polygonArea = (points: XY[]) =>
  Math.abs(
    points.reduce((sum, [ax, ay], index) => {
      const [bx, by] = points[(index + 1) % points.length];
      return sum + ax * by - bx * ay;
    }, 0),
  ) / 2;

/** A polygon cut to a box (Sutherland–Hodgman). */
function clipPolygon(points: XY[], [x0, y0, x1, y1]: Box) {
  const edges: [(p: XY) => boolean, (a: XY, b: XY) => XY][] = [
    [([x]) => x >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [([x]) => x <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [([, y]) => y >= y0, (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0]],
    [([, y]) => y <= y1, (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1]],
  ];
  let out = points;
  for (const [inside, cross] of edges) {
    const input = out;
    out = [];
    for (let index = 0; index < input.length; index++) {
      const a = input[(index + input.length - 1) % input.length];
      const b = input[index];
      if (inside(b)) {
        if (!inside(a)) out.push(cross(a, b));
        out.push(b);
      } else if (inside(a)) out.push(cross(a, b));
    }
    if (!out.length) break;
  }
  return out;
}

/** How much of an area lies within a box, from 0 to 1. */
export function areaInSight(points: XY[], view: Box) {
  const total = polygonArea(points);
  if (!total) return 0;
  return polygonArea(clipPolygon(points, view)) / total;
}

/** What lies over a map's left and bottom edges (the list, a sheet), in pixels. */
export type Covered = { left: number; bottom: number };
/** What of a view is in sight, clear of what covers it, in its pixels. */
export const sightOf = ({ width, height }: { width: number; height: number }, { left, bottom }: Covered): Box => [
  Math.min(left, width),
  0,
  width,
  Math.max(0, height - bottom),
];

/** What lies under the pointer, for each kind of thing on the map that answers it. */
export type Pointer<T> = {
  /** What's under a point of the map's container. */
  at: (point: XY) => T | null;
  /** Hovered: what's under the pointer, or null; where it is, while on the map. */
  hover: (target: T | null, point: XY | null) => void;
  /** Pressed. */
  press: (target: T) => void;
};
