/**
 * OpenStreetMap's streets and projects' planned ones as meshes for the map
 * (`components/gl-map/streets.ts` draws them, on either map): Gatebilde's,
 * one a tile, joined where they meet (street-net.ts), and a planned layout
 * laid along its project's line, all with street-draw.ts. Pure: specs and
 * the page share it.
 */
import earcut from "earcut";
import type { Point } from "./data";
import { type Tags, type Turns, fastRoad, isTramTrack, lanesPainted, osmLanes, turnsOf } from "./osm-lanes";
import { type Deck, type Lane, type SectionLayout, carriageCentre, laneOffsets, layoutOf, mainDeck, totalWidth, turnedLayout } from "./street";
import {
  type Box,
  type Course,
  type Ground,
  MeshBuilder,
  type StreetMesh,
  band,
  bar,
  dashes,
  guardHalf,
  kerbWidth,
  layCast,
  layMouth,
  layStreet,
  layTeeth,
  layTunnel,
  parts,
  plant,
  rails,
  raised,
  raisedPaintOf,
  ribbon,
  shape,
} from "./street-draw";
import { FillGrid } from "./street-fill";
import {
  type GroundLine,
  type Run,
  type Stretch,
  type W,
  bearingOf,
  denser,
  distinct,
  groundLine,
  heading,
  lengthOf,
  metresPerWorld,
  nearest,
  opposed,
  outside,
  placeAt,
  pointOf,
  rightOf,
  sectionStretches,
  slice,
  smoothed,
  worldOf,
} from "./street-line";
import { type Lead, easing, jointEdges, leadOver, partEdges, stripsOf } from "./street-course";
import { type StreetPaint, type StreetPhase, castOrder, fillOrder, layerFloor, orderOf, planLayer, treadsOrder, vergeOrder } from "./street-look";
import { deckReach, tubesOf } from "./street-levels";
import { type Gaps, type StreetNet, isRound } from "./street-net";
import { layGore } from "./street-ramps";

// ---------------------------------------------------------------------------
// OpenStreetMap's streets

/** A way read for drawing: its line on the ground, its strips and where on them it lies. */
export type StreetLine = GroundLine & {
  id: number;
  tags: Tags;
  /** Its points as given, `[lat, lng]`: where they're another way's too, the two meet. */
  latlng: Point[];
  /** How far its points reach: west, north, east, south. */
  extent: Box;
  lanes: Lane[];
  centre: number;
  layer: number;
  /** The layer it's told to lie in, where that's under the ground though it's open: drawn on it, but where something goes over it (`StreetNet`). */
  sunk?: number;
  /** How many layers over the ground it is, where that's not its layer: a plan's, drawn over today's. */
  level?: number;
  /** A road (with a carriageway), as opposed to a path or a track. */
  road: boolean;
  /** A driveway, an alley or the like: other roads' lines and lanes run on past it. */
  minor: boolean;
  /** Through a house, or under a roof no longer than one: the street itself, seen through what's over it. */
  covered?: true;
  /** Where it runs under the ground: in the rock, or in a concrete one or under a lid. Drawn faintly, and met by none on the ground. */
  tunnel?: "bore" | "box";
  /** The carriageway's edges, in metres right of the line (the left one negative). */
  kerbs: [left: number, right: number];
  /** A sidewalk lies along it, its own or drawn beside it. */
  kerbed: boolean;
  painted: boolean;
  /** For traffic alone, and driven fast: its lines are longer, its lanes open and close over more metres, and grass runs along it. */
  fast: boolean;
  /** Grass runs along it, on the ground. */
  green?: true;
  turns?: Turns;
};

export const isCrossing = (line: StreetLine) => line.tags.footway === "crossing" || line.tags.cycleway === "crossing";
/** One that's painted: where OpenStreetMap doesn't say, it isn't drawn. */
export const isZebra = (line: StreetLine) => ["marked", "zebra", "uncontrolled", "traffic_signals", "controlled"].includes(line.tags.crossing ?? "");
/** A sidewalk drawn as a way of its own: its width is our guess, and it lies by a kerb. */
export const isSidewalk = (line: StreetLine) => line.tags.footway === "sidewalk" && !line.tags.width;
/** A way for walkers of its own, through a park or a courtyard: laid in gravel's tone, no street's paving. One that follows a kerb is a sidewalk not tagged as one. */
const isPath = (line: StreetLine, net: StreetNet) => {
  let known = pathWays.get(line);
  if (known === undefined) pathWays.set(line, (known = readsAsPath(line, net)));
  return known;
};
const pathWays = new WeakMap<StreetLine, boolean>();
const readsAsPath = (line: StreetLine, net: StreetNet) => {
  if (line.lanes[0].kind !== "walk" || line.lanes.length > 1) return false;
  if (line.tags.highway === "path") return true;
  if (line.tags.highway !== "footway" || line.tags.footway) return false;
  const { at, dir } = placeAt(line, lengthOf(line) / 2);
  const { left, right } = net.kerbsBeside(line, at, dir, line.centre + sidewalkReach);
  return left === undefined && right === undefined;
};
/** How far short of the kerb such a sidewalk may be drawn and still reach it, in metres. */
export const sidewalkReach = 3;

const roadway = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|busway)(_link)?$/;
/** How long a tunnel is before it's more likely bored than built, in metres. */
const longBuilt = 250;
/** How long a roof over a street is before it's a lid, in metres. */
const longRoof = 60;
/** Whether a way runs under the ground as a road does, or only through a house; none for an underpass for walkers or a culvert. */
function coverOf(tags: Tags, length: number): "open" | "covered" | "under" | undefined {
  const [under, roofed] = [Boolean(tags.tunnel && tags.tunnel !== "no"), tags.covered === "yes"];
  if (!under && !roofed) return "open";
  const road = roadway.test(tags.highway ?? "");
  const passage = tags.tunnel === "building_passage" || (!under && length < longRoof);
  if (passage) return road || ["service", "living_street", "pedestrian"].includes(tags.highway ?? "") ? "covered" : undefined;
  return road && tags.tunnel !== "culvert" ? "under" : undefined;
}

const pointsOf = (flat: readonly number[]) => distinct(Array.from({ length: flat.length >> 1 }, (_, i): Point => [flat[i * 2], flat[i * 2 + 1]]));

/** How far points reach: west, north, east, south. */
export function extentOf(points: readonly W[]): Box {
  let [west, north, east, south] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    if (x < west) west = x;
    if (x > east) east = x;
    if (y < north) north = y;
    if (y > south) south = y;
  }
  return [west, north, east, south];
}

/** A square: paved ground with an outline rather than a line, in world pixels. */
export type StreetSquare = { id: number; ring: W[]; paint: "plaza" | "walk" };
/** A way that is one: tagged as an area for walkers. */
export function streetSquare(id: number, tags: Tags, flat: readonly number[]): StreetSquare | undefined {
  if (tags.area !== "yes" || !["pedestrian", "footway"].includes(tags.highway ?? "") || tags.tunnel || (tags.layer && tags.layer !== "0")) return undefined;
  const ring = pointsOf(flat).map(worldOf);
  if (ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
  if (ring.length < 3) return undefined;
  // One without a name is a broad sidewalk as often as a square.
  return { id, ring, paint: tags.highway === "pedestrian" && tags.name ? "plaza" : "walk" };
}

/** A way as Gatebilde reads it; none for one it doesn't draw (walkers' tunnels, areas). */
export function streetLine(id: number, tags: Tags, flat: readonly number[]): StreetLine | undefined {
  if (tags.area === "yes") return undefined;
  const read = osmLanes(tags);
  if (!read?.lanes.length) return undefined;
  const latlng = pointsOf(flat);
  if (latlng.length < 2) return undefined;
  const line = groundLine(latlng);
  const cover = coverOf(tags, lengthOf(line));
  if (!cover) return undefined;
  const under = cover === "under";
  let layer = Number.parseInt(tags.layer ?? "", 10);
  if (!Number.isFinite(layer)) layer = tags.bridge && tags.bridge !== "no" ? 1 : 0;
  const strips = laneOffsets(read.lanes, read.centre);
  const carriage = strips.filter(({ lane }) => !raised(lane));
  const road = !tags.railway && carriage.length > 0;
  const edges = road ? carriage : strips;
  const names = `${tags["tunnel:name"] ?? ""} ${tags.name ?? ""}`;
  const lid = /lokk|kulvert/i.test(names) || tags.covered === "yes" || tags.tunnel === "avalanche_protector";
  const walked = (without: string[]) => ["sidewalk", "sidewalk:both", "sidewalk:left", "sidewalk:right"].some((key) => tags[key] && !without.includes(tags[key]));
  const kerbed = walked(["no", "none"]);
  const fast = road && !walked(["no", "none", "separate"]) && fastRoad(tags);
  const bridge = Boolean(tags.bridge && tags.bridge !== "no");
  return {
    ...line,
    // One called a tunnel is one, in however short pieces it's drawn.
    ...(under && { tunnel: lid || (lengthOf(line) < longBuilt && !/tunnel/i.test(names)) ? "box" : "bore" }),
    id,
    tags,
    latlng,
    extent: extentOf(line.points),
    lanes: read.lanes,
    centre: read.centre,
    layer: under ? layerFloor : Math.max(layerFloor, Math.min(planLayer - 1, layer)),
    road,
    // One for buses or with a tram in it is a street, however it's tagged.
    minor: tags.highway === "service" && !read.lanes.some((lane) => lane.kind === "bus" || lane.rails),
    ...(cover === "covered" && { covered: true as const }),
    kerbs: [edges[0].from, edges[edges.length - 1].to],
    kerbed,
    painted: lanesPainted(tags),
    fast,
    ...(fast && !kerbed && cover === "open" && layer <= 0 && !bridge && { green: true as const }),
    turns: turnsOf(tags),
  };
}

/** An outline's part inside a box (Sutherland–Hodgman): one ring, along the box's edge where it's cut. */
function clipRing(ring: readonly W[], [west, north, east, south]: Box): W[] {
  let out = [...ring];
  for (const [axis, edge, sign] of [
    [0, west, 1],
    [0, east, -1],
    [1, north, 1],
    [1, south, -1],
  ] as const) {
    const from = out;
    out = [];
    for (const [i, b] of from.entries()) {
      const a = from[(i + from.length - 1) % from.length];
      const [ina, inb] = [(a[axis] - edge) * sign >= 0, (b[axis] - edge) * sign >= 0];
      if (ina !== inb) {
        const t = (edge - a[axis]) / (b[axis] - a[axis]);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
      if (inb) out.push(b);
    }
  }
  return out;
}
/** Any shape without holes, in triangles. */
function layArea(ground: Ground, order: number, ring: readonly W[], paint: StreetPaint) {
  if (ring.length < 3) return;
  // From its first point, so what's left of the numbers is where it lies in the shape.
  const [x, y] = ring[0];
  const triangles = earcut(ring.flatMap((point) => [(point[0] - x) * 1e5, (point[1] - y) * 1e5]));
  for (let i = 0; i < triangles.length; i += 3) ground.fan(order, [ring[triangles[i]], ring[triangles[i + 1]], ring[triangles[i + 2]]], paint);
}

/** The parts of a line inside a box, with how far along each point lies. */
function clip(line: Run, [west, north, east, south]: Box): Run[] {
  const runs: Run[] = [];
  let current: Run | undefined;
  for (let i = 0; i < line.points.length - 1; i++) {
    const a = line.points[i];
    const b = line.points[i + 1];
    // Most lie to one side of it.
    if ((a[0] < west && b[0] < west) || (a[0] > east && b[0] > east) || (a[1] < north && b[1] < north) || (a[1] > south && b[1] > south)) {
      current = undefined;
      continue;
    }
    // Liang–Barsky: the share of the segment inside the box, side by side of it.
    let t0 = 0;
    let t1 = 1;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    let out = false;
    for (let side = 0; side < 4; side++) {
      const p = side === 0 ? -dx : side === 1 ? dx : side === 2 ? -dy : dy;
      const q = side === 0 ? a[0] - west : side === 1 ? east - a[0] : side === 2 ? a[1] - north : south - a[1];
      if (p === 0) {
        if (q < 0) out = true;
        continue;
      }
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
    }
    if (out || t0 >= t1) {
      current = undefined;
      continue;
    }
    const length = line.at[i + 1] - line.at[i];
    if (!current || t0 > 0) {
      current = { points: [[a[0] + dx * t0, a[1] + dy * t0]], at: [line.at[i] + length * t0] };
      runs.push(current);
    }
    current.points.push([a[0] + dx * t1, a[1] + dy * t1]);
    current.at.push(line.at[i] + length * t1);
    if (t1 < 1) current = undefined;
  }
  return runs;
}

/** A shape by its rings, holes and all, in world pixels. */
export type GroundShape = readonly (readonly W[])[];
export type TileSurroundings = {
  squares?: readonly StreetSquare[];
  trees?: readonly number[];
  /** What's laid over the streets. */
  plans?: readonly { ground: GroundLine; reach?: readonly [number, number] }[];
  /** The base map's houses, which a sidewalk is paved out to, and its lawns, which it isn't laid over. */
  walls?: readonly GroundShape[];
  lawns?: readonly GroundShape[];
};

/**
 * One tile's mesh of OpenStreetMap's streets: every line's part inside the
 * tile's box (world pixels), cut where the box cuts it so the next tile's
 * carries on from there, the corners where they meet, the ground between
 * them (street-fill.ts), and trees (flat `lat, lng, lat, lng …`). Those of
 * the tiles round it too, to tell what's between them over the tile's edge.
 */
export function streetTileMesh(
  key: string,
  box: Box,
  lines: Iterable<StreetLine>,
  net: StreetNet,
  { squares = [], trees = [], plans = [], walls = [], lawns = [] }: TileSurroundings = {},
) {
  const mesh = new MeshBuilder();
  const grid = new FillGrid(box);
  const wide = FillGrid.around(box);
  laySurfaces(grid, wide, lines, net);
  for (const { ring } of squares) grid.surround("squares", [ring]);
  // A plan laid over them is a street too, for what's between it and today's.
  grid.kerbed = true;
  for (const { ground, reach } of plans) if (reach) for (const run of clip(ground, wide)) band(grid, 0, run, ground.perMetre, reach[0], reach[1], "asphalt");
  for (const rings of walls) grid.surround("walls", rings);
  for (const rings of lawns) grid.surround("lawns", rings);
  grid.fill(mesh);
  const cell = FillGrid.cell(box);
  for (const ring of grid.greens) layArea(mesh, fillOrder, clipRing(ring, [box[0] - cell, box[1] - cell, box[2] + cell, box[3] + cell]), "verge");
  for (const { ring, paint } of squares) layArea(mesh, orderOf(0, "ground"), clipRing(ring, box), paint);
  layStreets(mesh, box, lines, net);
  layTrafficIslands(mesh, box, grid, trees);
  const planted = plantedIslands(mesh, box, trees, net);
  for (let i = 0; i + 1 < trees.length; i += 2) {
    const [x, y] = worldOf([trees[i], trees[i + 1]]);
    // A tree on the edge is one tile's alone.
    if (x < box[0] || x >= box[2] || y < box[1] || y >= box[3]) continue;
    let at = net.beside([x, y], 0);
    // In the middle of a lane, with nothing for it to stand in, it's by the street, which is mapped broader than it is.
    if (at[0] === x && at[1] === y && !planted.has(i) && net.onRoad(at, 0, 0) && !grid.islands.some(({ outer }) => holds(outer, at))) at = net.beside([x, y], 0, Infinity);
    plant(mesh, 0, at, 1 / metresPerWorld(trees[i]), trees[i + 1] * 1e6);
  }
  return mesh.empty ? undefined : mesh.build(key);
}

/** How far apart two trees of one row stand at most, and half an island's width, its kerb with it, in metres. */
const [rowStep, islandHalf] = [22, 1.15];
/**
 * A tree standing in the asphalt stands in something: the strip between a
 * street's two ways, which OpenStreetMap seldom draws. A row of them is one
 * planted strip with round ends, broken where a street or a crossing goes
 * through it.
 */
function plantedIslands(mesh: Ground, box: Box, trees: readonly number[], net: StreetNet): Set<number> {
  /** Which trees, by where they are among them all, stand in one. */
  const planted = new Set<number>();
  const pits = new Map<number, { from: W; to: W; perMetre: number }>();
  const stands: { at: W; perMetre: number; tree: number }[] = [];
  for (let i = 0; i + 1 < trees.length; i += 2) {
    const place = worldOf([trees[i], trees[i + 1]]);
    // One in the tiles round it matters as far as a row reaches in from there.
    const far = (rowStep + 2) / metresPerWorld(trees[i]);
    if (place[0] < box[0] - far || place[0] > box[2] + far || place[1] < box[1] - far || place[1] > box[3] + far) continue;
    const at = net.beside(place, 0);
    if (at === place && net.onRoad(at, 0, 0)) stands.push({ at, perMetre: 1 / metresPerWorld(trees[i]), tree: i });
  }
  const pill = (order: number, a: W, b: W, half: number, perMetre: number, paint: "kerb" | "green") => {
    const turn = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const round = (at: W, from: number): W[] => Array.from({ length: 9 }, (_, k) => [at[0] + Math.cos(from + (k * Math.PI) / 8) * half * perMetre, at[1] + Math.sin(from + (k * Math.PI) / 8) * half * perMetre]);
    mesh.fan(order, [...round(b, turn - Math.PI / 2), ...round(a, turn + Math.PI / 2)], paint);
  };
  const lay = (a: W, b: W, perMetre: number) => {
    // A pair over a tile's edge is one tile's alone.
    const [x, y] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (x < box[0] || x >= box[2] || y < box[1] || y >= box[3]) return;
    pill(orderOf(0, "lines"), a, b, islandHalf, perMetre, "kerb");
    pill(orderOf(0, "detail"), a, b, islandHalf - kerbWidth, perMetre, "green");
  };
  for (const [i, { at: a, perMetre, tree }] of stands.entries()) {
    const along = net.roadDir(a, 0);
    if (!along) continue;
    // The next one down the row, if there's one.
    let next: { at: W; far: number; tree: number } | undefined;
    for (const [j, { at: b, tree }] of stands.entries()) {
      if (i === j) continue;
      const [dx, dy] = [(b[0] - a[0]) / perMetre, (b[1] - a[1]) / perMetre];
      const ahead = dx * along[0] + dy * along[1];
      const aside = Math.abs(dx * along[1] - dy * along[0]);
      if (ahead > 0 && ahead < rowStep && aside < 1.5 + ahead * 0.08 && (!next || ahead < next.far)) next = { at: b, far: ahead, tree };
    }
    const from: W = [a[0] - along[0] * 1.6 * perMetre, a[1] - along[1] * 1.6 * perMetre];
    const to: W = [a[0] + along[0] * 1.6 * perMetre, a[1] + along[1] * 1.6 * perMetre];
    if (!net.passes(from, to, 0)) pits.set(tree, { from, to, perMetre });
    if (next && !net.passes(a, next.at, 0)) {
      lay(a, next.at, perMetre);
      planted.add(tree).add(next.tree);
    }
  }
  // Past the last ones of a row; one by itself has none.
  for (const [tree, { from, to, perMetre }] of pits) if (planted.has(tree)) lay(from, to, perMetre);
  return planted;
}

/** How far a way that's no road is rounded where it bends, in metres, and how far off the lines its strips reach. */
const footBend = 1.2;
const widest = 30;
/** A way as it's drawn, all of it: its line, and how what's on it lies along that. */
function drawnWhole(line: StreetLine, net: StreetNet): { run?: Run; course?: Course } {
  if (line.tunnel || line.tags.railway) return { run: line };
  const { run, course }: { run: Run; course?: Course } = line.road
    ? net.course(line)
    : isSidewalk(line) && line.lanes[0].kind === "walk"
      ? net.sidewalk(line, footBend, sidewalkReach)
      : { run: smoothed(line, footBend), course: { length: lengthOf(line), ...net.footEnds(line) } };
  const [from, to] = net.drawnTo(line);
  return { run: from > 0 || to < lengthOf(line) ? slice(run, from, to) : run, course };
}
/** A way as it's drawn, its parts inside a box that no plan takes the place of. */
function drawnParts(line: StreetLine, box: Box, net: StreetNet): { runs: Run[]; course?: Course } {
  const pad = widest * line.perMetre;
  const [west, north, east, south] = line.extent;
  // Most ways of the tiles round it are nowhere near.
  if (west - pad > box[2] || east + pad < box[0] || north - pad > box[3] || south + pad < box[1]) return { runs: [] };
  const { run, course } = net.once(line, "drawn", () => drawnWhole(line, net));
  const hidden = net.hiddenOn(line);
  // A little over a tile's edge, so no seam shows between it and the next.
  const over = 0.2 * line.perMetre;
  const runs = run ? clip(run, [box[0] - over, box[1] - over, box[2] + over, box[3] + over]) : [];
  return { runs: hidden.length ? runs.flatMap((one) => parts(one, hidden)) : runs, course };
}

/** How far out from a fast road's asphalt the grass along it reaches, and over how many metres it comes in to it where it ends. */
const [verge, tapered] = [5, 9];
/** Off the ground, not a boardwalk laid just over it. */
const isBridge = (line: StreetLine) => Boolean(line.tags.bridge && line.tags.bridge !== "no" && line.tags.bridge !== "boardwalk");
/** Lays the grass along a fast road on the ground: its two ways' meet between them, and a ramp's with the road's; and that round a roundabout on it. */
function layVerge(ground: Ground, line: StreetLine, run: Run, net: StreetNet, course?: Course) {
  if (line.layer !== 0 || (!line.green && !(isRound(line) && net.onGreen(line)))) return;
  const [start, end] = line.green ? net.verged(line) : [false, false];
  const length = lengthOf(line);
  const reach = (at: number) => verge * Math.min(1, Math.max(0, start ? at / tapered : 1), Math.max(0, end ? (length - at) / tapered : 1));
  const whole = start || end ? denser(run, [...(start ? [2, 4, 6, tapered] : []), ...(end ? [tapered, 6, 4, 2].map((far) => length - far) : [])]) : run;
  const eased = (at: number) => {
    const share = reach(at) / verge;
    return verge * Math.sqrt(share * (2 - share));
  };
  ribbon(ground, vergeOrder, whole, line.perMetre, (i) => {
    const [left, right] = net.kerbsAt(line, whole.at[i]);
    return [left - eased(whole.at[i]), right + eased(whole.at[i])];
  }, "verge", course);
}
/** How broad the ground between a fast road's two ways is where it's grass rather than paved, in metres, and how far in from its edge a rail stands there. */
const [grassed, railed] = [2.4, 0.9];
/** How far before a junction a median's rail ends, and the shortest there is of one between two, in metres. */
const [railStops, leastRail] = [7, 12];
/** How narrow it may be for how many metres, at most, with the grass going on through. */
const [leastGrass, briefly] = [1.6, 45];
/** How long the round end of that grass is, for each metre it's broad. */
const nose = 0.8;
/** The stretches of a run that a road's other way lies along, with how far off its asphalt's middle is at each of its points, to the side it's on. */
function* medians(line: StreetLine, run: Run, net: StreetNet): Generator<{ piece: Run; edge: (i: number) => number; half: (i: number) => number; edgeAt: (at: number) => number; halfAt: (at: number) => number; side: 1 | -1; median: boolean; paved: (at: number) => boolean }> {
  const { median, stretches } = net.facing(line);
  const side = line.tags.oneway === "-1" ? 1 : -1;
  for (const told of stretches) {
    // Where it narrows a little for some metres, the grass goes on through.
    const kept: Stretch[] = [];
    for (let i = 1; i < told.length; i++) {
      if (told[i].gap >= grassed || told[i - 1].gap < grassed) continue;
      let end = i;
      while (end < told.length && told[end].gap < grassed && told[end].gap >= leastGrass) end++;
      if (end < told.length && told[end].gap >= grassed && told[end].at - told[i - 1].at < briefly) kept.push([told[i - 1].at, told[end].at]);
    }
    const step = told[1].at - told[0].at;
    const gapAt = (at: number) => {
      const i = Math.max(0, Math.min(told.length - 2, Math.floor((at - told[0].at) / step)));
      const t = Math.max(0, Math.min(1, (at - told[i].at) / step));
      return told[i].gap + (told[i + 1].gap - told[i].gap) * t;
    };
    const piece = slice(run, Math.max(run.at[0], told[0].at), Math.min(lengthOf(run), told[told.length - 1].at));
    if (!piece) continue;
    const [edgeAt, halfAt] = [(at: number) => net.kerbsAt(line, at)[side === 1 ? 1 : 0], (at: number) => gapAt(at) / 2];
    const paved = (at: number) => gapAt(at) < grassed && !kept.some(([from, to]) => at >= from && at <= to);
    yield { piece, side, median, paved, edgeAt, halfAt, edge: (i) => edgeAt(piece.at[i]), half: (i) => halfAt(piece.at[i]) };
  }
}
/** The ground a fast road's two ways share where there's room for no more than a rail between them: paved, each way's half its own. */
function layMedian(ground: Ground, order: number, line: StreetLine, run: Run, net: StreetNet, paint: StreetPaint, course?: Course) {
  for (const { piece, edgeAt, half, halfAt, side, median, paved } of medians(line, run, net)) {
    if (!median) continue;
    const [start, end] = [piece.at[0], lengthOf(piece)];
    let from = -1;
    for (let i = 0; i <= piece.at.length; i++) {
      const narrow = i < piece.at.length && paved(piece.at[i]);
      if (narrow && from < 0) from = i;
      if (narrow || from < 0) continue;
      const [before, after] = [from > 0, i < piece.at.length];
      /** Just where it's as broad as that, between two places. */
      const turn = (wide: number, thin: number) => piece.at[thin] + ((piece.at[wide] - piece.at[thin]) * (grassed / 2 - half(thin))) / (half(wide) - half(thin) || 1);
      const [first, last] = [before ? turn(from - 1, from) : piece.at[from], after ? turn(i, i - 1) : piece.at[i - 1]];
      from = -1;
      if (last - first < 0.5) continue;
      // Out round the grass's nose, where that begins or ends.
      const reach = nose * grassed;
      const steps = [0, 0.1, 0.3, 0.6, 1].map((share) => share * reach);
      const [a, b] = [before ? Math.max(start, first - reach) : first, after ? Math.min(end, last + reach) : last];
      const part = slice(piece, a, b);
      if (!part) continue;
      const whole = denser(part, [...(before ? steps.map((far) => first - far) : []), ...(after ? steps.map((far) => last + far) : [])]);
      // In under its own asphalt, and a little past the middle; round the nose, what the grass leaves.
      const inner = (at: number) => {
        const past = Math.max(first - at, at - last) / reach;
        return past <= 0 ? halfAt(at) + 0.05 : halfAt(at) * (1 - Math.sqrt(1 - (1 - Math.min(1, past)) ** 2));
      };
      ribbon(ground, order, whole, line.perMetre, (k) => [edgeAt(whole.at[k]) - side * 0.3, edgeAt(whole.at[k]) + side * inner(whole.at[k])].sort((p, q) => p - q) as [number, number], paint, course);
    }
  }
}

/** The island in a roundabout: grass, with a paved edge long vehicles may drive on, how broad that is and how far from its middle the grass reaches at least, in metres. One tile's alone, whole. */
const [apron, leastLawn] = [1.4, 3];
function layIsland(mesh: Ground, [west, north, east, south]: Box, line: StreetLine, net: StreetNet) {
  if (!line.road || line.tunnel || !isRound(line) || net.hiddenOn(line).length) return;
  const island = net.islandOf(line);
  if (!island || island.first !== line || island.reach < 1) return;
  const { at: middle, reach, edge } = island;
  if (middle[0] < west || middle[0] >= east || middle[1] < north || middle[1] >= south) return;
  // Over the asphalt, so a street that leaves it broad doesn't cover its edge; but under a road that goes through it, or under it all in the open.
  const through = island.through();
  const order = through !== undefined ? orderOf(Math.min(through, island.layer), "ground") : orderOf(island.layer, "asphalt") + 0.0625;
  const around = (inset: number) => {
    const ring = edge(inset);
    return [middle, ...ring, ring[0]];
  };
  mesh.fan(order, around(through !== undefined ? -0.4 : 0), "kerb");
  mesh.fan(order, around(through !== undefined ? -0.4 : kerbWidth), "median");
  if (reach - apron >= leastLawn) mesh.fan(order, around(apron), "green");
}

/** What a ring holds, less than nothing where it runs the other way round. */
const ringArea = (ring: readonly W[]) =>
  ring.reduce((sum, [x, y], i) => {
    // From its first corner, so what's left of the numbers is where it lies in the ring.
    const [nx, ny] = ring[(i + 1) % ring.length];
    return sum + (x - ring[0][0]) * (ny - ring[0][1]) - (nx - ring[0][0]) * (y - ring[0][1]);
  }, 0) / 2;
/** Whether a place lies in a ring. */
const holds = (ring: readonly W[], [x, y]: W) =>
  ring.reduce((inside, [ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    return ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay) ? !inside : inside;
  }, false);
/** How much of an island there is to each tree at most, in square metres, for it to be planted: to one or two, or to more. */
const [roomFew, roomEach] = [60, 120];
/** How long an island is at most for the tiles it lies over all to see the whole of it, how far apart trees of one row stand, and how far past the last the grass they're in goes on, in metres. */
const [seenWhole, rowApart, rowPast] = [50, 34, 6];
/** The grass a strip's trees stand in: a stretch right across it from each to the next. */
function* rowsOf(trees: readonly W[], perMetre: number): Generator<W[]> {
  const stretch = (a: W, b: W, dir: W): W[] => {
    const [out, past, side] = [rightOf(dir), rowPast * perMetre, 30 * perMetre];
    const from: W = [a[0] - dir[0] * past, a[1] - dir[1] * past];
    const to: W = [b[0] + dir[0] * past, b[1] + dir[1] * past];
    return [
      [from[0] - out[0] * side, from[1] - out[1] * side],
      [to[0] - out[0] * side, to[1] - out[1] * side],
      [to[0] + out[0] * side, to[1] + out[1] * side],
      [from[0] + out[0] * side, from[1] + out[1] * side],
    ];
  };
  for (const [i, a] of trees.entries())
    for (const b of trees.slice(i + 1)) {
      const far = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (far > 0.5 * perMetre && far < rowApart * perMetre) yield stretch(a, b, heading(a, b));
    }
}

/** A ring's part inside a convex shape (Sutherland–Hodgman), as `clipRing` cuts it by a box. */
function clipBy(ring: readonly W[], shape: readonly W[]): W[] {
  const area = ringArea(shape);
  let out = [...ring];
  for (let i = 0; i < shape.length && out.length; i++) {
    const [[ax, ay], [bx, by]] = [shape[i], shape[(i + 1) % shape.length]];
    const inside = (at: W) => ((bx - ax) * (at[1] - ay) - (by - ay) * (at[0] - ax)) * Math.sign(area);
    const from = out;
    out = [];
    let b = from[0];
    let q = inside(b);
    for (let k = 1; k <= from.length; k++) {
      const a = b;
      const p = q;
      b = from[k % from.length];
      q = inside(b);
      if (p >= 0) out.push(a);
      if (p >= 0 === q >= 0) continue;
      const t = p / (p - q);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}
/**
 * Traffic islands (street-island.ts), over the asphalt, their kerb round
 * them; where a crossing or a way for walkers or cyclists goes through one,
 * it's cut down to the street.
 */
function layTrafficIslands(mesh: Ground, box: Box, { islands, ways }: FillGrid, trees: readonly number[]) {
  const order = orderOf(0, "asphalt") + 0.0625;
  const perMetre = 1 / metresPerWorld(pointOf([box[0], box[1]])[0]);
  const over = 0.2 * perMetre;
  const stands = islands.length ? Array.from({ length: trees.length >> 1 }, (_, i) => worldOf([trees[i * 2], trees[i * 2 + 1]])) : [];
  // A little over the tile's edge, so no seam shows between it and the next.
  const reach: Box = [box[0] - over, box[1] - over, box[2] + over, box[3] + over];
  const apart = (a: Box, b: Box) => a[0] > b[2] || a[2] < b[0] || a[1] > b[3] || a[3] < b[1];
  const extents = islands.length ? ways.map(({ left, right }) => extentOf([...left, ...right])) : [];
  for (const { outer, inner, paint: laid } of islands) {
    const extent = extentOf(outer);
    if (apart(extent, reach)) continue;
    // Trees stand in grass: all of an island that has enough of them, or a long strip where they do.
    const planted = laid === "median" ? stands.filter((at) => !apart([at[0], at[1], at[0], at[1]], extent) && holds(outer, at)) : [];
    const seen = Math.max(extent[2] - extent[0], extent[3] - extent[1]) < seenWhole * perMetre;
    const paint = seen && Math.abs(ringArea(outer)) < planted.length * (planted.length > 2 ? roomEach : roomFew) * perMetre ** 2 ? "green" : laid;
    const whole = extent[0] >= reach[0] && extent[1] >= reach[1] && extent[2] <= reach[2] && extent[3] <= reach[3];
    const lay = (ring: readonly W[], paint: StreetPaint) => layArea(mesh, order, whole ? ring : clipRing(ring, reach), paint);
    if (whole) mesh.strip(order, [...outer, outer[0]], [...inner, inner[0]], "kerb");
    else
      for (const [i, a] of outer.entries()) {
        const next = (i + 1) % outer.length;
        const piece = clipRing([a, outer[next], inner[next], inner[i]], reach);
        if (piece.length > 2) mesh.fan(order, piece, "kerb");
      }
    lay(inner, paint);
    if (!seen) for (const row of rowsOf(planted, perMetre)) lay(clipBy(inner, row), "green");
    for (const [i, { left, right, paint: own, over }] of ways.entries()) {
      if (apart(extents[i], extent) || (paint === "walk" && !over && (own === "walk" || own === "path"))) continue;
      for (let k = 1; k < left.length; k++) {
        const piece = [left[k - 1], left[k], right[k], right[k - 1]];
        if (!apart(extentOf(piece), extent)) lay(clipBy(over ? outer : inner, piece), own === "path" ? "walk" : own);
      }
    }
  }
}

/** How far out on a bridge from its own end the ground's still right under it, in metres: what's between two of them there is filled as between two streets. */
const landing = 9;
function layLandings(ground: FillGrid, box: Box, line: StreetLine, net: StreetNet) {
  const { start, end } = net.bridgeEnds(line);
  if (!start && !end) return;
  const { runs, course } = drawnParts(line, box, net);
  const length = lengthOf(line);
  ground.kerbed = net.kerbed(line);
  for (const run of runs)
    for (const [from, to] of [...(start ? [[0, landing]] : []), ...(end ? [[length - landing, length]] : [])]) {
      const piece = slice(run, Math.max(from, run.at[0]), Math.min(to, lengthOf(run)));
      if (piece) band(ground, 0, piece, line.perMetre, line.kerbs[0] - parapet, line.kerbs[1] + parapet, "asphalt", course);
    }
}

/** What lies on the ground itself of the streets inside a box: carriageways, with their corners, and raised strips. */
function laySurfaces(ground: FillGrid, box: Box, lines: Iterable<StreetLine>, net: StreetNet) {
  // Sidewalks first: they tell which streets have a kerb.
  for (const line of lines) if (isSidewalk(line) && line.layer === 0) drawnParts(line, box, net);
  const roads: StreetLine[] = [];
  for (const line of lines) {
    if (line.tunnel || line.layer < 0) continue;
    if (line.layer > 0) {
      // A fast road's median is laid as its own.
      if (line.road && !line.fast && isBridge(line)) layLandings(ground, box, line, net);
      continue;
    }
    const { runs, course } = drawnParts(line, box, net);
    if (!runs.length) continue;
    if (isCrossing(line)) {
      const half = isRide(line) ? line.centre : zebraHalf;
      for (const run of runs) band(ground.over, 0, run, line.perMetre, -half, half, isRide(line) ? "cycleway" : "walk");
      continue;
    }
    if (line.road) roads.push(line);
    // One in a roundabout is that one's own.
    const round = line.road && isRound(line) ? net.islandOf(line) : undefined;
    if (round && round.first === line && round.reach >= 1) ground.fan(0, [round.at, ...round.edge(0), round.edge(0)[0]], "asphalt");
    const strips = laneOffsets(line.lanes, line.centre);
    ground.kerbed = line.road && net.kerbed(line);
    for (const run of runs) {
      layVerge(ground, line, run, net, course);
      if (line.fast) layMedian(ground, 0, line, run, net, "asphalt", course);
      if (isTramTrack(line.tags)) {
        layBed(ground, 0, line, run, net);
        layUnderRails(ground, () => 0, line, run, net);
      } else if (isPath(line, net)) band(ground, 0, run, line.perMetre, -line.centre, line.centre, "path", course);
      else {
        if (line.road) band(ground, 0, run, line.perMetre, line.kerbs[0], line.kerbs[1], line.minor ? "drive" : "asphalt", course);
        for (const { lane, from, to } of strips) {
          const paint = raised(lane) && (from >= line.kerbs[1] || to <= line.kerbs[0] || !line.road) ? raisedPaintOf(lane) : undefined;
          if (paint) band(ground, 0, run, line.perMetre, from, to, paint, course);
        }
      }
    }
  }
  for (const { layer, asphalt, minor } of net.corners(roads, box)) if (layer === 0) ground.fan(0, asphalt, minor ? "drive" : "asphalt");
}
/** How broad the parapet along each side of a bridge is, in metres. */
const parapet = 0.5;
/** How far to each side of its middle a tram's own bed reaches, in metres: into the next one's, side by side. */
const trackBed = 1.9;
/** How far to each side of a track's middle its rails lie, and a little. */
const railsReach = 0.8;
/** The shortest bed between two streets that's drawn, in metres: over less the rails alone go on. */
const leastBed = 15;
/** A tram's bed, where it runs in one of its own and not in the street. */
function layBed(ground: Ground, order: number, line: StreetLine, run: Run, net: StreetNet) {
  for (const [from, to] of bedsOf(line, net)) {
    const piece = to > run.at[0] && from < lengthOf(run) ? slice(run, Math.max(from, run.at[0]), Math.min(to, lengthOf(run))) : undefined;
    if (piece) band(ground, order, piece, line.perMetre, -trackBed, trackBed, "track");
  }
}
/** How far to each side of a track's middle its street's asphalt reaches at least, and over how many metres it comes in where the track leaves it. */
const [railsAsphalt, railsTaper] = [1.3, 7];
/** The street's asphalt under a track that runs in it, out past its rails, where the street's mapped too narrow for them: else they'd lie on its kerb. */
function layUnderRails(ground: Ground, order: (phase: StreetPhase) => number, line: StreetLine, run: Run, net: StreetNet) {
  const end = lengthOf(line);
  for (const [from, to] of outside({ points: [], at: [0, end] }, net.once(line, "beds", () => ownBeds(line, net)))) {
    const piece = to - from > 1 && from < lengthOf(run) && to > run.at[0] ? slice(run, Math.max(from, run.at[0]), Math.min(to, lengthOf(run))) : undefined;
    if (!piece) continue;
    const whole = denser(piece, [from + railsTaper / 2, from + railsTaper, to - railsTaper, to - railsTaper / 2]);
    const half = (at: number) => railsAsphalt * Math.max(0, Math.min(1, from > 0 ? (at - from) / railsTaper : 1, to < end ? (to - at) / railsTaper : 1));
    for (const [phase, past, paint] of [["kerb", kerbWidth, "kerb"], ["asphalt", 0, "asphalt"]] as const)
      ribbon(ground, order(phase), whole, line.perMetre, (i) => [-half(whole.at[i]) - (half(whole.at[i]) && past), half(whole.at[i]) + (half(whole.at[i]) && past)], paint);
  }
}
/** The stretches of a whole track in a bed of its own, on in under the street it comes to, which it meets aslant. */
const bedsOf = (line: StreetLine, net: StreetNet): Stretch[] =>
  net.once(line, "beds", () => ownBeds(line, net)).map(([from, to]) => [Math.max(0, from - trackBed * 2), Math.min(lengthOf(line), to + trackBed * 2)]);
/** The same, to where the street begins, to a quarter of a metre. */
function ownBeds(line: StreetLine, net: StreetNet): Stretch[] {
  const step = 3;
  const end = lengthOf(line);
  // By its rails, not its bed: in a narrow strip between a street's two ways the asphalt covers the bed's edges.
  const own = (at: number) => !net.onRoad(placeAt(line, at).at, line.layer, railsReach);
  /** Where it goes from the one to the other between two places. */
  const edge = (from: number, to: number) => {
    const first = own(from);
    while (Math.abs(to - from) > 0.25) {
      const middle = (from + to) / 2;
      if (own(middle) === first) from = middle;
      else to = middle;
    }
    return (from + to) / 2;
  };
  const out: Stretch[] = [];
  let from = own(0) ? 0 : undefined;
  for (let at = 0; at < end; ) {
    const next = Math.min(end, at + step);
    const now = own(next);
    if (now && from === undefined) from = edge(at, next);
    else if (!now && from !== undefined) {
      const to = edge(at, next);
      if (from === 0 || to - from >= leastBed) out.push([from, to]);
      from = undefined;
    }
    at = next;
  }
  if (from !== undefined) out.push([from, end]);
  return out;
}

/** The streets' parts inside a box, and the corners where they meet there. `bold` draws lines broader, for a drawing too small for them. */
export function layStreets(mesh: Ground, box: Box, lines: Iterable<StreetLine>, net: StreetNet, bold = 1) {
  const all = [...lines];
  // Squares, then driveways with their corners, lie under the sidewalks,
  // which run on over them as they do on the ground; a tram's bed lies
  // through them, and the paving of a crossing over that. A cycleway lies over
  // the sidewalk by it, which reaches in under it to the kerb.
  const lowness = (line: StreetLine) => (line.minor ? 1 : line.tags.highway === "pedestrian" ? 2 : isPath(line, net) ? 3 : isTramTrack(line.tags) || line.tags.highway === "cycleway" ? -1 : isCrossing(line) ? -2 : 0);
  all.sort((a, b) => lowness(b) - lowness(a));
  const tracks = all.filter((line) => isTramTrack(line.tags));
  const tunnels = all.filter((line) => line.tunnel);
  const roads: StreetLine[] = [];
  let corners = false;
  const layCorners = () => {
    corners = true;
    for (const { asphalt } of net.corners(all.filter((line) => line.minor && !line.tunnel), box, true)) mesh.fan(orderOf(0, "ground"), asphalt, "drive");
  };
  for (const line of all) {
    if (!corners && lowness(line) <= 0) layCorners();
    layIsland(mesh, box, line, net);
    const { runs, course } = drawnParts(line, box, net);
    if (!runs.length) continue;
    const order = (phase: StreetPhase) => orderOf(line.layer, phase);
    if (line.road && !line.tunnel) roads.push(line);
    if ((line.level ?? line.layer) > 0 && isBridge(line)) {
      const ends = { ...net.bridgeEnds(line), length: lengthOf(line) };
      const reach = line.road ? line.kerbs : ([-line.centre, line.centre] as const);
      // Cut at the tile's edge itself: over it, it would lie twice.
      for (const run of runs.flatMap((one) => clip(one, box))) layCast(mesh, castOrder(line.layer), run, line.perMetre, [reach[0] - parapet, reach[1] + parapet], line.level ?? line.layer, ends, course);
    }
    for (const run of runs) {
      layVerge(mesh, line, run, net, course);
      if (line.fast) layMedian(mesh, order("ground"), line, run, net, "shoulder", course);
    }
    if (line.tunnel) {
      const beside = tunnels.filter((one) => one !== line && one.tunnel === line.tunnel);
      const inside = (at: W) =>
        beside.some((one) => {
          const { offset, beyond, distance } = nearest(one, at);
          return !beyond && distance < 20 && offset > one.kerbs[0] + 0.3 && offset < one.kerbs[1] - 0.3;
        });
      const portals = net.portals(line);
      for (const run of runs)
        layTunnel(mesh, run, line.perMetre, line.kerbs, { fill: order("ground"), edges: order("asphalt"), portals: portals.filter((at) => at >= run.at[0] - 0.01 && at <= lengthOf(run) + 0.01), inside });
      for (const at of portals) {
        const out = net.outOf(line, at);
        const [x, y] = placeAt(line, at).at;
        // One tile's alone, whole.
        if (!out || x < box[0] || x >= box[2] || y < box[1] || y >= box[3]) continue;
        layMouth(mesh, (phase) => orderOf(out.line.layer, phase), { ...net.course(out.line), perMetre: out.line.perMetre, kerbs: out.line.kerbs }, out.at, out.ahead, (at) => !net.onRoad(at, out.line.layer, 0), net.roomBefore(out.line, out.at, out.ahead));
      }
    } else if (line.covered) {
      // Under a roof the street's whole; through a house, the house shows too.
      const paint = line.tags.tunnel === "building_passage" ? "driveover" : line.minor ? "drive" : "asphalt";
      for (const run of runs) {
        band(mesh, order("asphalt"), run, line.perMetre, line.kerbs[0], line.kerbs[1], paint, course);
        for (const side of line.kerbs) dashes(mesh, order("paint"), run, line.perMetre, [side - 0.12, side + 0.12], [1.2, 0.8], "portal", course);
      }
    } else if (isCrossing(line) && !isRide(line)) layCrossing(mesh, line, runs, net);
    else if (isTramTrack(line.tags))
      for (const run of runs) {
        layBed(mesh, order("ground"), line, run, net);
        layUnderRails(mesh, order, line, run, net);
        rails(mesh, order("detail"), run, line.perMetre, 0);
      }
    else if (isSidewalk(line) && line.lanes[0].kind === "walk") for (const run of runs) band(mesh, order("ground"), run, line.perMetre, -line.centre, line.centre, "walk", course);
    else if (isPath(line, net))
      // A path in the woods or a park, paler than a sidewalk.
      for (const run of runs) band(mesh, order("ground"), run, line.perMetre, -line.centre, line.centre, "path", course);
    else {
      const over = line.lanes[0].kind === "cycleway" ? net.carriagewaysUnder(line).flatMap(({ from, to, roads: under }): Stretch[] => (under.some(({ road }) => !road.minor) ? [[from, to]] : [])) : [];
      const gaps = over.length ? { ...net.gaps(line), paint: over } : net.gaps(line);
      for (const run of runs) for (const at of over) layRide(mesh, order("detail"), line, run, at);
      // Tracks drawn as ways of their own have their rails already.
      const middle = placeAt(line, lengthOf(line) / 2).at;
      const tracked = line.lanes.some((lane) => lane.rails) && tracks.some((track) => nearest(track, middle).distance < line.kerbs[1]);
      // A driveway on a bridge or a ramp lies on it, not under a sidewalk.
      const low = line.minor && line.layer === 0;
      for (const run of runs) {
        layStreet(mesh, { ...line, kerbed: !low && net.kerbed(line), low, tracked, fast: line.fast, run, gaps, course, length: lengthOf(line), ...(line.turns && { toJunction: { forward: net.toJunction(line, 1), backward: net.toJunction(line, -1) } }), bold });
        // Two ways hard by each other have a double yellow line between, each
        // its half; a fast road's a guard rail, or one along each where
        // there's room.
        if (line.road && !low)
          for (const { piece, edge, half, side, median } of medians(line, run, net)) {
            const places = new Map(piece.at.map((at, i) => [at, i]));
            /** Its own places are those of the piece, but for where it's cut. */
            const nearest = (part: Run, i: number) => places.get(part.at[i]) ?? piece.at.findIndex((at) => at >= part.at[i] - 1e-6);
            // A rail ends some way before a junction, and there's none on the last of a median that runs out.
            const clear = median ? [...gaps.paint.map(([from, to]): Stretch => [from - railStops, to + railStops]), ...net.tapers(line)] : gaps.paint;
            for (const part of parts(piece, clear)) {
              if (median && part.at[part.at.length - 1] - part.at[0] < leastRail && part.at[0] > 0.1 && lengthOf(part) < lengthOf(line) - 0.1) continue;
              const middle = (i: number) => {
                const k = Math.max(0, nearest(part, i));
                if (!median) return edge(k) + side * (half(k) - 0.13);
                // One down the middle of a narrow one, parting in two where it broadens.
                const t = Math.max(0, Math.min(1, (half(k) - railed * 1.8) / railed));
                return edge(k) + side * (half(k) - Math.max(0, half(k) - railed) * t * t * (3 - 2 * t));
              };
              const wide = (median ? guardHalf : 0.06) * bold;
              ribbon(mesh, order("lines"), part, line.perMetre, (i) => [middle(i) - wide, middle(i) + wide], median ? "guard" : "centre", course);
            }
          }
        for (const { at, way } of net.givesWay(line)) {
          const stop = outside({ points: [], at: [0, lengthOf(line)] }, gaps.paint).at(way === 1 ? -1 : 0)?.[way === 1 ? 1 : 0];
          if (stop === undefined || Math.abs(stop - at) > 40 || stop < run.at[0] || stop >= lengthOf(run)) continue;
          const lanes = laneOffsets(line.lanes, line.centre).filter(({ lane }) => ["car", "bus", "cycle"].includes(lane.kind) && lane.dir === (way === 1 ? "forward" : "backward"));
          if (!lanes.length) continue;
          const spot = placeAt(run, stop);
          const [from, to] = [lanes[0].from, lanes[lanes.length - 1].to].map((edge) => way * (course?.shift ? course.shift(stop, edge) : edge)).sort((a, b) => a - b);
          layTeeth(mesh, order("detail"), spot.at, way === 1 ? spot.dir : [-spot.dir[0], -spot.dir[1]], line.perMetre, [from, to]);
        }
        // Its kerb goes on across its end where that's a pedestrian street's edge.
        if (line.road)
          for (const at of net.drawnTo(line)) {
            if (at === 0 || at === lengthOf(line) || at < run.at[0] - 0.01 || at > lengthOf(run) + 0.01) continue;
            const spot = placeAt(run, at);
            shape(mesh, order("lines"), spot.at, spot.dir, line.perMetre, bar([0, line.kerbs[0] - kerbWidth], [0, line.kerbs[1] + kerbWidth], kerbWidth / 2), "kerb");
          }
        // A bridge's rails, so what it goes over goes under it; what it meets up there covers them.
        const rail = parapet * Math.min(bold, 3);
        if (line.road && isBridge(line)) {
          const middle = (line.kerbs[0] + line.kerbs[1]) / 2;
          const open = net.mouths(line);
          for (const piece of parts(run, open.left)) band(mesh, order("kerb"), piece, line.perMetre, line.kerbs[0] - rail, middle, "wall", course);
          for (const piece of parts(run, open.right)) band(mesh, order("kerb"), piece, line.perMetre, middle, line.kerbs[1] + rail, "wall", course);
        }
      }
      if (line.tags.highway === "steps") for (const run of runs) dashes(mesh, treadsOrder(line.layer), run, line.perMetre, [-line.centre, line.centre], [0.15, 0.45], "step");
    }
  }
  if (!corners) layCorners();
  // Where a driveway crosses a sidewalk, both show.
  for (const line of all) {
    if (!line.minor || line.layer !== 0 || line.tunnel) continue;
    const { runs, course } = drawnParts(line, box, net);
    for (const run of runs) band(mesh, orderOf(0, "ground"), run, line.perMetre, line.kerbs[0], line.kerbs[1], "driveover", course);
  }
  for (const { layer, asphalt, kerb, perMetre } of net.corners(roads, box, false)) {
    mesh.fan(orderOf(layer, "asphalt"), asphalt, "asphalt");
    if (kerb) band(mesh, orderOf(layer, "kerb"), { points: kerb, at: kerb.map((_, i) => i) }, perMetre, -kerbWidth, kerbWidth, "kerb");
  }
  for (const gore of net.gores(roads, box)) layGore(mesh, orderOf(gore.layer, "lines"), gore, bold);
}

/** Whether a crossing is for cyclists alone, and painted as theirs: not with stripes. */
const isRide = (line: StreetLine) => line.lanes[0].kind === "cycleway" && !line.lanes[0].shared && !["marked", "zebra"].includes(line.tags.crossing ?? "");
/** A cycleway's way over a street: a row of squares along each side of it, half a metre each. */
function layRide(mesh: Ground, order: number, line: StreetLine, run: Run, [from, to]: Stretch) {
  const piece = slice(run, Math.max(from, run.at[0]), Math.min(to, lengthOf(run)));
  if (!piece) return;
  for (const side of [-line.centre, line.centre - 0.5]) dashes(mesh, order, piece, line.perMetre, [side, side + 0.5], [0.5, 0.5], "line", undefined, [from, to]);
}

/** How broad a crossing is painted along the street, and its way up to the kerb, in metres to each side of its middle. */
const zebraHalf = 1.5;
/**
 * A crossing: its stripes, as many as there's room for from kerb to kerb,
 * lying the way the street runs whichever way it's crossed; and the paving
 * from the sidewalks out to it.
 */
function layCrossing(mesh: Ground, line: StreetLine, runs: readonly Run[], net: StreetNet) {
  const over = net.carriagewaysUnder(line);
  const order = (phase: StreetPhase) => orderOf(line.layer, phase);
  if (over.length) for (const run of runs) for (const piece of parts(run, over.map(({ from, to }): Stretch => [from, to]))) band(mesh, order("ground"), piece, line.perMetre, -zebraHalf, zebraHalf, "walk");
  if (!isZebra(line)) return;
  // Squared to the street, as it's painted, where it was drawn a little
  // aslant: every part of it on one line across, through its middle.
  const main = over[Math.floor(over.length / 2)];
  const square = main && over.every(({ dir }) => Math.abs(dir[0] * main.dir[0] + dir[1] * main.dir[1]) > 0.985);
  const middleAt = main && (over[0].from + over[over.length - 1].to) / 2;
  const mid = main && placeAt(line, middleAt);
  const lean = mid ? Math.abs(mid.dir[0] * main.dir[1] - mid.dir[1] * main.dir[0]) : 0;
  const squared = square && lean > 0.94 && over[over.length - 1].to - over[0].from < 40;
  const heads = squared && mid.dir[0] * main.dir[1] - mid.dir[1] * main.dir[0] < 0 ? -1 : 1;
  const through = (at: number): { at: W; dir: W } => {
    if (!squared) return placeAt(line, at);
    const across: W = [main.dir[1] * heads, -main.dir[0] * heads];
    const by = (at - middleAt) * lean * line.perMetre;
    return { at: [mid.at[0] + across[0] * by, mid.at[1] + across[1] * by], dir: across };
  };
  const wide = squared ? lean : 1;
  if (squared && line.tags.crossing === "traffic_signals") layStopLines(mesh, line, over, net, order("lines"));
  for (const { from, to, dir } of over) {
    const count = Math.floor((to - from) * wide + 0.3);
    const first = (from + to) / 2 - (count - 0.5) / 2 / wide;
    for (let k = 0; k < count; k++) {
      const [a, b] = [first + k / wide, first + (k + 0.5) / wide];
      // A stripe over a tile's edge is one tile's alone.
      const run = runs.find(({ at }) => (a + b) / 2 >= at[0] && (a + b) / 2 < at[at.length - 1]);
      if (!run) continue;
      const by: W = [dir[0] * zebraHalf * line.perMetre, dir[1] * zebraHalf * line.perMetre];
      // As wide where the crossing bends.
      const { at: middle, dir: across } = through((a + b) / 2);
      const [p, q] = [-0.25, 0.25].map((by): W => [middle[0] + across[0] * by * line.perMetre, middle[1] + across[1] * by * line.perMetre]);
      mesh.fan(
        order("detail"),
        [
          [p[0] - by[0], p[1] - by[1]],
          [q[0] - by[0], q[1] - by[1]],
          [q[0] + by[0], q[1] + by[1]],
          [p[0] + by[0], p[1] + by[1]],
        ],
        "zebra",
      );
    }
  }
}

/** How far before a crossing's middle drivers stop for it, and how broad the line is, in metres. */
const [stopAt, stopWide] = [2.4, 0.4];
/** Where the lanes that come to a crossing with signals stop: not those leaving a junction right behind it. */
function layStopLines(mesh: Ground, crossing: StreetLine, over: readonly { roads: readonly { road: StreetLine; at: number }[] }[], net: StreetNet, order: number) {
  for (const { road, at } of over.flatMap(({ roads }) => roads)) {
    const strips = laneOffsets(road.lanes, road.centre).filter(({ lane }) => ["car", "bus", "cycle"].includes(lane.kind));
    for (const way of ["forward", "backward"] as const) {
      const sign = way === "forward" ? 1 : -1;
      const that = strips.filter(({ lane }) => lane.dir === way);
      if (!that.length || !net.comesFar(road, at, sign)) continue;
      const place = at - sign * stopAt;
      const piece = slice(net.course(road).run, Math.min(place, place - sign * stopWide), Math.max(place, place - sign * stopWide));
      if (piece) band(mesh, order, piece, road.perMetre, that[0].from + 0.1, that[that.length - 1].to - 0.1, "line", net.course(road).course);
    }
  }
}

/** A line on either side of a way's strips: how a street picked is outlined. */
export function outlineMesh(key: string, line: Pick<StreetLine, keyof GroundLine | "lanes" | "centre">): StreetMesh {
  const mesh = new MeshBuilder();
  outline(mesh, line, line.perMetre, laneOffsets(line.lanes, line.centre));
  return mesh.build(key);
}
/** How broad an outline is on the ground, in metres; the map draws it broader (`StreetMesh.spread`). */
const outlineWidth = 0.3;
function outline(mesh: MeshBuilder, run: Run, perMetre: number, strips: { from: number; to: number }[], course?: Course) {
  const [left, right] = [strips[0].from, strips[strips.length - 1].to];
  band(mesh, orderOf(planLayer, "outline"), run, perMetre, left - outlineWidth, left, "outline", course);
  band(mesh, orderOf(planLayer, "outline"), run, perMetre, right, right + outlineWidth, "outline", course);
}

// ---------------------------------------------------------------------------
// A project's planned street

/** What lies round a planned stretch: where other streets cross it, where its road goes under, what it goes on in, and where its own junctions are drawn, with the arm on either side, seen its way. */
export type PlanRound = {
  crossed?: readonly Stretch[];
  portals?: PlanStretch<unknown>["portals"];
  joins?: PlanStretch<unknown>["joins"];
  taken?: readonly PlanTaken[];
};
export type PlanTaken = { from: number; to: number; before?: readonly Lane[]; after?: readonly Lane[] };

/** How a plan's strips lie along its line: led into the next stretch's at each end, half way each, and into a junction's arm where one's drawn. */
function planCourse(lanes: readonly Lane[], centre: number, line: GroundLine, joins: NonNullable<PlanRound["joins"]>, taken: readonly PlanTaken[]): { run: Run; course?: Course } {
  const own = stripsOf(lanes, centre);
  const length = lengthOf(line);
  /** Where a plan's strips lie where it goes on in others: its own as they do, or half way to them. */
  const lead = (other: readonly Lane[] | undefined, whole: boolean, theirs = other && carriageCentre(other)): Lead | undefined => {
    if (!other?.length || theirs === undefined) return undefined;
    const next = stripsOf(other, theirs);
    const mean = (i: 0 | 1): number => (whole ? 1 : 0.5) * (i ? next.edges[next.edges.length - 1] : next.edges[0]) + (whole ? 0 : 0.5) * (i ? own.edges[own.edges.length - 1] : own.edges[0]);
    const kerbs = [mean(0), mean(1)] as const;
    const edges = whole ? partEdges(own, next) : jointEdges(own, kerbs, next, kerbs, false);
    return { edges, hold: 0, over: leadOver(own.edges, edges, 24) };
  };
  const inner = taken.filter(({ from, to }) => to > 0 && from < length).sort((a, b) => a.from - b.from);
  // From one end or junction to the next, each its own way.
  const spans: { from: number; to: number; start?: Lead; end?: Lead }[] = [];
  let from = 0;
  let start = lead(joins.start?.lanes, false, joins.start && totalWidth(joins.start.lanes) / 2 - groundMiddle(joins.start));
  for (const { from: near, to: far, before, after } of inner) {
    if (near > from) spans.push({ from, to: near, start, end: lead(before, true) });
    from = Math.max(from, far);
    start = lead(after, true);
  }
  if (from < length) spans.push({ from, to: length, start, end: lead(joins.end?.lanes, false, joins.end && totalWidth(joins.end.lanes) / 2 - groundMiddle(joins.end)) });
  const eased = spans.map((span) => ({ ...span, ...easing(own.edges, span.to - span.from, span.start, span.end) }));
  if (!eased.some(({ shift }) => shift)) return { run: line };
  const shift = (at: number, offset: number) => {
    const span = eased.find((one) => at >= one.from - 0.01 && at <= one.to + 0.01);
    return span?.shift ? span.shift(at - span.from, offset) : offset;
  };
  const zones = eased.flatMap((span) => span.zones.map(([a, b]): Stretch => [a + span.from, b + span.from]));
  return { run: smoothed(line, 0, () => true, zones), course: { shift, length } };
}

/**
 * A project's planned layout laid along its line, over today's streets and
 * outlined, so it reads as drawn, not as built. The line runs the way the
 * section is looked along (`planStretches`). Its sidewalks, green and lines
 * stop where other streets cross it (`planCrossings`), as they will. A road
 * under it in a tunnel or under a lid shows through, dashed, a wall across
 * it at each of `portals`; a bridge lies over. The line is the road itself:
 * the level with most traffic runs along it, the others where they lie from
 * that (`mainDeck`). Its strips are led into the next stretch's at its ends
 * (`joins`), and into the arms of its own junctions, where it's left out
 * itself (`taken`).
 */
export function planMesh(key: string, points: readonly Point[], layout: SectionLayout, { crossed = [], portals = [], joins = {}, taken = [] }: PlanRound = {}) {
  const line = groundLine(distinct(points));
  const { lanes, decks } = layout;
  if (line.points.length < 2 || !(lanes.length || decks.length)) return undefined;
  const mesh = new MeshBuilder();
  const middle = groundMiddle(layout);
  const length = lengthOf(line);
  if (lanes.length) {
    const centre = totalWidth(lanes) / 2 - middle;
    const under = taken.map(({ from, to }): Stretch => [from, to]);
    const stops = [...crossed, ...under];
    const laid = planCourse(lanes, centre, line, joins, taken);
    for (const run of parts(laid.run, under))
      layStreet(mesh, {
        layer: planLayer,
        run,
        course: laid.course,
        perMetre: line.perMetre,
        lanes,
        centre,
        gaps: { ground: crossed, paint: stops, bays: stops },
        kerbed: !shouldered(lanes),
        fast: shouldered(lanes),
        painted: true,
        length,
      });
    for (const piece of parts(laid.run, stops)) outline(mesh, piece, line.perMetre, laneOffsets(lanes, centre), laid.course);
  }
  for (const deck of decks) {
    const at = middle + (deck.offset ?? 0);
    const tubes = tubesOf(deck);
    // A lid's tubes share their walls: one road wide under it.
    const last = tubes[tubes.length - 1];
    const spans = deck.form === "box" ? [{ ...tubes[0], width: last.from + last.width - tubes[0].from }] : tubes;
    for (const { lanes: strips, from, width } of spans) {
      const [left, right] = [at + from, at + from + width];
      if (deck.form !== "bridge") {
        const edges = orderOf(planLayer, "detail");
        layTunnel(mesh, line, line.perMetre, [left, right], { fill: orderOf(planLayer, lanes.length ? "lines" : "ground"), edges, edge: "outline", portals: portals.map((end) => (end === "start" ? 0 : length)) });
        continue;
      }
      layStreet(mesh, { layer: planLayer + 1, run: line, perMetre: line.perMetre, lanes: strips, centre: -left, gaps: noGaps, kerbed: false, fast: shouldered(strips), painted: true, length });
      for (const edge of [left - 0.4, right]) band(mesh, orderOf(planLayer + 1, "detail"), line, line.perMetre, edge, edge + 0.4, "wall");
      outline(mesh, line, line.perMetre, [{ from: left - 0.4, to: right + 0.4 }]);
    }
  }
  return mesh.empty ? undefined : mesh.build(key);
}
const noGaps: Gaps = { ground: [], paint: [], bays: [] };
/** A road for traffic alone, marked as one. */
const shouldered = (lanes: readonly Lane[]) => lanes.some((lane) => lane.kind === "shoulder");
/** How far to the right of the road's line the ground's middle lies: the line runs down the level with most traffic. */
function groundMiddle(layout: SectionLayout) {
  const main = mainDeck(layout);
  return main ? -(main.offset ?? 0) : totalWidth(layout.lanes) / 2 - carriageCentre(layout.lanes);
}
/** How far to each side of the road's line a layout reaches, on all its levels, in metres. */
export function layoutReach(layout: SectionLayout): [left: number, right: number] {
  const middle = groundMiddle(layout);
  const half = totalWidth(layout.lanes) / 2;
  const spans = [...(half ? [[middle - half, middle + half]] : []), ...layout.decks.map((deck) => [middle + (deck.offset ?? 0) - deckReach(deck), middle + (deck.offset ?? 0) + deckReach(deck)])];
  return [Math.min(...spans.map(([from]) => from)), Math.max(...spans.map(([, to]) => to))];
}

/** The same of its ground alone; none where it's all under the ground or over it. */
export function groundReach(layout: SectionLayout): [left: number, right: number] | undefined {
  const [middle, half] = [groundMiddle(layout), totalWidth(layout.lanes) / 2];
  return half ? [middle - half, middle + half] : undefined;
}

/** Where other streets, of those read so far, cross a planned one. */
export function planCrossings(points: readonly Point[], lanes: readonly Lane[], net: StreetNet): Stretch[] {
  const strips = laneOffsets(lanes);
  return strips.length ? net.crossing(groundLine(distinct(points)), Math.max(-strips[0].from, strips[strips.length - 1].to)) : [];
}

/** A section's planned layout and the stretch of its project's line it covers. */
export type PlanStretch<S> = {
  section: S;
  line: Point[];
  /** The ends of the stretch where the road goes under the ground or comes up. */
  portals: ("start" | "end")[];
  /** What lies along it on the ground beyond its ends, seen its way: what its strips are led into there. */
  joins?: { start?: SectionLayout; end?: SectionLayout };
};
type Placed = { at?: Point; from?: Point; after?: Lane[]; afterDecks?: Deck[]; bearing?: number };

/**
 * Which stretch of a project's line each section's planned layout covers
 * (`sectionStretches`), the line turned to run the way the section is
 * looked along. One without a planned layout leaves its stretch as it is. A
 * section not placed on the map covers the whole line when it's the only
 * one, else none.
 */
export function planStretches<S extends Placed>(points: readonly Point[], sections: readonly S[]): PlanStretch<S>[] {
  const latlng = distinct(points);
  if (latlng.length < 2) return [];
  const line = groundLine(latlng);
  const under = (section: S | undefined) => {
    const layout = section && layoutOf(section, "after");
    const form = layout && mainDeck(layout)?.form;
    return form === "bore" || form === "box";
  };
  const drawn = sections.filter((section) => layoutOf(section, "after"));
  if (drawn.length === 1 && !drawn[0].at) return [{ section: drawn[0], line: latlng, portals: under(drawn[0]) ? ["start", "end"] : [] }];
  const all = sectionStretches(line, sections);
  return all.flatMap(({ section, dir, from, to }, i): PlanStretch<S>[] => {
    if (!layoutOf(section, "after")) return [];
    const piece = slice(line, from, to);
    if (!piece) return [];
    const stretch = piece.points.map(pointOf);
    const [first, last] = under(section) ? [!under(all[i - 1]?.section), !under(all[i + 1]?.section)] : [false, false];
    // Which way the line heads where the section's cut, not from end to end: it may bend right round.
    const back = section.bearing !== undefined && opposed(bearingOf(dir), section.bearing);
    if (back) stretch.reverse();
    /** The one beyond, turned to be looked at as this one is. */
    const beyond = (by: 1 | -1) => {
      const next = all[i + by];
      const layout = next && layoutOf(next.section, "after");
      // Not from the open road to what's over a tunnel: a wall lies between.
      if (!layout?.lanes.length || under(next.section) !== under(section)) return undefined;
      const theirs = next.section.bearing !== undefined && opposed(bearingOf(next.dir), next.section.bearing);
      return theirs === back ? layout : turnedLayout(layout);
    };
    const [start, end] = back ? [beyond(1), beyond(-1)] : [beyond(-1), beyond(1)];
    return [{ section, ...((start || end) && { joins: { start, end } }), line: stretch, portals: [...((back ? last : first) ? (["start"] as const) : []), ...((back ? first : last) ? (["end"] as const) : [])] }];
  });
}
