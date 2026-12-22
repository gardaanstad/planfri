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

class Bits {
  readonly rows = new Uint32Array(words * size);

  span(y: number, from: number, to: number) {
    if (y < 0 || y >= size) return;
    const [a, b] = [Math.max(0, from), Math.min(size - 1, to)];
    if (a > b) return;
    const [first, last] = [a >> 5, b >> 5];
    const head = 0xffffffff << (a & 31);
    const tail = 0xffffffff >>> (31 - (b & 31));
    const row = y * words;
    if (first === last) this.rows[row + first] |= head & tail;
    else {
      this.rows[row + first] |= head;
      for (let i = first + 1; i < last; i++) this.rows[row + i] = 0xffffffff;
      this.rows[row + last] |= tail;
    }
  }

  /** A convex shape, by the cells whose middle it covers. */
  shape(points: readonly (readonly [number, number])[]) {
    let top = Infinity;
    let bottom = -Infinity;
    for (const [, y] of points) {
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
    for (let y = Math.max(0, Math.ceil(top - 0.5)); y <= Math.min(size - 1, Math.floor(bottom - 0.5)); y++) {
      let left = Infinity;
      let right = -Infinity;
      for (let i = 0; i < points.length; i++) {
        const a = points[i];
        const b = points[i + 1 === points.length ? 0 : i + 1];
        if (a[1] > y + 0.5 === b[1] > y + 0.5) continue;
        const x = a[0] + ((y + 0.5 - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
        if (x < left) left = x;
        if (x > right) right = x;
      }
      if (left <= right) this.span(y, Math.ceil(left - 0.5), Math.floor(right - 0.5));
    }
  }

  /** Any shape with its holes, by the cells whose middle it covers. */
  area(rings: readonly (readonly (readonly [number, number])[])[]) {
    const crossings = new Map<number, number[]>();
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
        const [top, low] = a[1] < b[1] ? [a, b] : [b, a];
        for (let y = Math.max(0, Math.ceil(top[1] - 0.5)); y < Math.min(size, low[1] - 0.5); y++) {
          const x = top[0] + ((y + 0.5 - top[1]) * (low[0] - top[0])) / (low[1] - top[1]);
          const row = crossings.get(y);
          if (row) row.push(x);
          else crossings.set(y, [x]);
        }
      }
    for (const [y, xs] of crossings) {
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) this.span(y, Math.ceil(xs[i] - 0.5), Math.floor(xs[i + 1] - 0.5));
    }
  }

  or({ rows }: Bits) {
    for (let i = 0; i < rows.length; i++) this.rows[i] |= rows[i];
    return this;
  }
  within({ rows }: Bits) {
    for (let i = 0; i < rows.length; i++) this.rows[i] &= rows[i];
    return this;
  }
  without({ rows }: Bits) {
    for (let i = 0; i < rows.length; i++) this.rows[i] &= ~rows[i];
    return this;
  }
  copy() {
    const out = new Bits();
    out.rows.set(this.rows);
    return out;
  }

  /** Grown by a cell to every side, by the corners too when `round` is off: turn and turn about, it grows nearly round. */
  grown(round: boolean) {
    const out = new Bits();
    const from = this.rows;
    const wide = round ? from : new Uint32Array(from.length);
    for (let y = 0; y < size; y++)
      for (let i = y * words, end = i + words; i < end; i++) {
        const now = from[i];
        const sides = now | (now << 1) | (now >>> 1) | (i > end - words ? from[i - 1] >>> 31 : 0) | (i < end - 1 ? from[i + 1] << 31 : 0);
        if (!round) wide[i] = sides;
        out.rows[i] = sides;
      }
    for (let i = 0; i < from.length; i++) {
      if (i >= words) out.rows[i] |= wide[i - words];
      if (i < from.length - words) out.rows[i] |= wide[i + words];
    }
    return out;
  }
  spread(cells: number) {
    let out = this.grown(true);
    for (let k = 1; k < cells; k++) out = out.grown(k % 2 === 0);
    return out;
  }
  not() {
    const out = new Bits();
    for (let i = 0; i < this.rows.length; i++) out.rows[i] = ~this.rows[i];
    return out;
  }
  has(x: number, y: number) {
    return (this.rows[y * words + (x >> 5)] >>> (x & 31)) & 1;
  }

  /** The runs of set cells in a row, one after another: where each starts and ends. */
  runs(y: number, visit: (from: number, to: number) => void) {
    let from = -1;
    for (let i = 0; i < words; i++) {
      const word = this.rows[y * words + i];
      // A word all set or all clear carries on what was.
      if (word === (from >= 0 ? 0xffffffff : 0)) continue;
      for (let bit = 0; bit < 32; bit++) {
        const on = (word >>> bit) & 1;
        if (on && from < 0) from = i * 32 + bit;
        else if (!on && from >= 0) {
          visit(from, i * 32 + bit - 1);
          from = -1;
        }
      }
    }
    if (from >= 0) visit(from, size - 1);
  }

  count(y: number, from: number, to: number) {
    let sum = 0;
    if (y < 0 || y >= size) return 0;
    for (let x = Math.max(0, from); x <= Math.min(size - 1, to); x++) sum += this.has(x, y);
    return sum;
  }
}

/** How many cells of a grid lie right by a patch's own. */
const around = (runs: Patch["runs"], on: Bits) =>
  runs.reduce((sum, [y, from, to]) => sum + on.count(y - 1, from, to) + on.count(y + 1, from, to) + on.count(y, from - 1, from - 1) + on.count(y, to + 1, to + 1), 0);

type Patch = { runs: [y: number, from: number, to: number][]; area: number; box: [number, number, number, number] };
/** What hangs together of a grid, side by side. */
function patches(bits: Bits): Patch[] {
  const parent: number[] = [];
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const runs: [number, number, number][] = [];
  let above: number[] = [];
  for (let y = 0; y < size; y++) {
    const here: number[] = [];
    let k = 0;
    bits.runs(y, (from, to) => {
      const id = runs.push([y, from, to]) - 1;
      parent.push(id);
      here.push(id);
      while (k < above.length && runs[above[k]][2] < from) k++;
      for (let j = k; j < above.length && runs[above[j]][1] <= to; j++) parent[find(above[j])] = find(id);
    });
    above = here;
  }
  const out = new Map<number, Patch>();
  for (const [id, run] of runs.entries()) {
    const [y, from, to] = run;
    const root = find(id);
    let patch = out.get(root);
    if (!patch) out.set(root, (patch = { runs: [], area: 0, box: [from, y, to, y] }));
    patch.runs.push(run);
    patch.area += to - from + 1;
    const { box } = patch;
    if (from < box[0]) box[0] = from;
    if (to > box[2]) box[2] = to;
    if (y > box[3]) box[3] = y;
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
    let [a, b] = [this.cell(left[0]), this.cell(right[0])];
    for (let i = 1; i < left.length; i++) {
      const [c, d] = [this.cell(left[i]), this.cell(right[i])];
      bits.shape([a, b, d]);
      bits.shape([a, d, c]);
      [a, b] = [c, d];
    }
  }
  fan(_: number, points: readonly W[], paint: StreetPaint) {
    const bits = this.bits(paint);
    if (!bits) return;
    const cells = points.map((point) => this.cell(point));
    for (let i = 2; i < cells.length; i++) bits.shape([cells[0], cells[i - 1], cells[i]]);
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
    for (const { runs } of patches(gaps)) {
      const by = (on: Bits) => runs.some(([y, from, to]) => on.count(y - 1, from, to) + on.count(y + 1, from, to) + on.count(y, from - 1, from - 1) + on.count(y, to + 1, to + 1));
      if (by(walls) && by(walks)) for (const [y, from, to] of runs) out.span(y, from, to);
    }
    // And the pockets that leaves between them, where a wall steps back a little.
    for (const { runs, area, box: [west, north, east, south] } of patches(all.copy().or(out).or(walls).or(lawns).not())) {
      if (area > pocket || west < 1 || north < 1 || east > size - 2 || south > size - 2) continue;
      if (runs.some(([y, from, to]) => out.count(y - 1, from, to) + out.count(y + 1, from, to) + out.count(y, from - 1, from - 1) + out.count(y, to + 1, to + 1))) for (const [y, from, to] of runs) out.span(y, from, to);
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
      for (const patch of patches(within)) {
        const [west, north, east, south] = patch.box;
        // A hole over the grid's own edge may be anything.
        if (patch.area <= largestIsland && east - west < margin && south - north < margin && west > 0 && north > 0 && east < size - 1 && south < size - 1) take(patch, true);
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
      if (runs.some(([y, from, to]) => island.count(y - 1, from, to) + island.count(y + 1, from, to) + island.count(y, from - 1, from - 1) + island.count(y, to + 1, to + 1)))
        for (const [y, from, to] of runs) island.span(y, from, to);
    // A lawn the base map draws is grass already.
    grass.without(this.lawns);
    paved.or(this.toTheWalls(all.copy().or(paved).or(grass).or(island), walks.copy().or(paved)));
    // Two carriageways a hand's breadth apart have no island between them:
    // the asphalt goes on across, and over the tip of one that tapers off.
    const broad = island.not().grown(true).not().spread(2).within(island);
    const sliver = new Bits();
    for (const { runs, area } of patches(island.copy().without(broad))) {
      const beside = around(runs, carriageways);
      // Carriageways on both its long sides: as many cells of theirs as it has, and few of any other's.
      if (area > 3 && beside >= area && (around(runs, walks) + around(runs, paths) + around(runs, this.tracks)) * 5 < beside) for (const [y, from, to] of runs) sliver.span(y, from, to);
    }
    broad.or(island).without(sliver);
    const under = all.or(paved).or(grass).or(island).or(driven).or(this.walls);
    this.draw(ground, driven, under, "drive");
    this.draw(ground, broad, under, "median");
    this.draw(ground, sliver, under, "asphalt", orderOf(0, "asphalt"));
    this.draw(ground, grass, under, "green");
    this.draw(ground, paved, under, "walk");
  }

  /**
   * Cells drawn row upon row, grown in under what covers their edge; where
   * nothing does, their steps drawn as the smooth line they stand for.
   */
  private draw(ground: Ground, cells: Bits, under: Bits, paint: StreetPaint, order = orderOf(0, "ground")) {
    const bare = under.not();
    const beside = bare.spread(2);
    const edge = beside.copy().within(cells);
    const past = cells.spread(2).within(bare);
    const whole = cells.spread(2).within(under).without(beside).or(cells).without(edge);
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
    // How much round a cell's corner is covered, 0 to 16.
    const cover = (x: number, y: number) => under.count(y - 2, x - 2, x + 1) + under.count(y - 1, x - 2, x + 1) + under.count(y, x - 2, x + 1) + under.count(y + 1, x - 2, x + 1);
    const step = (x: number, y: number) => {
      const corners = [
        [x, y],
        [x + 1, y],
        [x + 1, y + 1],
        [x, y + 1],
      ] as const;
      const covers = corners.map(([cx, cy]) => cover(cx, cy) - 8);
      const shape: W[] = [];
      for (const [i, [cx, cy]] of corners.entries()) {
        const j = (i + 1) % 4;
        if (covers[i] >= 0) shape.push(place(cx, cy));
        if (covers[i] >= 0 === covers[j] >= 0) continue;
        const share = covers[i] / (covers[i] - covers[j]);
        shape.push(place(cx + (corners[j][0] - cx) * share, cy + (corners[j][1] - cy) * share));
      }
      if (shape.length > 2) ground.fan(order, shape, paint);
    };
    // Along a street's own edge too, which runs through its cells: no notch where the two meet.
    const joint = cells.spread(2).within(beside).within(under);
    const steps = edge.or(past).or(joint);
    for (let y = first; y <= last; y++)
      steps.runs(y, (from, to) => {
        for (let x = Math.max(from, first); x <= Math.min(to, last); x++) step(x, y);
      });
  }
}
