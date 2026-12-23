/**
 * Where the transit layer's names and badges go: worked out for a half zoom
 * step at a time, a square of the world some screens across at a time
 * (`cellsAbout`), and kept. A name's place depends on the step alone, never
 * on the view, so names stand still as the map pans, there before their
 * stations come into view.
 *
 * Stations take their room first, every one. Then their names, most
 * important first, each where it covers the least of the lines among the
 * places clear of what's placed: first off the ends of the station's pill,
 * past the strands it lies across, then to its sides. One whose every place
 * lies across lines waits for the map to come closer, unless it's a hub's.
 * Then the badges and plates, evenly along each line, where there's room.
 *
 * Pure: letters.ts measures, marks.ts draws.
 */
import type { StationPoint } from "../../../lib/transit-network";
import type { TransitMode } from "../../../lib/transit";
import { type Box, BoxGrid } from "../boxes";

/** Zoom steps names and badges are placed for, two to a zoom. */
export const stepOf = (zoom: number) => Math.floor(zoom * 2) / 2;

/** What a station's pill measures at a step, in pixels. */
export type PillSize = { spacing: number; thickness: number };

export type NameToPlace = {
  station: StationPoint;
  /** Its size as written, on one line or two. */
  width: number;
  height: number;
  /** Placed before the others, and wherever there's room: a line brought out names its stations. */
  first: boolean;
  /** How many lines call there: among stations of a rank, the busiest are named first. */
  calls: number;
};
export type PlacedName = { name: NameToPlace; x: number; y: number };

/** `box`: the line's extent on the world. */
export type BadgeToPlace = { points: readonly number[]; box: readonly number[]; spacing: number; width: number; height: number };
export type PlacedBadge<Badge> = { badge: Badge; x: number; y: number };

/** A line's stretches, to find those near a place: a grid over the world. */
export class LineGrid {
  /** Each cell's stretches: x0, y0, x1, y1 and the line's number, in turn. */
  private cells = new Map<number, number[]>();
  /** A cell's side in zoom 0's pixels: some 2 km at Oslo. */
  private static cell = 1 / 32;

  constructor(readonly lines: { mode: TransitMode; strands: { at: number }[]; points: readonly number[] }[]) {
    const { cell } = LineGrid;
    lines.forEach(({ points }, line) => {
      for (let i = 2; i < points.length; i += 2) {
        const [x0, y0, x1, y1] = [points[i - 2], points[i - 1], points[i], points[i + 1]];
        for (let x = Math.floor(Math.min(x0, x1) / cell); x <= Math.floor(Math.max(x0, x1) / cell); x++)
          for (let y = Math.floor(Math.min(y0, y1) / cell); y <= Math.floor(Math.max(y0, y1) / cell); y++) {
            const key = x * 100_003 + y;
            const own = this.cells.get(key);
            if (own) own.push(x0, y0, x1, y1, line);
            else this.cells.set(key, [x0, y0, x1, y1, line]);
          }
      }
    });
  }

  /** How many pixels of lines run through a box (in the step's pixels), each line's stretches as wide as `halfWidth` says; 0 for one not drawn. */
  under(box: Box, scale: number, halfWidth: (line: number) => number) {
    const { cell } = LineGrid;
    const side = cell * scale;
    // Far out a cell is less than a letter: what's under a name is most of a city.
    let total = 0;
    const seen = new Set<string>();
    const many = (box[2] - box[0]) / side > 1;
    for (let x = Math.floor((box[0] - 8) / side); x <= Math.floor((box[2] + 8) / side); x++)
      for (let y = Math.floor((box[1] - 8) / side); y <= Math.floor((box[3] + 8) / side); y++) {
        const own = this.cells.get(x * 100_003 + y);
        if (!own) continue;
        for (let i = 0; i < own.length; i += 5) {
          const half = halfWidth(own[i + 4]);
          if (half <= 0) continue;
          const length = clipped(own[i] * scale, own[i + 1] * scale, own[i + 2] * scale, own[i + 3] * scale, box[0] - half, box[1] - half, box[2] + half, box[3] + half);
          if (!length) continue;
          // A stretch across two cells is in both.
          const key = `${own[i]} ${own[i + 1]} ${own[i + 4]}`;
          if (many || own.length > 5) {
            if (seen.has(key)) continue;
            seen.add(key);
          }
          total += length;
        }
      }
    return total;
  }
}

/** How much of a segment lies in a box. */
function clipped(x0: number, y0: number, x1: number, y1: number, left: number, top: number, right: number, bottom: number) {
  if ((x0 < left && x1 < left) || (x0 > right && x1 > right) || (y0 < top && y1 < top) || (y0 > bottom && y1 > bottom)) return 0;
  const [dx, dy] = [x1 - x0, y1 - y0];
  let from = 0;
  let to = 1;
  for (const [d, low, high] of [
    [dx, left - x0, right - x0],
    [dy, top - y0, bottom - y0],
  ]) {
    if (d === 0) {
      if (low > 0 || high < 0) return 0;
      continue;
    }
    const [a, b] = d > 0 ? [low / d, high / d] : [high / d, low / d];
    from = Math.max(from, a);
    to = Math.min(to, b);
    if (from >= to) return 0;
  }
  return Math.hypot(dx, dy) * (to - from);
}

/** Room between a pill's end and its name. */
const gap = 5;
/** Room around a name others keep out of. */
const padding = 2;
/** How far a project's name keeps from another's, to its sides and over and under it: a few stand out, where a crowd of them would hide the map. */
const titlesApart = [34, 26];

export type Placing<Badge> = {
  names: PlacedName[];
  badges: PlacedBadge<Badge>[];
};

/** How big a square is placed at once, in the step's pixels; and how far around it is looked at, for what's just past its edge to make room alike on either side. */
const cellSize = 4096;
const cellMargin = 360;
/** The squares about a view, some of it past its edges: each by its place in a step's grid. */
export function cellsAbout([x0, y0, x1, y1]: Box, zoom: number): [x: number, y: number][] {
  const side = cellSize / 2 ** zoom;
  const cells: [number, number][] = [];
  for (let x = Math.floor(x0 / side); x <= Math.floor(x1 / side); x++) for (let y = Math.floor(y0 / side); y <= Math.floor(y1 / side); y++) cells.push([x, y]);
  return cells;
}

export function place<Badge extends BadgeToPlace>(input: {
  /** The step's zoom, and which square of it. */
  zoom: number;
  cell: readonly [x: number, y: number];
  stations: StationPoint[];
  pill: (station: StationPoint) => PillSize;
  names: NameToPlace[];
  badges: Badge[];
  /** What else stands on the map, kept clear of: each a place on the world and its box about it, in pixels. */
  marks?: readonly (readonly [x: number, y: number, x0: number, y0: number, x1: number, y1: number])[];
  lines: LineGrid;
  /** Half a line's width with its strands, in pixels; 0 where it isn't drawn at the step. */
  halfWidth: (line: number) => number;
}): Placing<Badge> {
  const { stations, pill, lines, halfWidth } = input;
  const scale = 2 ** input.zoom;
  const [left, top] = input.cell.map((at) => at * cellSize);
  const within = (x: number, y: number, margin: number) => x >= left - margin && y >= top - margin && x < left + cellSize + margin && y < top + cellSize + margin;
  const taken = new BoxGrid();
  // The pills, in as many squares as they have strands.
  for (const station of stations) {
    const [x, y] = [station.x * scale, station.y * scale];
    if (!within(x, y, cellMargin)) continue;
    const { spacing, thickness } = pill(station);
    const [ux, uy] = across(station);
    const half = thickness / 2 + 1;
    for (let slot = 0; slot < station.strands; slot++) {
      const d = (slot - (station.strands - 1) / 2 + station.shift) * spacing;
      taken.add([x + ux * d - half, y + uy * d - half, x + ux * d + half, y + uy * d + half]);
    }
  }

  for (const [wx, wy, x0, y0, x1, y1] of input.marks ?? []) {
    const [x, y] = [wx * scale, wy * scale];
    if (within(x, y, cellMargin)) taken.add([x + x0, y + y0, x + x1, y + y1]);
  }

  const placed: PlacedName[] = [];
  const titles = new BoxGrid();
  // Far out, a city's stations stand on top of each other: its busiest is named for them.
  const apart = input.zoom < 9 ? 44 : 0;
  const queue = input.names.filter(({ station: { x, y } }) => within(x * scale, y * scale, cellMargin)).sort((a, b) => Number(b.first) - Number(a.first) || b.station.rank - a.station.rank || b.calls - a.calls || a.station.id - b.station.id);
  for (const name of queue) {
    const { station, width, height } = name;
    const { spacing, thickness } = pill(station);
    const [x, y] = [station.x * scale, station.y * scale];
    if (apart && placed.some(({ name: { station: other } }) => Math.abs(other.x * scale - x) < apart && Math.abs(other.y * scale - y) < apart)) continue;
    const [ux, uy] = across(station);
    const off = station.shift * spacing;
    const length = ((station.strands - 1) * spacing + thickness) / 2 + gap;
    const [w, h] = [width / 2, height / 2];
    let best: { dx: number; dy: number; cost: number; under: number } | null = null;
    const attempt = (dx: number, dy: number, cost: number) => {
      if (best && cost >= best.cost) return;
      const box: Box = [x + dx - w - padding, y + dy - h - padding, x + dx + w + padding, y + dy + h + padding];
      if (!taken.free(box) || (station.title && !titles.free([box[0] - titlesApart[0], box[1] - titlesApart[1], box[2] + titlesApart[0], box[3] + titlesApart[1]]))) return;
      const under = lines.under([x + dx - w, y + dy - h, x + dx + w, y + dy + h], scale, halfWidth);
      const total = cost + under;
      if (!best || total < best.cost) best = { dx, dy, cost: total, under };
    };
    // Off the pill's ends: the one to the right first, or below where the pill stands up.
    const turn = ux > 0.25 || (Math.abs(ux) <= 0.25 && uy > 0) ? 1 : -1;
    for (const [d, cost] of [
      [turn, 0],
      [-turn, 6],
    ]) {
      const [ex, ey] = [ux * (off + d * length), uy * (off + d * length)];
      const [vx, vy] = [ux * d, uy * d];
      // Its nearest corner at the pill's end; centred on the way out, for a pill that lies flat or stands up.
      attempt(ex + Math.sign(vx) * w * Math.min(1, Math.abs(vx) * 1.5), ey + Math.sign(vy) * h * Math.min(1, Math.abs(vy) * 1.5), cost);
      const out = Math.abs(vx) * w + Math.abs(vy) * h;
      attempt(ex + vx * out, ey + vy * out, cost + 3);
    }
    // To its sides, clear of the pill however it's turned.
    const [cx, cy] = [ux * off, uy * off];
    const [sx, sy] = [Math.abs(ux) * (length - thickness / 2 - gap) + thickness / 2 + gap, Math.abs(uy) * (length - thickness / 2 - gap) + thickness / 2 + gap];
    attempt(cx + sx + w, cy, 4);
    attempt(cx - sx - w, cy, 8);
    attempt(cx, cy + sy + h - 1, 7);
    attempt(cx, cy - sy - h + 1, 9);
    attempt(cx + sx * 0.8 + w, cy - sy * 0.8 - h * 0.6, 10);
    attempt(cx + sx * 0.8 + w, cy + sy * 0.8 + h * 0.6, 10);
    attempt(cx - sx * 0.8 - w, cy - sy * 0.8 - h * 0.6, 13);
    attempt(cx - sx * 0.8 - w, cy + sy * 0.8 + h * 0.6, 13);
    const at = best as { dx: number; dy: number; cost: number; under: number } | null;
    if (!at) continue;
    // Written across lines, it can't be read: later, closer in.
    if (at.under > Math.min(width * 0.45, 26) && station.rank < 4 && !name.first) continue;
    const box: Box = [x + at.dx - w - padding, y + at.dy - h - padding, x + at.dx + w + padding, y + at.dy + h + padding];
    taken.add(box);
    if (station.title) titles.add(box);
    placed.push({ name, x: at.dx, y: at.dy });
  }

  const badges: PlacedBadge<Badge>[] = [];
  for (const badge of input.badges) {
    const { points, box, spacing, width, height } = badge;
    if (box[2] * scale < left - cellMargin || box[0] * scale > left + cellSize + cellMargin || box[3] * scale < top - cellMargin || box[1] * scale > top + cellSize + cellMargin) continue;
    let length = 0;
    for (let i = 2; i < points.length; i += 2) length += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]) * scale;
    if (length < width * 1.4 + 24) continue;
    // Evenly along it; where one's place is taken, a little either way.
    const count = Math.max(1, Math.floor(length / spacing));
    for (const n of inReach(points, scale, length / count, count, within)) {
      const middle = ((n + 0.5) * length) / count;
      const room = Math.min(length / count / 2 - width / 2, spacing / 3);
      for (const step of room > 0 ? [0, 0.4, -0.4, 0.8, -0.8] : [0]) {
        const [px, py] = pointAt(points, (middle + step * room) / scale);
        const [x, y] = [px * scale, py * scale];
        const box: Box = [x - width / 2 - 5, y - height / 2 - 5, x + width / 2 + 5, y + height / 2 + 5];
        if (!taken.free(box)) continue;
        taken.add(box);
        badges.push({ badge, x: px, y: py });
        break;
      }
    }
  }
  // Those past its edge are their own square's.
  return {
    names: placed.filter(({ name: { station } }) => within(station.x * scale, station.y * scale, 0)),
    badges: badges.filter(({ x, y }) => within(x * scale, y * scale, 0)),
  };
}

/** Which of the places evenly along a line, `apart` pixels from each other, may be within reach: a line of Norway's length has fifty thousand, close in. */
function inReach(points: readonly number[], scale: number, apart: number, count: number, within: (x: number, y: number, margin: number) => boolean) {
  const found: number[] = [];
  let before = 0;
  for (let i = 2; i < points.length; i += 2) {
    const length = Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]) * scale;
    // Each place on this stretch: `(n + 0.5) * apart` along the line.
    const last = Math.min(count - 1, Math.floor((before + length) / apart - 0.5));
    for (let n = Math.max(0, Math.ceil(before / apart - 0.5)); n <= last; n++) {
      const t = length ? ((n + 0.5) * apart - before) / length : 0;
      const [x, y] = [points[i - 2] + (points[i] - points[i - 2]) * t, points[i - 1] + (points[i + 1] - points[i - 1]) * t];
      if (found.at(-1) !== n && within(x * scale, y * scale, cellMargin)) found.push(n);
    }
    before += length;
  }
  return found;
}

/** Along a station's pill, across its corridor: a step to the right of the way it's turned (screen axes, y down). */
export function across({ bearing }: { bearing: number }): [number, number] {
  const turn = (bearing * Math.PI) / 180;
  return [Math.cos(turn), Math.sin(turn)];
}

/** The point so far along a line. */
export function pointAt(points: readonly number[], distance: number): [number, number] {
  let left = distance;
  for (let i = 2; i < points.length; i += 2) {
    const [dx, dy] = [points[i] - points[i - 2], points[i + 1] - points[i - 1]];
    const length = Math.hypot(dx, dy);
    if (left <= length && length) return [points[i - 2] + (dx * left) / length, points[i - 1] + (dy * left) / length];
    left -= length;
  }
  return [points[points.length - 2], points[points.length - 1]];
}
