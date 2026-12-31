/**
 * The line a road is drawn along: OpenStreetMap's, evened out as a road is
 * built, with no corner where it bends, and on through the points where one
 * way of it goes on in the next. Each place on it is the mean of the line's
 * own some metres to either side, those near by counting most, so two ways
 * that meet come to the same place, heading the same way, whichever it's
 * worked out from. Used by street-net.ts. Pure.
 */
import { type GroundLine, type Run, type Stretch, type W, heading } from "./street-line";

/** Lines on from a road's two ends, each outward from it: those of the ways it goes on in. */
export type Beyond = { start: readonly W[]; end: readonly W[] };
export type Spine = {
  /** A place along it, by the road's own distances. */
  place: (at: number) => W;
  /** Which way it heads there. */
  dir: (at: number) => W;
  /** It as a line, with places at every few metres in its zones. */
  run: (zones: readonly (Stretch | readonly [from: number, to: number, fine: number])[], fine: number) => Run;
};

/** How far to each side the line's looked at, in shares of its `spread`, and how much what's that far off counts. */
const looks = Array.from({ length: 11 }, (_, k) => (k - 5) / 2);
const weights = looks.map((far) => Math.exp((-far * far) / 2));
const total = weights.reduce((sum, one) => sum + one, 0);
/** How far a bend is felt, in the same shares. */
const felt = 2.6;
/** How far off a bend may be felt at most, in metres. */
const farthest = 30;
/** The least bend that counts, by its cosine: under a degree. */
const bent = 0.99985;
/** How far off the curve the line drawn may lie, in metres. */
const slack = 0.025;

/** Where the road an end lies on is drawn, for it to be led there: off its own by so much, in world pixels. */
export type Ties = { start?: W; end?: W };
/** Over how many metres an end's led over to where the road it lies on is drawn. */
const tied = 14;

/** `asked` tells over how many metres it's evened out at a place. */
export function spineOf(line: GroundLine, beyond: Beyond, asked: (at: number) => number, ties: Ties = {}): Spine {
  const { perMetre } = line;
  const points = [...[...beyond.start].reverse(), ...line.points, ...beyond.end];
  const first = beyond.start.length;
  const own = line.points.length;
  const at = new Array<number>(points.length);
  for (let i = 0; i < own; i++) at[first + i] = line.at[i];
  const apart = (i: number) => Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]) / perMetre;
  for (let i = first - 1; i >= 0; i--) at[i] = at[i + 1] - apart(i);
  for (let i = first + own; i < points.length; i++) at[i] = at[i - 1] + apart(i - 1);
  const last = points.length - 1;
  const [from, to] = [at[0], at[last]];
  // Not over more than there is of it.
  const spread = (s: number) => Math.min(asked(s), (to - from) * 0.6);
  // From its own first point, so what's summed is small.
  const [ox, oy] = points[first];
  let near = 0;
  let [x, y] = [0, 0];
  /** Finds where the line as it is lies (`x`, `y`); past its last end, the same turned round, so that end stays where it is. */
  const find = (s: number) => {
    if (s < from || s > to) {
      const end = points[s < from ? 0 : last];
      find(2 * (s < from ? from : to) - s);
      x = 2 * (end[0] - ox) - x;
      y = 2 * (end[1] - oy) - y;
      return;
    }
    while (near > 0 && at[near] > s) near--;
    while (near < last - 1 && at[near + 1] < s) near++;
    const a = points[near];
    const b = points[near + 1];
    const t = (s - at[near]) / (at[near + 1] - at[near] || 1);
    x = a[0] + (b[0] - a[0]) * t - ox;
    y = a[1] + (b[1] - a[1]) * t - oy;
  };
  const length = line.at[own - 1];
  const bends: number[] = [];
  for (let i = 1; i < last; i++) {
    const [p, q, r] = [points[i - 1], points[i], points[i + 1]];
    const [ax, ay, bx, by] = [q[0] - p[0], q[1] - p[1], r[0] - q[0], r[1] - q[1]];
    const ahead = ax * bx + ay * by;
    if (ahead > 0 && ahead * ahead >= bent * bent * (ax * ax + ay * ay) * (bx * bx + by * by)) continue;
    // Those that may be felt on it, no more.
    for (const bend of [at[i], 2 * from - at[i], 2 * to - at[i]]) if (bend > -farthest && bend < length + farthest) bends.push(bend);
  }
  const over = Math.min(tied, length / 2);
  const share = (far: number) => {
    const t = 1 - Math.max(0, Math.min(1, far / (over || 1)));
    return t * t * (3 - 2 * t);
  };
  const place = (s: number): W => {
    const spot = evened(s);
    if (!ties.start && !ties.end) return spot;
    const [a, b] = [ties.start ? share(s) : 0, ties.end ? share(length - s) : 0];
    return [spot[0] + (ties.start?.[0] ?? 0) * a + (ties.end?.[0] ?? 0) * b, spot[1] + (ties.start?.[1] ?? 0) * a + (ties.end?.[1] ?? 0) * b];
  };
  const evened = (s: number): W => {
    const wide = spread(s);
    const reach = felt * wide;
    let near = false;
    for (let i = 0; i < bends.length && !near; i++) near = bends[i] - s < reach && s - bends[i] < reach;
    if (!near) {
      find(s);
      return [x + ox, y + oy];
    }
    let sumX = 0;
    let sumY = 0;
    for (let k = 0; k < looks.length; k++) {
      find(s + looks[k] * wide);
      sumX += x * weights[k];
      sumY += y * weights[k];
    }
    return [ox + sumX / total, oy + sumY / total];
  };
  const dir = (s: number) => heading(place(s - 0.25), place(s + 0.25));
  const run: Spine["run"] = (zones, fine) => {
    const wanted = [0, length];
    for (let k = 1; k <= 5; k++) {
      if (ties.start) wanted.push((over * k) / 5);
      if (ties.end) wanted.push(length - (over * k) / 5);
    }
    for (const bend of bends) {
      const wide = spread(Math.max(0, Math.min(length, bend)));
      for (let far = -felt - 0.1; far <= felt + 0.1; far += 0.45) if (bend + far * wide > 0 && bend + far * wide < length) wanted.push(bend + far * wide);
    }
    // Bends close by each other ask for places all but on top of each other's.
    const kept = [0];
    let closest = Math.max(0.4, 0.3 * spread(0));
    for (const s of wanted.sort((a, b) => a - b)) {
      if (s - kept[kept.length - 1] <= closest || length - s <= 0.4) continue;
      kept.push(s);
      closest = Math.max(0.4, 0.3 * spread(s));
    }
    kept.push(length);
    const told = thinned(kept.map((s) => ({ s, p: place(s) })), slack * perMetre);
    // What's laid along it swings where its zones are: places there whatever the line does.
    for (const [a, b, own = fine] of zones) {
      const count = Math.max(1, Math.ceil((b - a) / own));
      for (let k = 0; k <= count; k++) {
        const s = Math.max(0, Math.min(length, a + ((b - a) * k) / count));
        told.push({ s, p: place(s) });
      }
    }
    if (zones.length) told.sort((a, b) => a.s - b.s);
    const out: Run = { points: [], at: [] };
    for (const [i, { s, p }] of told.entries()) {
      const before = out.at[out.at.length - 1];
      if (i === told.length - 1 && before !== undefined && s - before < 0.1 && out.at.length > 1) {
        out.points.pop();
        out.at.pop();
      } else if (before !== undefined && s - before < 0.1) continue;
      out.points.push(p);
      out.at.push(s);
    }
    return out;
  };
  return { place, dir, run };
}

/** Places along a curve without those the line drawn does without, no further off it than `most` (Douglas–Peucker). */
function thinned(places: { s: number; p: W }[], most: number): { s: number; p: W }[] {
  if (places.length < 3) return places;
  const keep = new Uint8Array(places.length);
  keep[0] = keep[places.length - 1] = 1;
  const open: [number, number][] = [[0, places.length - 1]];
  while (open.length) {
    const [a, b] = open.pop()!;
    const p = places[a].p;
    const q = places[b].p;
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const span = dx * dx + dy * dy;
    let worst = most;
    let index = -1;
    for (let i = a + 1; i < b; i++) {
      const place = places[i].p;
      const x = place[0] - p[0];
      const y = place[1] - p[1];
      // From the stretch between the two, not the line through them: it may come back to where it began.
      const t = span ? Math.max(0, Math.min(1, (x * dx + y * dy) / span)) : 0;
      const ex = x - dx * t;
      const ey = y - dy * t;
      const off = Math.sqrt(ex * ex + ey * ey);
      if (off <= worst) continue;
      worst = off;
      index = i;
    }
    if (index < 0) continue;
    keep[index] = 1;
    open.push([a, index], [index, b]);
  }
  return places.filter((_, i) => keep[i]);
}
