/**
 * A vector tile's geometry made ready for the GPU, at bake time and in the
 * tile worker alike: polygons triangulated, lines simplified. All in tile
 * units (the tile `extent` wide), points as flat lists of numbers (mvt.ts).
 */
import earcut from "earcut";
import type { Part } from "./mvt";

export type XY = { x: number; y: number };

const signedArea = (ring: Part) => {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) sum += (ring[j] - ring[i]) * (ring[i + 1] + ring[j + 1]);
  return sum;
};

/**
 * A feature's polygons triangulated into a batch: its rings' points, and
 * indices into them. Vector tiles give each outer ring followed by its
 * holes, outer rings turning the way the first does; rings with no area
 * left (after simplifying) are left out, and a ring's closing point too.
 */
export function triangulate(buffer: { vertices: number[]; indices: number[] }, rings: Part[]) {
  const { vertices, indices } = buffer;
  let outer = 0;
  let flat: number[] = [];
  let holes: number[] = [];
  const flush = () => {
    if (!flat.length) return;
    const base = vertices.length / 2;
    for (const index of earcut(flat, holes, 2)) indices.push(base + index);
    for (const value of flat) vertices.push(value);
    flat = [];
    holes = [];
  };
  for (const ring of rings) {
    if (ring.length < 6) continue;
    const area = signedArea(ring);
    if (Math.abs(area) <= 0.5) continue;
    const sign = Math.sign(area);
    outer ||= sign;
    if (sign === outer) flush();
    else holes.push(flat.length / 2);
    const end = ring[0] === ring[ring.length - 2] && ring[1] === ring[ring.length - 1] ? ring.length - 2 : ring.length;
    for (let i = 0; i < end; i++) flat.push(ring[i]);
  }
  flush();
}

/** A part's points `q` times as large and rounded, those repeating the one before left out. */
export function quantize(part: Part, q: number): Part {
  const out: Part = [];
  let lastX = NaN;
  let lastY = NaN;
  for (let i = 0; i < part.length; i += 2) {
    const x = Math.round(part[i] * q);
    const y = Math.round(part[i + 1] * q);
    if (x === lastX && y === lastY) continue;
    out.push(x, y);
    lastX = x;
    lastY = y;
  }
  return out;
}

/** Douglas–Peucker, keeping the ends: points within `tolerance` of the line between kept ones go. */
export function simplify(part: Part, tolerance: number): Part {
  const count = part.length / 2;
  if (count < 3 || tolerance <= 0) return part;
  const keep = new Uint8Array(count);
  keep[0] = keep[count - 1] = 1;
  const stack = [0, count - 1];
  const t2 = tolerance * tolerance;
  let kept = 2;
  while (stack.length) {
    const last = stack.pop()!;
    const first = stack.pop()!;
    const ax = part[first * 2];
    const ay = part[first * 2 + 1];
    const dx = part[last * 2] - ax;
    const dy = part[last * 2 + 1] - ay;
    const length2 = dx * dx + dy * dy;
    let worst = -1;
    let worstD = t2;
    for (let i = first + 1; i < last; i++) {
      const px = part[i * 2];
      const py = part[i * 2 + 1];
      // From the nearest point of the segment (its start, where it has no length).
      const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2));
      const ex = px - (ax + t * dx);
      const ey = py - (ay + t * dy);
      const d = ex * ex + ey * ey;
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      kept++;
      stack.push(first, worst, worst, last);
    }
  }
  if (kept === count) return part;
  const out: Part = [];
  for (let i = 0; i < count; i++) if (keep[i]) out.push(part[i * 2], part[i * 2 + 1]);
  return out;
}
