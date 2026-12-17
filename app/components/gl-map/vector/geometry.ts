/**
 * A vector tile's geometry made ready for the GPU, at bake time and in the
 * tile worker alike: polygons triangulated, lines simplified. All in tile
 * units (the tile `extent` wide).
 */
import earcut from "earcut";

export type XY = { x: number; y: number };

const signedArea = (ring: XY[]) => {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j].x - ring[i].x) * (ring[i].y + ring[j].y);
  return sum;
};

/**
 * A feature's polygons: vector tiles give each outer ring followed by its
 * holes, outer rings turning the way the first does. Rings with no area
 * left (after simplifying) are left out. Each polygon's rings, open (a ring
 * closes on its first point), and their triangles, indices into the rings'
 * points in turn.
 */
function polygonsOf(rings: XY[][]): { rings: XY[][]; triangles: number[] }[] {
  const all = rings.filter((ring) => ring.length >= 3 && Math.abs(signedArea(ring)) > 0.5);
  if (!all.length) return [];
  const outerSign = Math.sign(signedArea(all[0]));
  const polygons: XY[][][] = [];
  for (const ring of all) {
    if (Math.sign(signedArea(ring)) === outerSign || !polygons.length) polygons.push([ring]);
    else polygons[polygons.length - 1].push(ring);
  }
  return polygons.map((polygon) => {
    const open = polygon.map((ring) => {
      const closed = ring[0].x === ring[ring.length - 1].x && ring[0].y === ring[ring.length - 1].y;
      return closed ? ring.slice(0, -1) : ring;
    });
    const flat: number[] = [];
    const holes: number[] = [];
    for (const [index, ring] of open.entries()) {
      if (index) holes.push(flat.length / 2);
      for (const point of ring) flat.push(point.x, point.y);
    }
    return { rings: open, triangles: earcut(flat, holes, 2) };
  });
}

/** A feature's polygons triangulated into a batch (`polygonsOf`). */
export function triangulate(buffer: { vertices: number[]; indices: number[] }, rings: XY[][]) {
  for (const polygon of polygonsOf(rings)) {
    const base = buffer.vertices.length / 2;
    for (const ring of polygon.rings) for (const point of ring) buffer.vertices.push(point.x, point.y);
    for (const index of polygon.triangles) buffer.indices.push(base + index);
  }
}

/** Douglas–Peucker, keeping the ends: points within `tolerance` of the line between kept ones go. */
export function simplify(points: XY[], tolerance: number): XY[] {
  if (points.length < 3 || tolerance <= 0) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  const t2 = tolerance * tolerance;
  while (stack.length) {
    const [first, last] = stack.pop()!;
    const a = points[first];
    const b = points[last];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length2 = dx * dx + dy * dy;
    let worst = -1;
    let worstD = t2;
    for (let i = first + 1; i < last; i++) {
      const p = points[i];
      let d: number;
      if (length2 === 0) d = (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
        d = (p.x - (a.x + t * dx)) ** 2 + (p.y - (a.y + t * dy)) ** 2;
      }
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
