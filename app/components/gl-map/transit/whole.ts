/**
 * The network's corridors as they're drawn: whole from junction to
 * junction, their corners rounded, and each strand's place in the bundle
 * told all along the way. The files have them cut into parts, each with its
 * strands at one place (what MapLibre can draw, and the vehicles are put
 * on): drawn so, a strand moving over took it in steps, each cut off square.
 */
import type { TransitMode } from "../../../lib/transit";
import type { Corridor, Joints } from "../../../lib/transit-network";

/** A line to draw, along its middle. */
export type Way = {
  /** Points on the world, x and y in turn, and how far along each is. */
  points: Float64Array;
  along: Float64Array;
  /** Which way it sets off and comes in, as steps of length 1, where a junction says: along the corridor it joins. */
  sets: [XY | null, XY | null];
};
type XY = readonly [number, number];

/** Metres to a pixel of zoom 0, at a place on the world. */
const metresAt = (y: number) => 40_075_016.686 / 256 / Math.cosh(Math.PI * (1 - y / 128));

/** Corners are rounded no farther off than this, in metres. */
const cut: Record<TransitMode, number> = { rail: 5, metro: 3, tram: 1.6, ferry: 0, cable: 1.6 };
/** A turn under this, in radians, shows no corner: some 5°. */
const slight = 0.09;

/** A line with the bends no one sees left out: none of it moves farther than `within`, on the world. */
export function plainer(points: readonly number[], within: number): number[] {
  const last = points.length / 2 - 1;
  const keep = new Uint8Array(last + 1);
  keep[0] = keep[last] = 1;
  const spans: [number, number][] = [[0, last]];
  for (let span = spans.pop(); span; span = spans.pop()) {
    const [from, to] = span;
    const [ax, ay] = [points[from * 2], points[from * 2 + 1]];
    const [dx, dy] = [points[to * 2] - ax, points[to * 2 + 1] - ay];
    const length = dx * dx + dy * dy;
    let worst = within * within;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const [x, y] = [points[i * 2] - ax, points[i * 2 + 1] - ay];
      const t = length ? Math.max(0, Math.min(1, (x * dx + y * dy) / length)) : 0;
      const off = (x - t * dx) ** 2 + (y - t * dy) ** 2;
      if (off > worst) [worst, at] = [off, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    spans.push([from, at], [at, to]);
  }
  return points.filter((_, i) => keep[i >> 1]);
}

/** The points with their corners rounded, each by a curve that sets off and comes in along the lines either side. */
export function rounded(points: readonly number[], off: number): number[] {
  const last = points.length / 2 - 1;
  if (last < 2 || off <= 0) return points as number[];
  const out = [points[0], points[1]];
  // The way in, and on: each worked out once.
  let ax = points[2] - points[0];
  let ay = points[3] - points[1];
  let la = Math.sqrt(ax * ax + ay * ay);
  for (let i = 1; i < last; i++) {
    const x = points[i * 2];
    const y = points[i * 2 + 1];
    const bx = points[i * 2 + 2] - x;
    const by = points[i * 2 + 3] - y;
    const lb = Math.sqrt(bx * bx + by * by);
    const turn = la && lb ? Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) : 0;
    if (turn < slight) out.push(x, y);
    else {
      // Halfway to the next corner at most, for its own curve to have the rest.
      const reach = Math.min(la / 2, lb / 2, (2 * off) / Math.sin(turn / 2));
      const [ux, uy, vx, vy] = [(ax / la) * reach, (ay / la) * reach, (bx / lb) * reach, (by / lb) * reach];
      const steps = Math.max(1, Math.min(10, Math.round(turn / slight) - 1));
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        out.push(x - ux * (1 - t) ** 2 + vx * t * t, y - uy * (1 - t) ** 2 + vy * t * t);
      }
    }
    ax = bx;
    ay = by;
    la = lb;
  }
  out.push(points[last * 2], points[last * 2 + 1]);
  return out;
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Where a strand lies `d` metres along a corridor of `length`, in strands from its slot. */
export function placeAt({ reach, ends }: Joints, strand: number, d: number, length: number) {
  const [start, end] = ends;
  const back = length - d;
  let place = 0;
  // As transit-build.ts's `shiftAt`: too short to come to its middle, it goes from the one to the other.
  if (length >= 2 * reach) place = start.shift * (1 - smooth(d / reach)) + end.shift * (1 - smooth(back / reach));
  else place = start.shift + (end.shift - start.shift) * smooth(d / length);
  if (start.moved.length) place += start.moved[strand] * (1 - smooth(d / start.reach));
  if (end.moved.length) place += end.moved[strand] * (1 - smooth(back / end.reach));
  return place;
}

/** Points added along a line where its strands move over, close enough for them to do it in a curve. */
function closer(points: number[], { reach, ends }: Joints, metres: number): number[] {
  const last = points.length / 2 - 1;
  let length = 0;
  for (let i = 1; i <= last; i++) length += Math.hypot(points[i * 2] - points[i * 2 - 2], points[i * 2 + 1] - points[i * 2 - 1]) * metres;
  const [start, end] = ends;
  const gapAt = (d: number) => {
    const back = length - d;
    return Math.min(
      start.moved.length && d < start.reach ? start.reach / 16 : Infinity,
      end.moved.length && back < end.reach ? end.reach / 16 : Infinity,
      (start.shift && d < reach) || (end.shift && back < reach) ? reach / 7 : Infinity,
    );
  };
  const out = [points[0], points[1]];
  let d = 0;
  for (let i = 1; i <= last; i++) {
    const [ax, ay, bx, by] = [points[i * 2 - 2], points[i * 2 - 1], points[i * 2], points[i * 2 + 1]];
    const step = Math.hypot(bx - ax, by - ay) * metres;
    // By as close as either of its ends, or its middle, has them.
    const gap = Math.min(gapAt(d), gapAt(d + step / 2), gapAt(d + step));
    const parts = gap < Infinity ? Math.max(1, Math.ceil(step / gap)) : 1;
    for (let k = 1; k <= parts; k++) out.push(ax + ((bx - ax) * k) / parts, ay + ((by - ay) * k) / parts);
    d += step;
  }
  return out;
}

/** A corridor to draw whole. */
export type Whole = Omit<Corridor, "points" | "joints"> & {
  way: Way;
  places: Place[];
};
/** A strand's place in its bundle, from the corridor's middle, in strands: one all along, or at each point of the way, with how fast it moves over there (strands to a pixel of zoom 0). */
export type Place = number | { at: Float32Array; lean: Float32Array };

/** The corridors, put together from their parts; `plain` gives their middles alone, for where no bundle shows (far out, or one line each). */
export function wholeCorridors(corridors: readonly Corridor[], plain: ((points: readonly number[]) => number[]) | null = null): Whole[] {
  const whole: { first: Corridor; points: number[]; parts: number }[] = [];
  for (const corridor of corridors) {
    const before = whole.at(-1);
    const [x, y] = corridor.points;
    // The next part of the same: it goes on where that ends.
    if (before && before.first.section !== null && before.first.section === corridor.section && before.first.opened === corridor.opened && before.points.at(-2) === x && before.points.at(-1) === y) {
      // The corridor's own stay as they are.
      if (before.parts++ === 1) before.points = [...before.points];
      for (let i = 2; i < corridor.points.length; i++) before.points.push(corridor.points[i]);
    } else whole.push({ first: corridor, points: corridor.points, parts: 1 });
  }
  // Which way each sets off at either end, for those that join another there to do so along it.
  const nodes = new Map<string, { at: number; end: 0 | 1; way: XY }[]>();
  whole.forEach(({ first, points }, at) => {
    if (!eases[first.mode]) return;
    for (const end of [0, 1] as const) {
      const [x, y] = end ? points.slice(-2) : points;
      const way = setsOff(points, end);
      const key = `${x} ${y}`;
      const list = nodes.get(key);
      if (list) list.push({ at, end, way });
      else nodes.set(key, [{ at, end, way }]);
    }
  });
  const sets = whole.map((): [XY | null, XY | null] => [null, null]);
  for (const list of nodes.values()) {
    for (const mode of new Set(list.map(({ at }) => whole[at].first.mode))) {
      const own = list.filter(({ at }) => whole[at].first.mode === mode);
      if (own.length < 2) continue;
      const trunk = own.reduce((best, one) => (whole[one.at].first.strands.length > whole[best.at].first.strands.length ? one : best));
      // Those within some 40° of its line, on from it or beside it: they all
      // pass here one way, amid their own.
      const through = own.flatMap((one) => {
        const along = one.way[0] * trunk.way[0] + one.way[1] * trunk.way[1];
        return Math.abs(along) > 0.77 ? [{ one, side: Math.sign(along) }] : [];
      });
      if (through.length < 2) continue;
      const [x, y] = [0, 1].map((k) => trunk.way[k] * (through.length - 1) + through.reduce((sum, { one, side }) => sum + (one === trunk ? 0 : one.way[k] * side), 0));
      const length = Math.hypot(x, y);
      for (const { one, side } of through) sets[one.at][one.end] = [(x / length) * side, (y / length) * side];
    }
  }
  return whole.map(({ first, points }, i) => {
    const metres = metresAt(points[1]);
    const joints = plain ? null : first.joints;
    const eased = plain ? points : setOff(setOff(points, 0, sets[i][0], eases[first.mode] / metres), 1, sets[i][1], eases[first.mode] / metres);
    const curved = plain ? plain(points) : rounded(eased, cut[first.mode] / metres);
    const way = wayOf(joints ? closer(curved, joints, metres) : curved, sets[i]);
    const count = way.along.length;
    const length = way.along[count - 1] * metres;
    const middle = (first.strands.length - 1) / 2;
    const places = first.strands.map((_, strand): Place => {
      if (!joints) return strand - middle;
      const [at, lean] = [new Float32Array(count), new Float32Array(count)];
      for (let k = 0; k < count; k++) {
        const d = way.along[k] * metres;
        at[k] = strand - middle + placeAt(joints, strand, d, length);
        // None right at the ends, where the next goes on along the way.
        const by = Math.min(1, d, length - d);
        if (by > 0) lean[k] = ((placeAt(joints, strand, d + by, length) - placeAt(joints, strand, d - by, length)) / (2 * by)) * metres;
      }
      return { at, lean };
    });
    return { ...first, way, places };
  });
}

/** Over how far, in metres, a corridor comes to its own way from the one it passes a junction in. */
const eases: Record<TransitMode, number> = { rail: 80, metro: 45, tram: 14, ferry: 0, cable: 0 };
/** A line with its first stretch (or, `end` 1, its last) a curve that leaves its end along `way`. */
function setOff(points: number[], end: 0 | 1, way: XY | null, over: number): number[] {
  if (!way || !over) return points;
  const last = points.length / 2 - 1;
  const at = (i: number): XY => {
    const k = end ? last - i : i;
    return [points[k * 2], points[k * 2 + 1]];
  };
  let length = 0;
  for (let i = 1; i <= last; i++) length += Math.hypot(points[i * 2] - points[i * 2 - 2], points[i * 2 + 1] - points[i * 2 - 1]);
  const reach = Math.min(over, length * 0.35);
  // Where the curve ends, and which way the line goes there.
  let [i, d] = [1, 0];
  let step = 0;
  for (; i < last; i++) {
    step = Math.hypot(at(i)[0] - at(i - 1)[0], at(i)[1] - at(i - 1)[1]);
    if (d + step >= reach) break;
    d += step;
  }
  const [[ax, ay], [bx, by], [x0, y0]] = [at(i - 1), at(i), at(0)];
  step = Math.hypot(bx - ax, by - ay);
  if (!step) return points;
  const [dx, dy] = [(bx - ax) / step, (by - ay) / step];
  const [qx, qy] = [ax + dx * Math.min(step, reach - d), ay + dy * Math.min(step, reach - d)];
  const pull = Math.hypot(qx - x0, qy - y0) / 3;
  const curve: number[] = [];
  for (let k = 0; k <= 8; k++) {
    const t = k / 8;
    const [a, b, c, e] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
    curve.push(a * x0 + b * (x0 + way[0] * pull) + c * (qx - dx * pull) + e * qx, a * y0 + b * (y0 + way[1] * pull) + c * (qy - dy * pull) + e * qy);
  }
  if (!end) return [...curve, ...points.slice(i * 2)];
  const back: number[] = [];
  for (let k = curve.length - 2; k >= 0; k -= 2) back.push(curve[k], curve[k + 1]);
  return [...points.slice(0, (last - i + 1) * 2), ...back];
}

/** Which way a line leaves one of its ends, over its first tens of metres. */
function setsOff(points: readonly number[], end: 0 | 1): XY {
  const last = points.length / 2 - 1;
  const [x, y] = end ? points.slice(-2) : points;
  const far = 12 / metresAt(y);
  let way: XY = [1, 0];
  for (let i = 1; i <= last; i++) {
    const at = end ? last - i : i;
    const [dx, dy] = [points[at * 2] - x, points[at * 2 + 1] - y];
    const length = Math.hypot(dx, dy);
    if (length) way = [dx / length, dy / length];
    if (length > far) break;
  }
  return way;
}

/** Points nearer than this to the last, in pixels of zoom 0, are the same one: a few centimetres, between which there's no telling which way it goes. */
const hair = 5e-7;
/** Points as a way, repeated ones left out. */
export function wayOf(points: ArrayLike<number>, sets: Way["sets"] = [null, null]): Way {
  const kept = new Float64Array(points.length);
  const along = new Float64Array(points.length / 2);
  let count = 0;
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i];
    const y = points[i + 1];
    const by = () => Math.sqrt((x - kept[count * 2 - 2]) ** 2 + (y - kept[count * 2 - 1]) ** 2);
    let step = count ? by() : 0;
    if (count && step < hair) {
      // It ends where it ends, to the digit: others join it there.
      if (i < points.length - 2 || count < 2) continue;
      count--;
      step = by();
    }
    kept[count * 2] = x;
    kept[count * 2 + 1] = y;
    along[count] = count ? along[count - 1] + step : 0;
    count++;
  }
  return { points: kept.subarray(0, count * 2), along: along.subarray(0, count), sets };
}
