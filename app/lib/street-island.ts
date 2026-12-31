/**
 * Traffic islands: what's left between a street's lanes, given the shape an
 * island is built with. Its sides follow the lanes, its corners are rounded,
 * and where they run together in a tip it ends before that, in a round nose;
 * what's past the nose is asphalt. Told on the grid the ground between
 * streets is filled on (street-fill.ts), whose cells are too coarse for a
 * kerb: the outline's worked out from the lanes' own edges. Pure.
 */
type Place = readonly [x: number, y: number];
/** An island's kerb, by its outer edge and, place by place, its inner one: closed, in cells. */
export type Island = { outer: Place[]; inner: Place[]; /** How many cells it holds. */ area: number };

/** The shapes of the lanes, four corners each, and how far each reaches: kept flat, as a tile has thousands. */
export class Lanes {
  private count = 0;
  private corners = new Float32Array(8 * 2048);
  private bounds = new Float32Array(4 * 2048);
  add(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
    if (this.count * 4 === this.bounds.length) {
      const { corners, bounds } = this;
      (this.corners = new Float32Array(corners.length * 2)).set(corners);
      (this.bounds = new Float32Array(bounds.length * 2)).set(bounds);
    }
    const { corners, bounds } = this;
    const k = this.count * 8;
    const i = this.count++ * 4;
    corners[k] = ax;
    corners[k + 1] = ay;
    corners[k + 2] = bx;
    corners[k + 3] = by;
    corners[k + 4] = cx;
    corners[k + 5] = cy;
    corners[k + 6] = dx;
    corners[k + 7] = dy;
    bounds[i] = Math.min(ax, bx, cx, dx);
    bounds[i + 1] = Math.min(ay, by, cy, dy);
    bounds[i + 2] = Math.max(ax, bx, cx, dx);
    bounds[i + 3] = Math.max(ay, by, cy, dy);
  }

  /** Where they cover the rows of a window, `fine` lines to a row: from and to, unsorted. */
  covers([west, north, east, south]: readonly number[], fine: number): number[][] {
    const out: number[][] = Array.from({ length: (south - north) * fine }, () => []);
    const { corners, bounds } = this;
    for (let i = 0, k = 0; i < this.count * 4; i += 4, k += 8) {
      if (bounds[i] > east || bounds[i + 1] > south || bounds[i + 2] < west || bounds[i + 3] < north) continue;
      const first = Math.max(0, Math.ceil((bounds[i + 1] - north) * fine - 0.5));
      const last = Math.min(out.length - 1, Math.floor((bounds[i + 3] - north) * fine - 0.5));
      for (let row = first; row <= last; row++) {
        const y = north + (row + 0.5) / fine;
        let [left, right] = [Infinity, -Infinity];
        for (let j = 0; j < 8; j += 2) {
          const ay = corners[k + j + 1];
          const by = corners[k + ((j + 3) & 7)];
          if (ay > y === by > y) continue;
          const ax = corners[k + j];
          const x = ax + ((y - ay) * (corners[k + ((j + 2) & 7)] - ax)) / (by - ay);
          if (x < left) left = x;
          if (x > right) right = x;
        }
        if (left < right) out[row].push(left, right);
      }
    }
    return out;
  }
}

/** Over how many metres its edge is evened out and how round its nose is: an island's, and a long strip's, which may be narrower. */
const shapes = { broad: { evened: 1, nose: 0.65 }, slim: { evened: 0.5, nose: 0.32 } };
/** How broad its kerb is, in metres. */
const kerb = 0.2;
/** How many lines the lanes' edges are read on to a row of cells. */
const fine = 4;
/** The least that's built as an island, in square metres. */
const least = 4;
/** How far a curve's looked at to each side, in shares of what it's evened over. */
const seen = 3;

/** The share of a bell curve that lies before a place. */
const before = Array.from({ length: 129 }, (_, i) => {
  const x = (i / 128) * 2 * seen - seen;
  // Abramowitz and Stegun 26.2.17.
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const tail = 0.3989423 * Math.exp((-x * x) / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - tail : tail;
});
const share = (x: number) => (x <= -seen ? 0 : x >= seen ? 1 : before[Math.round(((x + seen) / (2 * seen)) * 128)]);

/**
 * The islands in a patch of ground between lanes, by its rows of cells
 * (`runs`) and how many of them there are to a metre: none where there's
 * no room for one, two where it's too narrow in its middle. Undefined for
 * one with a street inside it.
 */
export function islandsIn(runs: readonly (readonly [y: number, from: number, to: number])[], lanes: Lanes, perMetre: number, kind: keyof typeof shapes): Island[] | undefined {
  const { evened, nose } = shapes[kind];
  const wide = evened * perMetre;
  const pad = Math.ceil(seen * wide) + 1;
  let [west, north, east, south] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [y, from, to] of runs) {
    west = Math.min(west, from);
    east = Math.max(east, to + 1);
    north = Math.min(north, y);
    south = Math.max(south, y + 1);
  }
  [west, north, east, south] = [west - pad, north - pad, east + pad, south + pad];
  const [across, down] = [east - west, south - north];
  // Where in each row there's anything to tell: a long one lies aslant through a window mostly empty.
  const [lo, hi] = [new Int32Array(down).fill(across), new Int32Array(down).fill(-1)];
  const rows: (readonly [number, number])[][] = Array.from({ length: down }, () => []);
  for (const [y, from, to] of runs) {
    rows[y - north].push([from - west, to + 1 - west]);
    for (let row = Math.max(0, y - north - 2); row <= Math.min(down - 1, y - north + 2); row++) {
      lo[row] = Math.min(lo[row], Math.max(1, from - west - 2));
      hi[row] = Math.max(hi[row], Math.min(across - 2, to - west + 2));
    }
  }

  // How much of what's round each cell's middle is ground, its near parts
  // counting most: half on a straight edge. First along the rows.
  const along = new Float32Array(across * down);
  const covers = lanes.covers([west, north, east, south], fine);
  const reach = Math.ceil(seen * wide);
  for (let row = 0; row < down; row++) {
    if (!rows[row].length) continue;
    for (let line = row * fine; line < (row + 1) * fine; line++) {
      const ends = covers[line];
      const order = Array.from({ length: ends.length / 2 }, (_, i) => i * 2).sort((a, b) => ends[a] - ends[b]);
      let from = 0;
      const lay = (to: number) => {
        // The patch's own, not the ground on the lanes' other side.
        if (to - from > 0.02 && rows[row].some(([a, b]) => a < to && b > from)) {
          const start = row * across;
          for (let x = Math.max(0, Math.floor(from) - reach); x < Math.min(across, Math.ceil(to) + reach); x++) along[start + x] += (share((to - x - 0.5) / wide) - share((from - x - 0.5) / wide)) / fine;
        }
      };
      for (const i of order) {
        const start = ends[i] - west;
        if (start > from) lay(Math.min(across, start));
        from = Math.max(from, ends[i + 1] - west);
      }
      lay(across);
    }
  }
  const weights = Array.from({ length: 2 * reach + 1 }, (_, i) => share((i - reach + 0.5) / wide) - share((i - reach - 0.5) / wide));
  const ground = new Float32Array(across * down);
  for (let row = 0; row < down; row++)
    for (let k = Math.max(0, row - reach); k <= Math.min(down - 1, row + reach); k++) {
      if (!rows[k].length) continue;
      const weight = weights[k - row + reach];
      for (let x = lo[row], at = row * across + x, from = k * across + x; x <= hi[row]; x++) ground[at++] += along[from++] * weight;
    }

  const rings = outlines(ground, across, lo, hi);
  const turns = rings.map(areaOf);
  if (turns.some((one) => one * turns[0] < 0 && Math.abs(one) > 2)) return undefined;
  const out: Island[] = [];
  for (const ring of rings)
    for (const island of nosed(ring, nose * perMetre, kerb * perMetre)) {
      const area = Math.abs(areaOf(island.outer));
      if (area < least * perMetre * perMetre) continue;
      const kept = thinned(island.outer, 0.03 * perMetre);
      const placed = (ring: Place[]) => kept.map((i): Place => [ring[i][0] + west + 0.5, ring[i][1] + north + 0.5]);
      out.push({ outer: placed(island.outer), inner: placed(island.inner), area });
    }
  return out;
}

/** How much a closed line holds, less than nothing where it runs the other way round. */
const areaOf = (ring: readonly Place[]) =>
  ring.reduce((sum, [x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length];
    return sum + x * ny - nx * y;
  }, 0) / 2;

/** The lines round where a grid of values is over a half (marching squares), each closed, what's over on their right as the map's seen. */
function outlines(values: Float32Array, across: number, lo: Int32Array, hi: Int32Array): Place[][] {
  const level = 0.5;
  /** Each step of a line by the edge it starts at: which it ends at. */
  const next = new Map<number, number>();
  const down = lo.length;
  for (let y = 0; y + 1 < down; y++) {
    const [from, to] = [Math.max(0, Math.min(lo[y], lo[y + 1]) - 1), Math.min(across - 2, Math.max(hi[y], hi[y + 1]))];
    for (let x = from; x <= to; x++) {
      const at = y * across + x;
      const [a, b, c, d] = [values[at] > level, values[at + 1] > level, values[at + across + 1] > level, values[at + across] > level];
      if (a === b && b === c && c === d) continue;
      // Its four edges: over, right, under, left. A line goes in where what's over begins, clockwise, and out where it ends.
      const edges = [at * 2, (at + 1) * 2 + 1, (at + across) * 2, at * 2 + 1];
      const corners = [a, b, c, d];
      for (let i = 0; i < 4; i++) {
        if (!corners[i] || corners[(i + 1) % 4]) continue;
        // Clockwise from its last corner that's over, back to its first: the edge before that one.
        let k = i;
        while (corners[(k + 3) % 4]) k = (k + 3) % 4;
        next.set(edges[i], edges[(k + 3) % 4]);
      }
    }
  }
  const place = (edge: number): Place => {
    const at = edge >> 1;
    const [x, y] = [at % across, Math.floor(at / across)];
    const other = edge & 1 ? at + across : at + 1;
    const t = (level - values[at]) / (values[other] - values[at]);
    return edge & 1 ? [x, y + t] : [x + t, y];
  };
  const out: Place[][] = [];
  while (next.size) {
    const [first] = next.keys();
    const ring: Place[] = [];
    for (let edge: number | undefined = first; edge !== undefined; ) {
      const on: number | undefined = next.get(edge);
      if (on === undefined) break;
      ring.push(place(edge));
      next.delete(edge);
      edge = on;
    }
    if (ring.length > 5) out.push(ring);
  }
  return out;
}

/** How long a stretch too narrow for an island is before it's cut in two there, in shares of its nose's radius. */
const waist = 9;
/** How far apart the places on an outline are when it's given its noses, in cells. */
const step = 0.5;
/**
 * An outline as far in to its tips as a disc goes (`round`, its radius), and
 * round it there: each side ends where the disc touches the other too. One
 * too narrow for it in its middle comes out as two.
 */
function nosed(ring: readonly Place[], round: number, kerb: number): Omit<Island, "area">[] {
  const points = even(ring, step);
  const count = points.length;
  if (count < 6) return [];
  const side = areaOf(points) > 0 ? 1 : -1;
  /** Which way is in, at each. */
  const inward = points.map((_, i): Place => {
    const [[ax, ay], [bx, by]] = [points[(i + count - 1) % count], points[(i + 1) % count]];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    return [(-(by - ay) / length) * side, ((bx - ax) / length) * side];
  });
  const by = (i: number, far: number): Place => [points[i][0] + inward[i][0] * far, points[i][1] + inward[i][1] * far];
  const cells = new Map<number, number[]>();
  const cellOf = (x: number, y: number) => Math.floor(y / round) * 65536 + Math.floor(x / round);
  for (const [i, [x, y]] of points.entries()) {
    const key = cellOf(x, y);
    const cell = cells.get(key);
    if (cell) cell.push(i);
    else cells.set(key, [i]);
  }
  const room = (round * 0.95) ** 2;
  const free = points.map((_, i) => {
    const [x, y] = by(i, round);
    for (let row = -1; row <= 1; row++)
      for (let column = -1; column <= 1; column++)
        for (const j of cells.get(cellOf(x + column * round, y + row * round)) ?? []) if ((points[j][0] - x) ** 2 + (points[j][1] - y) ** 2 < room) return false;
    return true;
  });
  // A waist hardly too narrow for it, for a few metres, isn't cut in two.
  for (let i = 0; i < count; i++) {
    if (free[i] || !free[(i + count - 1) % count]) continue;
    let long = 1;
    while (long < count && !free[(i + long) % count]) long++;
    const [a, b] = [points[(i + count - 1) % count], points[(i + long) % count]];
    if (long * step < waist * round && Math.hypot(b[0] - a[0], b[1] - a[1]) > (long + 1) * step * 0.9) for (let k = 0; k < long; k++) free[(i + k) % count] = true;
  }
  const starts: number[] = [];
  for (let i = 0; i < count; i++) if (free[i] && !free[(i + count - 1) % count]) starts.push(i);
  if (!starts.length) return free[0] ? [{ outer: points, inner: points.map((_, i) => by(i, kerb)) }] : [];
  const endOf = (start: number) => {
    let i = start;
    while (free[(i + 1) % count]) i = (i + 1) % count;
    return i;
  };
  const left = new Set(starts);
  const out: Omit<Island, "area">[] = [];
  while (left.size) {
    const [first] = left;
    const island: { outer: Place[]; inner: Place[] } = { outer: [], inner: [] };
    for (let start = first; ; ) {
      left.delete(start);
      const end = endOf(start);
      for (let i = start; ; i = (i + 1) % count) {
        island.outer.push(points[i]);
        island.inner.push(by(i, kerb));
        if (i === end) break;
      }
      // On from where the disc touches the other side: the same place for it.
      const [cx, cy] = by(end, round);
      let [on, least] = [first, Infinity];
      for (const one of [first, ...left]) {
        const [x, y] = by(one, round);
        const far = Math.hypot(x - cx, y - cy);
        if (far < least) [on, least] = [one, far];
      }
      const [ox, oy] = by(on, round);
      const middle: Place = [(cx + ox) / 2, (cy + oy) / 2];
      const [from, to] = [points[end], points[on]].map(([x, y]) => ({ turn: Math.atan2(y - middle[1], x - middle[0]), far: Math.hypot(x - middle[0], y - middle[1]) }));
      // Round the way the outline goes.
      const sweep = ((to.turn - from.turn) * side + 4 * Math.PI) % (2 * Math.PI);
      const parts = Math.max(1, Math.ceil(sweep / 0.4));
      // A sliver of a turn, all but round: the two lie side by side already.
      if (sweep < Math.PI * 1.7)
        for (let k = 1; k < parts; k++) {
          const t = k / parts;
          const [turn, far] = [from.turn + sweep * side * t, from.far + (to.far - from.far) * t];
          const along: Place = [Math.cos(turn), Math.sin(turn)];
          island.outer.push([middle[0] + along[0] * far, middle[1] + along[1] * far]);
          island.inner.push([middle[0] + along[0] * (far - kerb), middle[1] + along[1] * (far - kerb)]);
        }
      if (on === first) break;
      start = on;
    }
    out.push(island);
  }
  return out;
}

/** A shape on the ground, `perMetre` to the metre, with its corners rounded as an island's nose is, and what's inside a kerb round it. */
export function noseRound(ring: readonly Place[], perMetre: number, nose: number, kerb: number): { outer: Place[]; inner: Place[] }[] {
  // In cells of a quarter of a metre from its first place, so what's left of the numbers is where they lie.
  const [[x0, y0], cell] = [ring[0], perMetre / 4];
  const back = (places: Place[]) => places.map(([x, y]): Place => [x0 + x * cell, y0 + y * cell]);
  return nosed(ring.map(([x, y]): Place => [(x - x0) / cell, (y - y0) / cell]), nose * 4, kerb * 4).map(({ outer, inner }) => ({ outer: back(outer), inner: back(inner) }));
}

/** A closed line by places as good as evenly far apart. */
function even(ring: readonly Place[], apart: number): Place[] {
  const at = [0];
  for (let i = 0; i < ring.length; i++) {
    const [[ax, ay], [bx, by]] = [ring[i], ring[(i + 1) % ring.length]];
    at.push(at[i] + Math.hypot(bx - ax, by - ay));
  }
  const length = at[ring.length];
  const count = Math.round(length / apart);
  const out: Place[] = [];
  for (let k = 0, i = 0; k < count; k++) {
    const s = (length * k) / count;
    while (at[i + 1] < s) i++;
    const [[ax, ay], [bx, by]] = [ring[i], ring[(i + 1) % ring.length]];
    const t = (s - at[i]) / (at[i + 1] - at[i] || 1);
    out.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
  }
  return out;
}

/** Which of a closed line's places draw it, no further off than `most` (Douglas–Peucker). */
function thinned(ring: readonly Place[], most: number): number[] {
  const count = ring.length;
  const keep = new Uint8Array(count + 1);
  let [far, furthest] = [0, 0];
  for (const [i, [x, y]] of ring.entries()) {
    const off = Math.hypot(x - ring[0][0], y - ring[0][1]);
    if (off > far) [far, furthest] = [off, i];
  }
  keep[0] = keep[furthest] = 1;
  const open: [number, number][] = [
    [0, furthest],
    [furthest, count],
  ];
  while (open.length) {
    const [a, b] = open.pop()!;
    const [[px, py], [qx, qy]] = [ring[a], ring[b % count]];
    const dx = qx - px;
    const dy = qy - py;
    const span = dx * dx + dy * dy;
    let worst = most;
    let index = -1;
    for (let i = a + 1; i < b; i++) {
      const x = ring[i][0] - px;
      const y = ring[i][1] - py;
      const t = span ? Math.max(0, Math.min(1, (x * dx + y * dy) / span)) : 0;
      const off = Math.hypot(x - dx * t, y - dy * t);
      if (off <= worst) continue;
      worst = off;
      index = i;
    }
    if (index < 0) continue;
    keep[index] = 1;
    open.push([a, index], [index, b]);
  }
  return ring.flatMap((_, i) => (keep[i] ? [i] : []));
}
