/**
 * OpenStreetMap's streets by tile, as they're read (street-tiles.ts), kept
 * two ways: a tile's mesh, made from what that tile alone holds, which is
 * all it takes (`readTile`, in components/street-maker.ts); and the ways of
 * the tiles something on the page asks about, together, with where they
 * meet (`StreetStore`, in components/street-ways.ts): what's under the
 * pointer, what a section is read off, what a plan crosses.
 */
import { type Box, type Ground, MeshBuilder, type StreetMesh } from "./street-draw";
import type { Point } from "./data";
import { drawnLine } from "./map-drawing/lines";
import type { DrawnRoad } from "./map-drawing/model";
import { joinStreets } from "./map-drawing/joining";
import { layOutline } from "./map-drawing/outline";
import { layTraced } from "./map-drawing/traced";
import { layElements, layRim, within } from "./map-drawing/shapes";
import { clipRing, edgePaintOf, extentOf, grassAlong, type GroundShape, holds, isCrossing, isZebra, layArea, type StreetLine, type StreetSquare, streetLine, streetSquare, streetTileMesh } from "./street-geometry";
import { type Stretch, type W, metresPerWorld, nearest, placeAt, pointOf, worldOf } from "./street-line";
import { tunnels } from "./street-look";
import { StreetNet } from "./street-net";
import { clears, type laid, razes, replacedOn, tracedOn } from "./street-replaced";
import { type StreetContent, type StreetWay, tileKey, tileWorld } from "./street-tiles";

/** How far past a tile's edge a house or a lawn matters to its streets: some 20 m. */
const shapesReach = tileWorld / 32;
/** How far past it the ground between its streets is worked out (street-fill.ts), and half a broad plan. */
const overReach = tileWorld / 4;

/** How far past it what's a project's matters to its outline there: a gap's breadth, and a broad road's half. */
const outlineReach = tileWorld / 12;
/** How far out the grass along a road reaches at a place along it, asked for often. */
function grassOf(net: StreetNet) {
  const known = new Map<StreetLine, ((at: number) => number) | undefined>();
  return (line: StreetLine, at: number) => {
    if (!known.has(line)) known.set(line, grassAlong(line, net)?.(line).eased);
    return known.get(line)?.(at) ?? 0;
  };
}
/** How far past it a drawn road matters to what's drawn in it: as far as a fast road's does (`reachOf` in street-tiles.ts). */
const drawnReach = (tileWorld * 200) / 305;

/** A tile's mesh, the lines of its painted crossings (world pixels), which the map's names keep off, and where streets a plan takes the place of ran, whose names go with them. */
export type StreetTileMesh = StreetMesh & { zebras?: W[][]; unnamed?: Unnamed[]; /** Today's houses that a plan's in the place of, by their rings, holes and all; and the ground they stood on in the tile, for the base map's to be left out there. */ razed?: { houses: GroundShape[]; mask: StreetMesh } };
/** Where a street of a name is gone. */
export type Unnamed = { name: string; line: W[] };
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

/** How near a street a drawn road's end is on it, in degrees: a third of a metre. */
const onWay = 3e-6;
/** A way with a point where drawn roads end on it between two of its own, for the streets to meet there. */
const withEnds = (way: StreetWay, ends: readonly Point[]): StreetWay => {
  const line = way.tags.highway ? pointedAt(way.line, ends) : way.line;
  return line === way.line ? way : { ...way, line };
};
/** A line, its degrees in turn, with those of some places on it that aren't among its points. */
function pointedAt(line: number[], ends: readonly Point[]): number[] {
  for (const [lat, lng] of ends) {
    // Along the meridian and across it alike, near enough.
    const wide = Math.cos((lat * Math.PI) / 180);
    for (let i = 0; i + 3 < line.length; i += 2) {
      const [a, b, c, d] = [line[i], line[i + 1], line[i + 2], line[i + 3]];
      if ((lat < a - onWay && lat < c - onWay) || (lat > a + onWay && lat > c + onWay) || (lng < b - onWay * 3 && lng < d - onWay * 3) || (lng > b + onWay * 3 && lng > d + onWay * 3)) continue;
      const [up, on, y, x] = [c - a, (d - b) * wide, lat - a, (lng - b) * wide];
      const share = (up * y + on * x) / (up * up + on * on || 1);
      if (share <= 0 || share >= 1 || Math.hypot(y - up * share, x - on * share) > onWay || (lat === a && lng === b) || (lat === c && lng === d)) continue;
      line = [...line.slice(0, i + 2), lat, lng, ...line.slice(i + 2)];
      break;
    }
  }
  return line;
}
/** A drawn road with a point where others end on it. */
function roadWithEnds(road: DrawnRoad, ends: readonly Point[]): DrawnRoad {
  const flat = road.line.flat();
  const line = pointedAt(flat, ends);
  return line === flat ? road : { ...road, line: Array.from({ length: line.length / 2 }, (_, i): Point => [line[i * 2], line[i * 2 + 1]]) };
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
  /** Those a street may go on in: not what's only told is gone, nor what's drawn besides roads. */
  const laidThere = near.filter(({ gone, elements, traced }) => !gone && !elements && !traced);
  const traces = near.filter(({ traced }) => traced);
  // A project's drawn roads are streets among them, each by a number no way has.
  const drawn = plans.flatMap((plan, i) => (plan.drawn && meets(plan.box, drawnReach) ? [{ ...plan.drawn, id: -1 - i }] : []));
  const endsOf = ({ road: { line } }: (typeof drawn)[number]) => [line[0], line[line.length - 1]];
  const ends = drawn.flatMap(endsOf);
  const ways: StreetWay[] = [];
  const known = new Map<number, StreetLine>();
  for (const read of content.ways) {
    const way = ends.length ? withEnds(read, ends) : read;
    const square = readWay(way, ({ id, tags, line }) => streetSquare(id, tags, line));
    if (square) squares.push(square);
    const line = readWay(way, ({ id, tags, line }) => streetLine(id, tags, line));
    if (!line) continue;
    ways.push(way);
    known.set(line.id, line);
    const stretches = near.length ? replacedOn(line, near) : [];
    if (stretches.length) hidden.set(line.id, stretches);
  }
  const pointed = drawn.map((one) => ({ ...one, road: roadWithEnds(one.road, drawn.filter((other) => other.road !== one.road && other.road.level === one.road.level).flatMap(endsOf)) }));
  // Today's and the planned meet where they lie now.
  const joined = drawn.length ? joinStreets(ways, known, hidden, pointed) : { ways, planned: [], away: new Map<number, Stretch[]>() };
  for (const [id, stretches] of joined.away) hidden.set(id, [...(hidden.get(id) ?? []), ...stretches]);
  const own = new Set(ways);
  for (const way of joined.ways) {
    const line = own.has(way) ? known.get(way.id) : readWay(way, ({ id, tags, line }) => streetLine(id, tags, line));
    if (!line) continue;
    lines.push(line);
    net.add(line);
  }
  if (hidden.size) net.hide(hidden);
  for (const { road, status, strips, id } of joined.planned) {
    const line = drawnLine(road, id, status, strips);
    if (!line) continue;
    lines.push(line);
    net.add(line);
  }
  // What else is drawn there: areas under the streets and over them, lines and things.
  const elements = plans.flatMap(({ elements, box: extent }) => (elements && meets(extent) ? elements.filter((one) => meets(one.box)) : []));
  // Only those on it lie over what's between its streets.
  const over = near.filter(({ reach, drawn, ground }) => reach && !drawn && meets(extentOf(ground.points), overReach));
  return {
    planned: hidden.size || over.length || drawn.length || elements.length || traces.length ? JSON.stringify([[...hidden], traces.map(({ line, status, traced }) => [line, status, traced]), over.map(({ line, reach }) => [line, reach]), drawn, elements.map((one) => ("area" in one ? one.area : "line" in one ? one.line : one.thing))]) : "",
    mesh(round) {
      const cleared = elements.filter(clears);
      // Today's trees go where something else is to be.
      const trees = cleared.length ? content.trees.filter((_, i, all) => { const at = worldOf([all[i - (i % 2)], all[i - (i % 2) + 1]]); return !cleared.some(({ ring }) => holds(ring, at)); }) : content.trees;
      const gone = new Set((round?.walls ?? []).filter((house) => meets(house.box) && razes(house, plans)));
      const by = (shapes: Surroundings["walls"] = []) => shapes.flatMap(({ box, rings }) => (meets(box, shapesReach) ? [rings] : []));
      const mesh = streetTileMesh(tileKey(x, y), box, lines, net, { squares, trees, plans: over, ...((elements.length || drawn.length || traces.length) && {
        draw(mesh: Ground) {
          for (const trace of traces) layTraced(within(mesh, box), box, { line: trace.ground, traced: tracedOn(lines, trace), under: /tunnel/.test(trace.traced!.title), net, paint: edgePaintOf(trace.status!) });
          // What stands on the ground itself, buildings with it, has the project's outline round it.
          const areas = elements.flatMap((one) => ("area" in one && one.level === 0 ? [one] : []));
          const beside = plans.flatMap(({ elements, box: extent }) => (elements && meets(extent, outlineReach) ? elements.flatMap((one) => ("area" in one && one.level === 0 && meets(one.box, outlineReach) ? [one] : [])) : []));
          const planned = lines.filter((line) => line.planned && meets(line.extent, outlineReach));
          const status = planned[0]?.planned ?? plans.find(({ elements }) => elements?.some((one) => areas.includes(one as (typeof areas)[number])))?.status ?? "drawn";
          layOutline(within(mesh, box), box, { lines: planned, net, areas: beside, laid: over, grass: grassOf(net), paint: edgePaintOf(status) });
          layElements(mesh, elements, { box, paved: (at, level) => net.onRoad(at, level, 0) });
        },
      }), walls: by(round?.walls?.filter((house) => !gone.has(house))), lawns: by(round?.lawns) });
      const zebras = lines.flatMap((line) => (isCrossing(line) && isZebra(line) && meets(line.extent) && !net.hiddenOn(line).length ? [line.points] : []));
      const unnamed = [...known.values()].flatMap((line) => (line.tags.name && hidden.has(line.id) && meets(line.extent) ? goneWithout(line, line.tags.name, hidden.get(line.id)!, laidThere) : []));
      // A planned road in the open isn't the tunnel it leads to, which the base map may name all along it.
      for (const line of lines) if (line.planned && line.road && !line.tunnel && line.layer >= 0 && meets(line.extent)) unnamed.push({ name: tunnels, line: line.points });
      return mesh && { ...mesh, ...(gone.size && { razed: { houses: [...gone].map(({ rings }) => rings), mask: maskOf(tileKey(x, y), [...gone], box) } }), ...(zebras.length && { zebras }), ...(unnamed.length && { unnamed }) };
    },
  };
}

/** The ground houses stood on, past the line round each on every zoom (an outline spreads), within a tile. */
function maskOf(key: string, houses: readonly { rings: GroundShape }[], box: Box): StreetMesh {
  const mesh = new MeshBuilder();
  for (const { rings: [ring] } of houses) {
    layArea(mesh, 0, clipRing(ring, box), "building");
    layRim(within(mesh, box), 0, ring, 1 / metresPerWorld(pointOf(ring[0])[0]), 0.05, "outline");
  }
  return mesh.build(`${key} razed`);
}

/** How far off a plan's line, in metres, a street it takes the place of is still the one it's named for, and how much along it. */
const [onLine, alongLine] = [9, 0.94];
/** A street's hidden stretches where the plan isn't that street as it will be: moved aside for the works, or crossing where it's to lie. */
function goneWithout(line: StreetLine, name: string, stretches: readonly Stretch[], plans: LaidPlans): Unnamed[] {
  const out: Unnamed[] = [];
  for (const [from, to] of stretches) {
    let run: W[] = [];
    const count = Math.max(1, Math.ceil((to - from) / 8));
    for (let k = 0; k <= count; k++) {
      const { at, dir } = placeAt(line, from + ((to - from) * k) / count);
      const stays = plans.some(({ ground }) => {
        const foot = nearest(ground, at);
        return !foot.beyond && foot.distance < onLine && Math.abs(foot.dir[0] * dir[0] + foot.dir[1] * dir[1]) > alongLine;
      });
      if (!stays) run.push(at);
      if (!stays && k < count) continue;
      if (run.length > 1) out.push({ name, line: run });
      run = [];
    }
  }
  return out;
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
