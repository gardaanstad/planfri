/**
 * The ground between OpenStreetMap's streets and what lies along them. It
 * has a sidewalk's middle but not its width, and nothing of the strip
 * between it and the kerb, of a corner's paving, or of a traffic island: a
 * street drawn from its ways alone is full of holes. Here a tile's streets
 * are laid out on a grid, and the holes and narrow gaps between them filled
 * with what such ground is: paving by a sidewalk, grass by a cycleway or a
 * path, an island between carriageways. Ground wider than that stays the
 * map's own.
 *
 * The grid is bits, a word for 32 cells, so growing and shrinking a whole
 * tile's streets takes a few milliseconds. What's filled goes a little in
 * under the streets, which cover its edge.
 */
import type { Box, Ground } from "./street-draw";
import { type Island, Lanes, islandsIn } from "./street-island";
import { type W, metresPerWorld, pointOf } from "./street-line";
import { type StreetPaint, fillOrder, orderOf, vergeOrder } from "./street-look";

/** Cells across a tile, 0.6 m each in Norway's south, and round it, so two tiles agree on what lies over their edge. */
const across = 1024;
const margin = 96;
/** The widest gap filled is twice this, in cells: some 8 m. */
const reach = 7;
/** The largest hole filled, in cells: some 350 square metres; an island with nothing but road round it, 1500; one with no road by it, 60. */
const largest = 1000;
const largestIsland = 4200;
const largestInside = 160;
/** The largest round which there's mostly a fast road's grass: some 3000 square metres. */
const largestMown = 8500;
/** How much more of what's round a gap is tracks than anything else, for it to be of their bed. */
const bedside = 3;
/** The largest left in a road that's asphalt too, not an island: some 4 square metres. */
const scrap = 11;
/** The least left between lanes that's looked at for an island, some 2 square metres; the largest with a fast road's grass on it that has a kerb, some 250. */
const leastIsland = 6;
const largestKerbed = 700;
/** The largest piece of a driveway that's one's way across between a street's two, some 70 square metres, and how much of what's round it is carriageway at least. */
const largestAcross = 200;
const acrossBeside = 0.3;
/** How broad a strip between a street's two ways is at most, on the whole, in cells: some 6 m. */
const widestStrip = 10;
/** How long a patch is, in cells, for it to be a strip between a street's two ways rather than an island by a junction: some 24 m. */
const longStrip = 40;
/** How much of what's round an island is carriageway at least, by driveways and by a tram's bed. */
const [kerbside, trackside] = [0.75, 0.6];
/** How much of what's round a gap is a road's, for it to be one along a street. */
const roadside = 0.12;
/** How much of what's round an island may be open ground, to what's road. */
const beyond = 0.3;

/** The largest pocket left between a sidewalk's paving and the houses paved with it: some 40 square metres. */
const pocket = 110;

const size = across + 2 * margin;
const words = Math.ceil(size / 32);

/** How many bits of a word are set. */
function bitsIn(word: number) {
  let v = word - ((word >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}
const inFour = Uint8Array.from({ length: 16 }, (_, four) => bitsIn(four));
/** The lowest set bit of a word that has one. */
const lowest = (word: number) => 31 - Math.clz32(word & -word);

/** The rows an area crosses, the crossings of each: made once, used shape after shape. */
const crossings: number[][] = Array.from({ length: size }, () => []);

/** Grids' cells, laid aside when a tile's done and used again for the next: a tile takes a hundred of them. */
const spare: Int32Array[] = [];
let taken: Int32Array[] = [];
/** Cells to write over, whatever's in them. */
function anyCells() {
  const rows = spare.pop() ?? new Int32Array(words * size);
  taken.push(rows);
  return rows;
}
/** A tile's grids are done with. */
function layAside() {
  // As many as one tile takes, no more.
  for (const rows of taken) if (spare.length < 160) spare.push(rows);
  taken = [];
}

class Bits {
  constructor(readonly rows = anyCells().fill(0)) {}

  span(y: number, from: number, to: number) {
    if (y < 0 || y >= size) return;
    const a = from < 0 ? 0 : from;
    const b = to >= size ? size - 1 : to;
    if (a > b) return;
    const { rows } = this;
    const first = y * words + (a >> 5);
    const last = y * words + (b >> 5);
    const head = -1 << (a & 31);
    const tail = -1 >>> (31 - (b & 31));
    if (first === last) rows[first] |= head & tail;
    else {
      rows[first] |= head;
      for (let i = first + 1; i < last; i++) rows[i] = -1;
      rows[last] |= tail;
    }
  }

  /** A triangle, by the cells whose middle it covers. */
  triangle(ax: number, ay: number, bx: number, by: number, cx: number, cy: number) {
    const top = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
    const bottom = Math.min(size - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    for (let y = top; y <= bottom; y++) {
      const middle = y + 0.5;
      const [a, b, c] = [ay > middle, by > middle, cy > middle];
      let left = Infinity;
      let right = -Infinity;
      if (a !== b) left = right = ax + ((middle - ay) * (bx - ax)) / (by - ay);
      if (b !== c) {
        const x = bx + ((middle - by) * (cx - bx)) / (cy - by);
        if (x < left) left = x;
        if (x > right) right = x;
      }
      if (c !== a) {
        const x = cx + ((middle - cy) * (ax - cx)) / (ay - cy);
        if (x < left) left = x;
        if (x > right) right = x;
      }
      if (left <= right) this.span(y, Math.ceil(left - 0.5), Math.floor(right - 0.5));
    }
  }

  /** Any shape with its holes, by the cells whose middle it covers. */
  area(rings: readonly (readonly (readonly [number, number])[])[]) {
    let [first, last] = [size, -1];
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[i + 1 === ring.length ? 0 : i + 1];
        const [top, low] = a[1] < b[1] ? [a, b] : [b, a];
        const from = Math.max(0, Math.ceil(top[1] - 0.5));
        const to = Math.min(size, low[1] - 0.5);
        for (let y = from; y < to; y++) {
          crossings[y].push(top[0] + ((y + 0.5 - top[1]) * (low[0] - top[0])) / (low[1] - top[1]));
          if (y < first) first = y;
          if (y > last) last = y;
        }
      }
    for (let y = first; y <= last; y++) {
      const xs = crossings[y];
      if (xs.length > 2) xs.sort((a, b) => a - b);
      else if (xs[0] > xs[1]) xs.reverse();
      for (let i = 0; i + 1 < xs.length; i += 2) this.span(y, Math.ceil(xs[i] - 0.5), Math.floor(xs[i + 1] - 0.5));
      xs.length = 0;
    }
  }

  or({ rows }: Bits) {
    const own = this.rows;
    for (let i = 0; i < own.length; i++) own[i] |= rows[i];
    return this;
  }
  within({ rows }: Bits) {
    const own = this.rows;
    for (let i = 0; i < own.length; i++) own[i] &= rows[i];
    return this;
  }
  without({ rows }: Bits) {
    const own = this.rows;
    for (let i = 0; i < own.length; i++) own[i] &= ~rows[i];
    return this;
  }
  copy() {
    const out = new Bits(anyCells());
    out.rows.set(this.rows);
    return out;
  }
  not() {
    const out = new Bits(anyCells());
    const [from, to] = [this.rows, out.rows];
    for (let i = 0; i < to.length; i++) to[i] = ~from[i];
    return out;
  }
  get empty() {
    return !this.rows.some(Boolean);
  }

  /** Grown `by` cells left and right (1 or 2). */
  private across(by: number) {
    const out = new Bits(anyCells());
    const [from, to] = [this.rows, out.rows];
    const far = 32 - by;
    for (let at = 0; at < to.length; at += words) {
      const end = at + words - 1;
      let before = 0;
      let now = from[at];
      for (let i = at; i < end; i++) {
        const next = from[i + 1];
        to[i] = now | (now << by) | (now >>> by) | (before >>> far) | (next << far);
        before = now;
        now = next;
      }
      to[end] = now | (now << by) | (now >>> by) | (before >>> far);
    }
    return out;
  }
  /** `base` grown by what's `by` rows over and under each. */
  private down(by: number, base: Bits = this) {
    const out = new Bits(anyCells());
    const [from, own, to] = [this.rows, base.rows, out.rows];
    const step = by * words;
    const last = to.length - step;
    for (let i = 0; i < step; i++) to[i] = own[i] | from[i + step];
    for (let i = step; i < last; i++) to[i] = own[i] | from[i - step] | from[i + step];
    for (let i = last; i < to.length; i++) to[i] = own[i] | from[i - step];
    return out;
  }
  /** Grown by a cell to every side; by the corners too when `round` is off. */
  grown(round: boolean): Bits {
    const wide = this.across(1);
    return round ? this.down(1, wide) : wide.down(1);
  }
  /**
   * Grown nearly round: a cell to the sides alone, then one by the corners
   * too, turn and turn about. In whatever order they come to the same, so
   * those by the corners are taken together, twice as far a time.
   */
  spread(cells: number): Bits {
    let corners = cells >> 1;
    let sides = cells - corners;
    // The first to the sides alone, which there always is.
    let out = this.grown(true);
    sides--;
    for (let by = 1; corners > 0; by *= 2) {
      const step = Math.min(by, corners);
      out = out.across(step).down(step);
      corners -= step;
    }
    // Two to the sides from what's grown by two already is four.
    for (let done = 1; sides > 0; ) {
      const step = done >= 2 && sides >= 2 ? 2 : 1;
      out = out.down(step, out.across(step));
      done += step;
      sides -= step;
    }
    return out;
  }

  /** The runs of set cells in a row, one after another: where each starts and ends. */
  runs(y: number, visit: (from: number, to: number) => void) {
    const { rows } = this;
    let from = -1;
    for (let i = 0, at = y * words; i < words; i++, at++) {
      const word = rows[at];
      // A word all set or all clear carries on what was.
      if (word === (from >= 0 ? -1 : 0)) continue;
      // From change to change: the cells that are as the one before no longer.
      let left = from >= 0 ? ~word : word;
      let past = 0;
      while (left) {
        const bit = lowest(left);
        if (from < 0) from = i * 32 + bit;
        else {
          visit(from, i * 32 + bit - 1);
          from = -1;
        }
        past = bit === 31 ? 0 : -1 << (bit + 1);
        left = (from >= 0 ? ~word : word) & past;
      }
    }
    if (from >= 0) visit(from, size - 1);
  }

  /** How many of the four by four cells from one on are set. */
  square(x: number, y: number) {
    const { rows } = this;
    const at = x >> 5;
    const shift = x & 31;
    let sum = 0;
    for (let row = y * words + at, last = row + 4 * words; row < last; row += words) {
      let four = rows[row] >>> shift;
      if (shift > 28) four |= rows[row + 1] << (32 - shift);
      sum += inFour[four & 15];
    }
    return sum;
  }

  count(y: number, from: number, to: number) {
    if (y < 0 || y >= size) return 0;
    const a = from < 0 ? 0 : from;
    const b = to >= size ? size - 1 : to;
    if (a > b) return 0;
    const { rows } = this;
    const first = y * words + (a >> 5);
    const last = y * words + (b >> 5);
    const head = -1 << (a & 31);
    const tail = -1 >>> (31 - (b & 31));
    if (first === last) return bitsIn(rows[first] & head & tail);
    let sum = bitsIn(rows[first] & head) + bitsIn(rows[last] & tail);
    for (let i = first + 1; i < last; i++) sum += bitsIn(rows[i]);
    return sum;
  }
}

/** How many cells of a grid lie right by a patch's own. */
const around = (runs: Patch["runs"], on: Bits) => {
  let sum = 0;
  for (const [y, from, to] of runs) sum += on.count(y - 1, from, to) + on.count(y + 1, from, to) + on.count(y, from - 1, from - 1) + on.count(y, to + 1, to + 1);
  return sum;
};
/** Whether a patch lies between a grid's cells: most of it with some to either side, along the rows or across them, no more than `within` cells off. */
const between = (runs: Patch["runs"], on: Bits, within: number) => {
  const over = (x: number, y: number, way: 1 | -1) => {
    for (let k = 1; k <= within; k++) if (on.count(y + way * k, x, x)) return true;
    return false;
  };
  const held = runs.filter(([y, from, to]) => {
    if (on.count(y, from - within, from - 1) && on.count(y, to + 1, to + within)) return true;
    const middle = (from + to) >> 1;
    return over(middle, y, 1) && over(middle, y, -1);
  });
  return held.length > runs.length * 0.7;
};
/** Whether any does. */
const beside = (runs: Patch["runs"], on: Bits) => runs.some(([y, from, to]) => on.count(y - 1, from, to) || on.count(y + 1, from, to) || on.count(y, from - 1, from - 1) || on.count(y, to + 1, to + 1));

/** How many of a patch's own cells a grid has too. */
const inside = (runs: Patch["runs"], on: Bits) => runs.reduce((sum, [y, from, to]) => sum + on.count(y, from, to), 0);

/** A traffic island as it's drawn: its kerb, by its outer edge and its inner one, and what's inside. */
export type LaidIsland = { outer: W[]; inner: W[]; paint: StreetPaint };
type Patch = { runs: [y: number, from: number, to: number][]; area: number; box: [number, number, number, number] };
/** Runs found, each one's row, ends and patch: made once, longer as needed. */
let found = new Int32Array(4 * 2 ** 14);
/** What hangs together of a grid, side by side; those larger than `most` cells left out. */
function patches(bits: Bits, most = Infinity): Patch[] {
  let count = 0;
  const patchOf = (run: number) => {
    let i = run;
    while (found[i * 4 + 3] !== i) i = found[i * 4 + 3] = found[found[i * 4 + 3] * 4 + 3];
    return i;
  };
  let y = 0;
  /** The row above's runs, from the first that may reach the next here, and this row's first. */
  let above = 0;
  let first = 0;
  const take = (from: number, to: number) => {
    if (count * 4 === found.length) {
      const more = new Int32Array(found.length * 2);
      more.set(found);
      found = more;
    }
    const own = count * 4;
    found[own] = y;
    found[own + 1] = from;
    found[own + 2] = to;
    found[own + 3] = count;
    while (above < first && found[above * 4 + 2] < from) above++;
    for (let j = above; j < first && found[j * 4 + 1] <= to; j++) found[patchOf(j) * 4 + 3] = patchOf(count);
    count++;
  };
  for (; y < size; y++) {
    above = first;
    first = count;
    bits.runs(y, take);
  }
  const areas = new Int32Array(count);
  for (let i = 0; i < count; i++) areas[patchOf(i)] += found[i * 4 + 2] - found[i * 4 + 1] + 1;
  const out = new Map<number, Patch>();
  for (let i = 0; i < count; i++) {
    const root = patchOf(i);
    if (areas[root] > most) continue;
    const [row, from, to] = [found[i * 4], found[i * 4 + 1], found[i * 4 + 2]];
    const patch = out.get(root);
    if (!patch) {
      out.set(root, { runs: [[row, from, to]], area: areas[root], box: [from, row, to, row] });
      continue;
    }
    patch.runs.push([row, from, to]);
    const { box } = patch;
    if (from < box[0]) box[0] = from;
    if (to > box[2]) box[2] = to;
    if (row > box[3]) box[3] = row;
  }
  return [...out.values()];
}

/** What the streets' shapes are laid out on: a `Ground` that keeps what's on the ground itself, by what it is. One at a time, and done with once it's filled (`fill`). */
export class FillGrid implements Ground {
  private roads = new Bits();
  private drives = new Bits();
  private walks = new Bits();
  private paths = new Bits();
  private cycleways = new Bits();
  /** Those shared with walkers: a verge of grass between them and a road, as by a cycleway. */
  private shared = new Bits();
  /** Trams' beds, and roads with sidewalks: in a town, where what's between is paved. */
  private tracks = new Bits();
  private town = new Bits();
  /** The grass along fast roads. */
  private verges = new Bits();
  /** Whether what's laid now has a kerb with a sidewalk past it. */
  kerbed = false;
  /** The carriageways' own edges, which an island's kerb follows closer than the cells tell. */
  private lanes = new Lanes();
  constructor(readonly box: Box) {}

  /** The box its shapes matter in: the tile and its margin. */
  static around([west, north, east, south]: Box): Box {
    const pad = ((east - west) / across) * margin;
    return [west - pad, north - pad, east + pad, south + pad];
  }

  /** How far over the tile's edge the ground is drawn: a cell, so no seam shows between it and the next. */
  static cell([west, , east]: Box) {
    return (east - west) / across;
  }

  private bits(paint: StreetPaint) {
    if (paint === "drive") return this.drives;
    if (paint === "verge") return this.verges;
    if (paint === "asphalt") return this.kerbed ? this.town : this.roads;
    if (paint === "walk" || paint === "plaza") return this.walks;
    if (paint === "track") return this.tracks;
    if (paint === "cycleway") return this.cycleways;
    // One shared with walkers is a park's as often as a street's: no paving by it.
    if (paint === "shared") return this.shared;
    return ["green", "path", "edge", "median"].includes(paint) ? this.paths : undefined;
  }
  private cell([x, y]: W): [number, number] {
    const scale = across / (this.box[2] - this.box[0]);
    return [(x - this.box[0]) * scale + margin, (y - this.box[1]) * scale + margin];
  }

  strip(_: number, left: readonly W[], right: readonly W[], paint: StreetPaint) {
    const bits = this.bits(paint);
    if (!bits) return;
    const lane = this.isLane(paint);
    if (paint === "walk" || paint === "path" || paint === "cycleway" || paint === "shared") this.ways.push({ left, right, paint });
    let [ax, ay] = this.cell(left[0]);
    let [bx, by] = this.cell(right[0]);
    for (let i = 1; i < left.length; i++) {
      const [cx, cy] = this.cell(left[i]);
      const [dx, dy] = this.cell(right[i]);
      bits.triangle(ax, ay, bx, by, dx, dy);
      bits.triangle(ax, ay, dx, dy, cx, cy);
      if (lane) this.lanes.add(ax, ay, bx, by, dx, dy, cx, cy);
      [ax, ay, bx, by] = [cx, cy, dx, dy];
    }
  }
  fan(_: number, points: readonly W[], paint: StreetPaint) {
    const bits = this.bits(paint);
    if (!bits) return;
    const cells = points.map((point) => this.cell(point));
    const lane = this.isLane(paint);
    for (let i = 2; i < cells.length; i++) {
      bits.triangle(...cells[0], ...cells[i - 1], ...cells[i]);
      if (lane) this.lanes.add(...cells[0], ...cells[i - 1], ...cells[i], ...cells[i]);
    }
  }
  private isLane(paint: StreetPaint) {
    return paint === "asphalt" || paint === "drive" || paint === "track";
  }

  /** The traffic islands found, laid by whoever draws the tile: over the asphalt, which goes on under them. */
  readonly islands: LaidIsland[] = [];
  /** The grass between fast roads' lanes, too large for a kerb: the same rounded outlines, on the ground. */
  readonly greens: W[][] = [];
  /** The cells those two are in. */
  private kerbedIn = new Bits();
  private greenIn = new Bits();
  /** What's laid for those on foot and on bicycles, which goes on over an island; a crossing, whose kerb is cut down to the street for it (`over`). */
  readonly ways: { left: readonly W[]; right: readonly W[]; paint: StreetPaint; over?: true }[] = [];
  /** A way over the street, laid on no ground of its own. */
  readonly over: Ground = { strip: (_, left, right, paint) => void this.ways.push({ left, right, paint, over: true }), fan: () => {} };
  private keep(found: readonly Island[], paint: StreetPaint | undefined, runs: Patch["runs"]) {
    for (const [y, from, to] of runs) (paint ? this.kerbedIn : this.greenIn).span(y, from, to);
    const unit = (this.box[2] - this.box[0]) / across;
    const place = ([x, y]: readonly [number, number]): W => [this.box[0] + (x - margin) * unit, this.box[1] + (y - margin) * unit];
    for (const { outer, inner } of found)
      if (paint) this.islands.push({ outer: outer.map(place), inner: inner.map(place), paint });
      else this.greens.push(outer.map(place));
  }
  /** The islands in one patch: a long strip that's mostly too narrow for the usual ones has slimmer ones. */
  private islandsOf({ runs, area, box }: Patch, perMetre: number, grass: boolean) {
    const length = Math.hypot(box[2] - box[0], box[3] - box[1]);
    const long = length > longStrip;
    // Under 1.5 m broad on the whole, it's bound to be.
    const slim = grass || (long && area < length * 2.5);
    const found = slim ? undefined : islandsIn(runs, this.lanes, perMetre, "broad");
    if (!slim && (!found || !long || found.reduce((sum, one) => sum + one.area, 0) > area * 0.6)) return found;
    return islandsIn(runs, this.lanes, perMetre, "slim");
  }
  /**
   * The islands between lanes: what has them all round it, whatever's drawn
   * across it for those on foot.
   */
  private findIslands(carriageways: Bits, perMetre: number) {
    const { walls, lawns, verges, walks, cycleways, shared, drives, tracks } = this;
    const closed = ([west, north, east, south]: Patch["box"]) => east - west < margin && south - north < margin && west > 0 && north > 0 && east < size - 1 && south < size - 1;
    // Where a driveway goes across between a street's two ways, it's the street's own asphalt; and so is the middle of a junction, whatever tracks go through it.
    for (const across of [drives, tracks]) {
      if (across.empty) continue;
      for (const { runs, area } of patches(across.copy().without(carriageways), largestAcross)) {
        const long = around(runs, carriageways);
        // Its rim, as `around` counts it: what's over and under each run of it, and its ends, less where it's its own.
        const rim = runs.reduce((sum, [, from, to]) => sum + 2 * (to - from + 2), 0) - around(runs, across);
        // A few cells by a driveway's corner are no way across.
        if (long > rim * (area < leastIsland ? 0.95 : acrossBeside) && between(runs, carriageways, reach + 5)) for (const [y, from, to] of runs) this.kerbedIn.span(y, from, to);
      }
    }
    carriageways.or(this.kerbedIn);
    const aside = drives.copy().or(tracks).without(carriageways);
    for (const patch of patches(carriageways.copy().or(aside).not(), largestMown)) {
      const { runs, area, box } = patch;
      if (area < leastIsland) continue;
      // The strip between a street's two ways goes on past what's seen of it.
      const strip = !closed(box);
      if (strip && area > widestStrip * Math.hypot(box[2] - box[0], box[3] - box[1])) continue;
      // One in the tiles round it is theirs to draw.
      if (box[0] > margin + across + 1 || box[1] > margin + across + 1 || box[2] < margin - 2 || box[3] < margin - 2) continue;
      const long = around(runs, carriageways);
      const least = around(runs, drives) > around(runs, tracks) ? kerbside : trackside;
      if (long < (long + around(runs, aside)) * least || inside(runs, walls)) continue;
      const [green, walked] = [inside(runs, verges) * (strip ? 10 : 2) > area, inside(runs, walks)];
      // Where walkers have their own ways across a large one, it's the map's ground.
      if (!strip && ((area > largest && walked) || (area > largestIsland && !green))) continue;
      const grass = green && (strip || area > largestKerbed);
      const found = this.islandsOf(patch, perMetre, grass);
      // Too small for one by a driveway, it's as what lies round it there.
      if (!found || (!found.length && around(runs, aside))) continue;
      // Grass on a lawn, or round a cycleway of its own; paved where it's mostly for walking.
      const lawn = inside(runs, lawns) * 2 > area || (!walked && inside(runs, cycleways) + inside(runs, shared) > 0);
      this.keep(found, grass ? undefined : green ? "verge" : lawn ? "green" : !strip && walked * 3 > area ? "walk" : "median", runs);
    }
  }

  /** Houses, lawns and squares, by their rings: what a sidewalk is paved out to, what it isn't laid over, and what's paved already. */
  private walls = new Bits();
  private lawns = new Bits();
  surround(kind: "walls" | "lawns" | "squares", rings: readonly (readonly W[])[]) {
    this[kind === "squares" ? "walks" : kind].area(rings.map((ring) => ring.map((point) => this.cell(point))));
  }
  /** What's between a sidewalk and the house by it, where that's less than some 4 m: paved, as a town's sidewalk is laid to the wall. */
  private toTheWalls(all: Bits, walks: Bits) {
    const { walls, lawns } = this;
    const cells = 3;
    const gaps = walks.copy().or(walls).spread(cells).not().spread(cells).not().without(all).without(walls).without(lawns);
    const out = new Bits();
    for (const { runs } of patches(gaps)) if (beside(runs, walls) && beside(runs, walks)) for (const [y, from, to] of runs) out.span(y, from, to);
    // And the pockets that leaves between them, where a wall steps back a little.
    for (const { runs, box: [west, north, east, south] } of patches(all.copy().or(out).or(walls).or(lawns).not(), pocket)) {
      if (west < 1 || north < 1 || east > size - 2 || south > size - 2) continue;
      if (beside(runs, out)) for (const [y, from, to] of runs) out.span(y, from, to);
    }
    // Where the two all but meet, paving under both: a gap may be narrower than a cell.
    return out.or(walks.grown(false).within(walls.grown(false)));
  }

  /** Draws the ground between them, in the tile alone. */
  fill(ground: Ground) {
    const { town, drives, walks, cycleways, verges } = this;
    const carriageways = this.roads.copy().or(town);
    const perMetre = across / (this.box[2] - this.box[0]) / metresPerWorld(pointOf([this.box[0], this.box[1]])[0]);
    this.findIslands(carriageways, perMetre);
    const { kerbedIn, greenIn } = this;
    for (const laid of [walks, cycleways, this.paths, this.shared, verges]) laid.without(kerbedIn).without(greenIn);
    carriageways.or(kerbedIn).or(greenIn);
    const streets = carriageways.copy().or(this.tracks);
    const roads = streets.copy().or(drives);
    const paths = this.paths.or(cycleways).or(this.shared);
    const all = roads.copy().or(walks).or(paths);
    /** With the grass along fast roads, which is their ground already. */
    const held = !verges.empty ? all.copy().or(verges) : all;
    const free = held.not();
    // Closed: grown, then what's round it grown back.
    const open = held.spread(reach).not().spread(reach).within(free);
    const gaps = free.copy().without(open);
    const [paved, grass, island, driven, mown, bed] = [new Bits(), new Bits(), new Bits(), new Bits(), new Bits(), new Bits()];
    /** Filled whole, as what it has round it: paving by a sidewalk, grass by a cycleway out of town, else an island. */
    const bends: Patch[] = [];
    /** Scraps of ground no kerb would be laid round, in the middle of a road. */
    const scraps = new Bits();
    const take = (patch: Patch, hole: boolean) => {
      const { runs, area } = patch;
      const round = (on: Bits) => around(runs, on);
      const [road, street, walk, path, cycles] = [round(roads), round(streets), round(walks), round(paths), round(cycleways) + round(this.shared)];
      const green = round(verges);
      // A strip between two carriageways, on past the grid's edge: an island as those are.
      if (!hole && road && walk + path === 0 && !round(open) && !round(drives) && !round(this.tracks)) {
        const grass = green > 0 || inside(runs, verges) > 0;
        const found = this.islandsOf(patch, perMetre, grass);
        if (found) return this.keep(found, grass ? undefined : "median", runs);
      }
      // By the grass along a fast road there's more of it, between it and a ramp, or a cycleway beside it.
      if (green && (hole ? green * 2 >= road + walk : green > (round(drives) + walk + path) * 0.4)) {
        for (const [y, from, to] of runs) mown.span(y, from, to);
        return;
      }
      // Between tracks and hard by them it's their bed.
      if (round(this.tracks) > (round(carriageways) + walk + path) * bedside && (hole || between(runs, this.tracks, 2 * reach))) {
        for (const [y, from, to] of runs) bed.span(y, from, to);
        return;
      }
      const least = (road + walk + path) * roadside;
      // Along a road, or between a cycleway and its sidewalk; not where a driveway comes in to one.
      if (hole && area <= scrap && !walk && !path && round(carriageways) && !round(this.tracks)) {
        const as = round(drives) >= round(carriageways) ? driven : scraps;
        for (const [y, from, to] of runs) as.span(y, from, to);
        return;
      }
      if (hole && area > largestIsland) return;
      if (!hole && road && !street) return;
      if (road < least && !(walk >= least && round(cycleways) >= least) && !(hole && area <= largestInside)) return;
      if (hole && area > largest && walk + path) return;
      // An island lies between carriageways; what's in the bend of a corner is the ground beyond it, unless that's one.
      if (!hole && walk + path === 0 && round(open) > road * beyond) return void bends.push(patch);
      // By a path alone it's the park's or the yard's own ground, and between a car park's rows the map's.
      if (!hole && path && !walk && !cycles) return;
      const parking = !street && walk + path === 0;
      if (parking && area > largestInside) return;
      const out = parking ? driven : walk + path === 0 ? island : walk * 2 >= path ? paved : round(town) || !cycles ? island : green ? mown : grass;
      for (const [y, from, to] of runs) out.span(y, from, to);
    };
    const takeHoles = (within: Bits) => {
      for (const patch of patches(within, largestIsland)) {
        const [west, north, east, south] = patch.box;
        // A hole over the grid's own edge may be anything.
        if (east - west < margin && south - north < margin && west > 0 && north > 0 && east < size - 1 && south < size - 1) take(patch, true);
      }
    };
    takeHoles(free);
    for (const patch of patches(gaps.without(paved).without(grass).without(island).without(mown).without(bed))) take(patch, false);
    all.or(kerbedIn).or(greenIn);
    free.without(kerbedIn).without(greenIn);
    // What's left of a wider one between them, as what's round it now.
    for (const [on, filled] of [
      [walks, paved],
      [paths, grass],
      [roads, island],
      [streets, island],
    ])
      on.or(filled);
    const bent = new Bits();
    for (const { runs } of bends) for (const [y, from, to] of runs) bent.span(y, from, to);
    takeHoles(free.without(paved).without(grass).without(island).without(mown).without(bed).without(scraps).without(bent));
    for (const { runs } of bends)
      if (beside(runs, island)) for (const [y, from, to] of runs) island.span(y, from, to);
    // A lawn the base map draws is grass already.
    grass.without(this.lawns);
    paved.or(this.toTheWalls(all.copy().or(paved).or(grass).or(island), walks.copy().or(paved)));
    // Two carriageways a hand's breadth apart have no island between them:
    // the asphalt goes on across, and over the tip of one that tapers off.
    const broad = island.not().grown(true).not().spread(2).within(island);
    const sliver = new Bits();
    const others = walks.copy().or(paths).or(this.tracks).or(drives).or(paved).or(grass);
    for (const { runs, area } of patches(island.copy().without(broad))) {
      const long = around(runs, carriageways);
      // Carriageways on both its long sides: as many cells of theirs as it has, and few of any other's.
      if (area > 3 && long >= area && around(runs, others) < 2 + long / 20 && between(runs, carriageways, 4)) for (const [y, from, to] of runs) sliver.span(y, from, to);
    }
    broad.or(island).without(sliver);
    // One that lies up to paving is paved as that is: no edge between the two.
    for (const { runs } of patches(broad)) if (around(runs, paved) > 2) for (const [y, from, to] of runs) paved.span(y, from, to);
    broad.without(paved);
    sliver.or(scraps);
    carriageways.or(sliver).or(kerbedIn);
    if (!sliver.empty) this.draw(ground, sliver, carriageways, "asphalt", orderOf(0, "asphalt"));
    // In under the lanes round it; and on from a tip, where they're less than a cell apart for a while, well inside them.
    sliver.or(kerbedIn);
    if (!sliver.empty) sliver.or(sliver.spread(8).within(carriageways.not().grown(false).not()));
    const under = all.or(paved).or(grass).or(island).or(driven).or(this.walls);
    // Past the noses of the grass between lanes: paved as a shoulder is, in under them.
    if (!greenIn.empty) this.draw(ground, greenIn, under, "shoulder");
    if (!mown.empty) this.draw(ground, mown, under.copy().or(verges).or(mown), "verge", vergeOrder);
    this.draw(ground, driven, under, "drive");
    // Each a little in under the next, whose edge towards it is drawn as smooth as any.
    const over = under.copy();
    this.draw(ground, broad, over, "median");
    // Well in under the lanes already, all of it.
    if (!sliver.empty) this.draw(ground, sliver, sliver, "asphalt", orderOf(0, "asphalt"));
    this.draw(ground, bed, under.copy().or(bed), "track");
    const past = broad.empty ? over : over.copy().without(broad);
    this.draw(ground, grass, past, "green");
    this.draw(ground, paved, grass.empty ? past : past.copy().without(grass), "walk");
    layAside();
  }

  private bared: { under: Bits; bare: Bits; beside: Bits } | undefined;
  /** What nothing covers, and that and two cells more. */
  private bareRound(under: Bits) {
    if (this.bared?.under === under) return this.bared;
    const bare = under.not();
    return (this.bared = { under, bare, beside: bare.spread(2) });
  }
  /**
   * Cells drawn row upon row, grown in under what covers their edge; where
   * nothing does, their steps drawn as the smooth line they stand for.
   */
  private draw(ground: Ground, cells: Bits, under: Bits, paint: StreetPaint, order = fillOrder) {
    if (cells.empty) return;
    // Under itself alone it's drawn cell by cell, as it is.
    const plain = cells === under;
    const { bare, beside } = plain ? { bare: cells, beside: cells } : this.bareRound(under);
    const wide = plain ? cells : cells.spread(2);
    const edge = beside.copy().within(cells);
    const past = wide.copy().within(bare);
    const whole = plain ? cells : wide.copy().within(under).without(beside).or(cells).without(edge);
    const unit = (this.box[2] - this.box[0]) / across;
    const place = (x: number, y: number): W => [this.box[0] + (x - margin) * unit, this.box[1] + (y - margin) * unit];
    // A cell over the tile's edge, so no seam shows between it and the next.
    const [first, last] = [margin - 1, margin + across];
    /** Rows one under the other, each no more than a cell further out or in than the last. */
    type Stack = { top: number; from: number[]; to: number[] };
    const put = ({ top, from, to }: Stack) => {
      // The least that holds them all, its sides straight for as long as they're within a cell.
      const rows = from.length;
      const left = (y: number) => Math.min(from[Math.max(0, y - 1)], from[Math.min(rows - 1, y)]);
      const right = (y: number) => Math.max(to[Math.max(0, y - 1)], to[Math.min(rows - 1, y)]) + 1;
      const fits = (a: number, b: number) => {
        const [la, lb, ra, rb] = [left(a), left(b), right(a), right(b)];
        for (let y = a + 1; y < b; y++) {
          const t = (y - a) / (b - a);
          const [l, r] = [left(y) - (la + (lb - la) * t), right(y) - (ra + (rb - ra) * t)];
          if (l < 0 || l > 1 || r > 0 || r < -1) return false;
        }
        return true;
      };
      const ys = [0];
      for (let y = 0; y < rows; ) {
        let next = Math.min(rows, y + 1);
        while (next < rows && next - y < 40 && fits(y, next + 1)) next++;
        ys.push((y = next));
      }
      ground.strip(
        order,
        ys.map((y) => place(left(y), top + y)),
        ys.map((y) => place(right(y), top + y)),
        paint,
      );
    };
    let open: Stack[] = [];
    for (let y = first; y <= last + 1; y++) {
      const next: Stack[] = [];
      if (y <= last)
        whole.runs(y, (a, b) => {
          const [from, to] = [Math.max(a, first), Math.min(b, last)];
          if (from > to) return;
          const above = open.findIndex((one) => Math.abs(one.from[one.from.length - 1] - from) <= 1 && Math.abs(one.to[one.to.length - 1] - to) <= 1);
          if (above < 0) return void next.push({ top: y, from: [from], to: [to] });
          const [stack] = open.splice(above, 1);
          stack.from.push(from);
          stack.to.push(to);
          next.push(stack);
        });
      for (const stack of open) put(stack);
      open = next;
    }
    if (plain) return;
    // How much more than half of what's round a cell's corner is covered, -8 to 8, at its cell's top and bottom.
    const cover = (x: number, y: number) => under.square(x - 2, y - 2) - 8;
    /** A cell's covered part, by its corners' covers from the top left round; whether it's all of it, which is left to be drawn with the next. */
    const step = (x: number, y: number, covers: readonly [number, number, number, number]) => {
      if (covers.every((one) => one >= 0)) return true;
      const corners = [
        [x, y],
        [x + 1, y],
        [x + 1, y + 1],
        [x, y + 1],
      ] as const;
      const shape: W[] = [];
      for (const [i, [cx, cy]] of corners.entries()) {
        const j = (i + 1) % 4;
        if (covers[i] >= 0) shape.push(place(cx, cy));
        if (covers[i] >= 0 === covers[j] >= 0) continue;
        const share = covers[i] / (covers[i] - covers[j]);
        shape.push(place(cx + (corners[j][0] - cx) * share, cy + (corners[j][1] - cy) * share));
      }
      if (shape.length > 2) ground.fan(order, shape, paint);
      return false;
    };
    // Along a street's own edge too, which runs through its cells: no notch where the two meet.
    const joint = wide.within(beside).within(under);
    const steps = edge.or(past).or(joint);
    for (let y = first; y <= last; y++)
      steps.runs(y, (from, to) => {
        const end = Math.min(to, last);
        let x = Math.max(from, first);
        let [top, bottom] = [cover(x, y), cover(x, y + 1)];
        // Those side by side that are covered whole are drawn as one.
        let start = -1;
        for (; x <= end; x++) {
          const [nextTop, nextBottom] = [cover(x + 1, y), cover(x + 1, y + 1)];
          const whole = step(x, y, [top, nextTop, nextBottom, bottom]);
          [top, bottom] = [nextTop, nextBottom];
          if (whole && start < 0) start = x;
          if (start >= 0 && (!whole || x === end)) {
            const past = whole ? x + 1 : x;
            ground.fan(order, [place(start, y), place(past, y), place(past, y + 1), place(start, y + 1)], paint);
            start = -1;
          }
        }
      });
  }
}
