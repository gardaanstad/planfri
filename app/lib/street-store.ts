/**
 * OpenStreetMap's streets by tile, as they're read (street-tiles.ts), kept
 * two ways: a tile's mesh, made from what that tile alone holds, which is
 * all it takes (`readTile`, in components/street-maker.ts); and the ways of
 * the tiles something on the page asks about, together, with where they
 * meet (`StreetStore`, in components/street-ways.ts): what's under the
 * pointer, what a section or an intersection is read off, what a plan
 * crosses.
 */
import type { Box, StreetMesh } from "./street-draw";
import { extentOf, type GroundShape, isCrossing, isZebra, type StreetLine, type StreetSquare, streetLine, streetSquare, streetTileMesh } from "./street-geometry";
import type { Stretch, W } from "./street-line";
import { StreetNet } from "./street-net";
import { type laid, replacedOn } from "./street-replaced";
import { type StreetContent, type StreetWay, tileKey, tileWorld } from "./street-tiles";

/** How far past a tile's edge a house or a lawn matters to its streets: some 20 m. */
const shapesReach = tileWorld / 32;
/** How far past it the ground between its streets is worked out (street-fill.ts), and half a broad plan. */
const overReach = tileWorld / 4;

/** A tile's mesh, and the lines of its painted crossings (world pixels), which the map's names keep off. */
export type StreetTileMesh = StreetMesh & { zebras?: W[][] };
/** The base map's houses and lawns round a tile's streets, each with its extent. */
export type Surroundings = Record<"walls" | "lawns", { box: Box; rings: GroundShape }[]>;
/** Plans ready to be asked about many ways. */
export type LaidPlans = ReturnType<typeof laid>;

/** One way that can't be read is one street missing, not its tile. */
function readWay<T>(way: StreetWay, read: (way: StreetWay) => T): T | undefined {
  try {
    return read(way);
  } catch (error) {
    console.error(`OpenStreetMap way ${way.id}`, error);
    return undefined;
  }
}

/** A tile's streets read: what plans do to them, and their mesh. */
export type ReadTile = {
  /** What of it plans take the place of, and what they lay over it: with the same, it's the same mesh. */
  planned: string;
  /** Laid out to the houses and lawns `round` it; none where it draws nothing. */
  mesh: (round?: Surroundings) => StreetTileMesh | undefined;
};
export function readTile({ x, y }: { x: number; y: number }, content: StreetContent, plans: LaidPlans = []): ReadTile {
  const box: Box = [x * tileWorld, y * tileWorld, (x + 1) * tileWorld, (y + 1) * tileWorld];
  const meets = ([west, north, east, south]: Box, reach = 0) => west < box[2] + reach && east > box[0] - reach && north < box[3] + reach && south > box[1] - reach;
  const net = new StreetNet();
  const lines: StreetLine[] = [];
  const squares: StreetSquare[] = [];
  const hidden = new Map<number, readonly Stretch[]>();
  // Those by the tile, by the ground they reach round their lines.
  const near = plans.filter((plan) => meets(plan.box));
  for (const way of content.ways) {
    const square = readWay(way, ({ id, tags, line }) => streetSquare(id, tags, line));
    if (square) squares.push(square);
    const line = readWay(way, ({ id, tags, line }) => streetLine(id, tags, line));
    if (!line) continue;
    lines.push(line);
    net.add(line);
    const stretches = near.length ? replacedOn(line, near) : [];
    if (stretches.length) hidden.set(line.id, stretches);
  }
  if (hidden.size) net.hide(hidden);
  // Only those on it lie over what's between its streets.
  const over = near.filter(({ reach, ground }) => reach && meets(extentOf(ground.points), overReach));
  return {
    planned: hidden.size || over.length ? JSON.stringify([[...hidden], over.map(({ line, reach }) => [line, reach])]) : "",
    mesh(round) {
      const by = (shapes: Surroundings["walls"] = []) => shapes.flatMap(({ box, rings }) => (meets(box, shapesReach) ? [rings] : []));
      const mesh = streetTileMesh(tileKey(x, y), box, lines, net, { squares, trees: content.trees, plans: over, walls: by(round?.walls), lawns: by(round?.lawns) });
      const zebras = lines.flatMap((line) => (isCrossing(line) && isZebra(line) && meets(line.extent) && !net.hiddenOn(line).length ? [line.points] : []));
      return mesh && { ...mesh, ...(zebras.length && { zebras }) };
    },
  };
}

/** The ways of several tiles, each once however many it's in. */
export class StreetStore {
  /** Each tile's ways, by key. */
  private tiles = new Map<string, number[]>();
  /** How many kept tiles hold each way. */
  private owners = new Map<number, number>();
  readonly lines = new Map<number, StreetLine>();
  /** Where the streets read so far meet; a new one as some go. */
  net = new StreetNet();
  private hidden = new Map<number, readonly Stretch[]>();
  /** `plans`: those that show, in place of what they replace. */
  constructor(private plans: LaidPlans = []) {}

  has(key: string) {
    return this.tiles.has(key);
  }
  /** The tiles it holds. */
  keys() {
    return this.tiles.keys();
  }

  take(key: string, { ways }: StreetContent) {
    if (this.tiles.has(key)) return;
    const ids: number[] = [];
    this.tiles.set(key, ids);
    let hid = false;
    for (const way of ways) {
      ids.push(way.id);
      this.owners.set(way.id, (this.owners.get(way.id) ?? 0) + 1);
      if (this.lines.has(way.id)) continue;
      const line = readWay(way, ({ id, tags, line }) => streetLine(id, tags, line));
      if (!line) continue;
      this.lines.set(way.id, line);
      this.net.add(line);
      hid = this.hides(line) || hid;
    }
    if (hid) this.net.hide(this.hidden);
  }

  /** Tiles let go of, and the ways only they held. */
  drop(keys: Iterable<string>) {
    let gone = false;
    for (const key of keys) {
      for (const id of this.tiles.get(key) ?? []) {
        const count = (this.owners.get(id) ?? 1) - 1;
        if (count > 0) this.owners.set(id, count);
        else {
          this.owners.delete(id);
          this.lines.delete(id);
          this.hidden.delete(id);
          gone = true;
        }
      }
      this.tiles.delete(key);
    }
    if (!gone) return;
    this.net = new StreetNet();
    for (const line of this.lines.values()) this.net.add(line);
    this.net.hide(this.hidden);
  }

  /** The plans that show now, in place of what they replace. */
  replace(plans: LaidPlans) {
    this.plans = plans;
    this.hidden.clear();
    for (const line of this.lines.values()) this.hides(line);
    this.net.hide(this.hidden);
  }
  private hides(line: StreetLine) {
    if (!this.plans.length) return false;
    const stretches = replacedOn(line, this.plans);
    if (stretches.length) this.hidden.set(line.id, stretches);
    return stretches.length > 0;
  }

  /** The ways a tile holds, drawn or not. */
  idsIn(key: string): readonly number[] {
    return this.tiles.get(key) ?? [];
  }
}
