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
import type { W } from "./street-line";
import { type StreetPaint, orderOf } from "./street-look";

/** Cells across a tile, 0.6 m each in Norway's south, and round it, so two tiles agree on what lies over their edge. */
const across = 1024;
const margin = 96;
/** The widest gap filled is twice this, in cells: some 8 m. */
const reach = 7;
/** The largest hole filled, in cells: some 350 square metres; an island with nothing but road round it, 1500; one with no road by it, 60. */
const largest = 1000;
const largestIsland = 4200;
const largestInside = 160;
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

class Bits {
  constructor(readonly rows = new Int32Array(words * size)) {}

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
    return new Bits(this.rows.slice());
  }
  not() {
    const out = new Bits();
    const [from, to] = [this.rows, out.rows];
    for (let i = 0; i < to.length; i++) to[i] = ~from[i];
    return out;
  }
  get empty() {
    return !this.rows.some(Boolean);
  }

  /** Grown `by` cells left and right (1 or 2). */
  private across(by: number) {
    const out = new Bits();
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
    const out = new Bits();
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
/** Whether any does. */
const beside = (runs: Patch["runs"], on: Bits) => runs.some(([y, from, to]) => on.count(y - 1, from, to) || on.count(y + 1, from, to) || on.count(y, from - 1, from - 1) || on.count(y, to + 1, to + 1));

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

/** What the streets' shapes are laid out on: a `Ground` that keeps what's on the ground itself, by what it is. */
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
  /** Whether what's laid now has a kerb with a sidewalk past it. */
  kerbed = false;
  constructor(readonly box: Box) {}

  /** The box its shapes matter in: the tile and its margin. */
  static around([west, north, east, south]: Box): Box {
    const pad = ((east - west) / across) * margin;
    return [west - pad, north - pad, east + pad, south + pad];
  }

  private bits(paint: StreetPaint) {
    if (paint === "drive") return this.drives;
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
    let [ax, ay] = this.cell(left[0]);
    let [bx, by] = this.cell(right[0]);
    for (let i = 1; i < left.length; i++) {
      const [cx, cy] = this.cell(left[i]);
      const [dx, dy] = this.cell(right[i]);
      bits.triangle(ax, ay, bx, by, dx, dy);
      bits.triangle(ax, ay, dx, dy, cx, cy);
      [ax, ay, bx, by] = [cx, cy, dx, dy];
    }
  }
  fan(_: number, points: readonly W[], paint: StreetPaint) {
    const bits = this.bits(paint);
    if (!bits) return;
    const cells = points.map((point) => this.cell(point));
    for (let i = 2; i < cells.length; i++) bits.triangle(...cells[0], ...cells[i - 1], ...cells[i]);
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
    const { town, drives, walks, cycleways } = this;
    const carriageways = this.roads.copy().or(town);
    const streets = carriageways.copy().or(this.tracks);
    const roads = streets.copy().or(drives);
    const paths = this.paths.or(cycleways).or(this.shared);
    const all = roads.copy().or(walks).or(paths);
    const free = all.not();
    // Closed: grown, then what's round it grown back.
    const open = all.spread(reach).not().spread(reach).within(free);
    const gaps = free.copy().without(open);
    const [paved, grass, island, driven] = [new Bits(), new Bits(), new Bits(), new Bits()];
    /** Filled whole, as what it has round it: paving by a sidewalk, grass by a cycleway out of town, else an island. */
    const bends: Patch[] = [];
    const take = (patch: Patch, hole: boolean) => {
      const { runs, area } = patch;
      const round = (on: Bits) => around(runs, on);
      const [road, street, walk, path, cycles] = [round(roads), round(streets), round(walks), round(paths), round(cycleways) + round(this.shared)];
      const least = (road + walk + path) * roadside;
      // Along a road, or between a cycleway and its sidewalk; not where a driveway comes in to one.
      if (!hole && road && !street) return;
      if (road < least && !(walk >= least && round(cycleways) >= least) && !(hole && area <= largestInside)) return;
      if (hole && area > largest && walk + path) return;
      // An island lies between carriageways; what's in the bend of a corner is the ground beyond it, unless that's one.
      if (!hole && walk + path === 0 && round(open) > road * beyond) return void bends.push(patch);
      // By a path alone it's the park's or the yard's own ground, and between a car park's rows the map's.
      if (!hole && path && !walk && !cycles) return;
      const parking = !street && walk + path === 0;
      if (parking && area > largestInside) return;
      const out = parking ? driven : walk + path === 0 ? island : walk * 2 >= path ? paved : round(town) || !cycles ? island : grass;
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
    for (const patch of patches(gaps.without(paved).without(grass).without(island))) take(patch, false);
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
    takeHoles(free.without(paved).without(grass).without(island).without(bent));
    for (const { runs } of bends)
      if (beside(runs, island)) for (const [y, from, to] of runs) island.span(y, from, to);
    // A lawn the base map draws is grass already.
    grass.without(this.lawns);
    paved.or(this.toTheWalls(all.copy().or(paved).or(grass).or(island), walks.copy().or(paved)));
    // Two carriageways a hand's breadth apart have no island between them:
    // the asphalt goes on across, and over the tip of one that tapers off.
    const broad = island.not().grown(true).not().spread(2).within(island);
    const sliver = new Bits();
    for (const { runs, area } of patches(island.copy().without(broad))) {
      const long = around(runs, carriageways);
      // Carriageways on both its long sides: as many cells of theirs as it has, and few of any other's.
      if (area > 3 && long >= area && (around(runs, walks) + around(runs, paths) + around(runs, this.tracks)) * 5 < long) for (const [y, from, to] of runs) sliver.span(y, from, to);
    }
    broad.or(island).without(sliver);
    const under = all.or(paved).or(grass).or(island).or(driven).or(this.walls);
    this.draw(ground, driven, under, "drive");
    this.draw(ground, broad, under, "median");
    this.draw(ground, sliver, under, "asphalt", orderOf(0, "asphalt"));
    this.draw(ground, grass, under, "green");
    this.draw(ground, paved, under, "walk");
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
  private draw(ground: Ground, cells: Bits, under: Bits, paint: StreetPaint, order = orderOf(0, "ground")) {
    if (cells.empty) return;
    const { bare, beside } = this.bareRound(under);
    const wide = cells.spread(2);
    const edge = beside.copy().within(cells);
    const past = wide.copy().within(bare);
    const whole = wide.copy().within(under).without(beside).or(cells).without(edge);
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
