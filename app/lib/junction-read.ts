/**
 * Intersections read off OpenStreetMap: those along a project's line, by
 * the streets it meets there, and one's layout as it lies today: its arms
 * by the compass, each cut across a little way out (street-cut.ts), its
 * crossings, arrows and lights, a roundabout by its ring. What the tags
 * leave out is what such a street usually has. Pure, over the streets read
 * (components/street-source.ts).
 */
import type { Point } from "./data";
import { insidePolygon } from "./geometry";
import { type JunctionArm, type JunctionLayout, cleanLayout, driven, incoming, mostArms } from "./junction";
import { interchangesOf, isLink, isMain, partOf, readInterchange } from "./interchange-read";
import { type WayOut, newArm, sameWithin } from "./junction-edit";
import { onewayOf } from "./osm-lanes";
import type { Lane } from "./street";
import { cutAcross } from "./street-cut";
import { type StreetLine, isCrossing, isZebra } from "./street-geometry";
import { type GroundLine, type W, bearingOf, bearingsApart, groundLine, heading, lengthOf, metresPerWorld, nearest, placeAt, pointOf, worldOf } from "./street-line";

/** The roads whose meeting makes a junction; a driveway's doesn't. */
const meets = (line: StreetLine) => line.road && !line.minor && !line.tunnel;
const isRing = (line: StreetLine) => line.tags.junction === "roundabout" || line.tags.junction === "circular";
const keyOf = ([lat, lng]: Point) => `${lat},${lng}`;

/** How near each other two meetings are one junction (a street in two carriageways meets another twice), in metres. */
const together = 28;
/** How far out an arm is looked at, past the junction's own turns and crossings, in metres. */
const lookOut = 22;

/** A point where roads meet, and the ways through it. */
type Node = { at: W; ways: { line: StreetLine; index: number }[] };

/** Every point where three arms or more meet, or a roundabout's ring does. */
function nodesOf(lines: readonly StreetLine[]): Map<string, Node> {
  const all = new Map<string, Node>();
  for (const line of lines)
    if (meets(line))
      for (const [index, point] of line.latlng.entries()) {
        const key = keyOf(point);
        const node = all.get(key);
        if (node) node.ways.push({ line, index });
        else all.set(key, { at: line.points[index], ways: [{ line, index }] });
      }
  for (const [key, { ways }] of all) {
    // Where a big road only widens or lets a ramp go, no street meets it.
    if (ways.every(({ line }) => isMain(line) || isLink(line))) {
      all.delete(key);
      continue;
    }
    const arms = ways.reduce((sum, { line, index }) => sum + (index > 0 ? 1 : 0) + (index < line.points.length - 1 ? 1 : 0), 0);
    if (arms < 3) all.delete(key);
  }
  return all;
}

/** Nodes near enough each other to be one junction, or on one roundabout. */
function clustersOf(nodes: readonly Node[], perMetre: number): Node[][] {
  const left = new Set(nodes);
  const out: Node[][] = [];
  const near = (a: Node, b: Node) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) < together * perMetre;
  const ringed = (a: Node, b: Node) => a.ways.some(({ line }) => isRing(line) && b.ways.some((way) => way.line === line));
  for (const node of left) {
    left.delete(node);
    const cluster = [node];
    for (const one of cluster)
      for (const other of left)
        if (near(one, other) || ringed(one, other)) {
          left.delete(other);
          cluster.push(other);
        }
    out.push(cluster);
  }
  return out;
}

/** A junction's middle: its ring's, or its nodes'. */
function middleOf(cluster: readonly Node[]): W {
  const rings = new Set(cluster.flatMap(({ ways }) => ways.map(({ line }) => line)).filter(isRing));
  const points = rings.size ? [...rings].flatMap((line) => line.points.slice(1)) : cluster.map(({ at }) => at);
  return [points.reduce((sum, [x]) => sum + x, 0) / points.length, points.reduce((sum, [, y]) => sum + y, 0) / points.length];
}

export type FoundJunction = {
  /** Its middle, `[lat, lng]`. */
  at: Point;
  /** How far along the line, or from the area's middle, in metres. */
  along: number;
  /** The streets met there, the line's own left out. */
  streets: string[];
  /** How far from it another found, or one the project has, is the same one, in metres: an interchange's middle is wherever its roads are taken to cross. */
  reach: number;
};
const streetsAt = (cluster: readonly Node[]) => [...new Set(cluster.flatMap(({ ways }) => ways.flatMap(({ line }) => line.tags.name ?? [])))];

/** The junctions on a line, in their order along it: where it crosses, meets or runs into other streets. */
export function junctionsAlong(lines: readonly StreetLine[], line: GroundLine): FoundJunction[] {
  const planes = interchangesOf(lines).filter(({ at }) => nearest(line, at).distance < 90);
  const nodes = [...nodesOf(lines).values()].filter(({ at }) => nearest(line, at).distance < 18 && !partOf(planes, at));
  // What the line runs along most is its own street.
  const own = new Map<string, number>();
  for (const { ways } of nodes)
    for (const { line: way, index } of ways) {
      const { name } = way.tags;
      const next = way.points[index + 1] ?? way.points[index - 1];
      if (!name || !next) continue;
      const apart = bearingsApart(bearingOf(heading(way.points[index], next)), bearingOf(nearest(line, way.points[index]).dir));
      if (Math.min(apart, 180 - apart) < 30) own.set(name, (own.get(name) ?? 0) + 1);
    }
  const itself = [...own].sort((a, b) => b[1] - a[1])[0]?.[0];
  return [
    ...clustersOf(nodes, line.perMetre).map((cluster) => ({ at: middleOf(cluster), streets: streetsAt(cluster), reach: sameWithin(false) })),
    ...planes.map(({ at, streets }) => ({ at, streets, reach: sameWithin(true) })),
  ]
    .map(({ at, streets, reach }): FoundJunction => ({ at: pointOf(at), along: nearest(line, at).along, streets: streets.filter((name) => name !== itself), reach }))
    .sort((a, b) => a.along - b.along);
}

/** The junctions in an area, or just outside it, those nearest its middle first. */
export function junctionsIn(lines: readonly StreetLine[], area: readonly Point[]): FoundJunction[] {
  if (area.length < 3) return [];
  const outline = groundLine([...area, area[0]]);
  const [xs, ys] = [outline.points.map(([x]) => x), outline.points.map(([, y]) => y)];
  const middle: W = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const within = (at: W, beside: number) => insidePolygon(pointOf(at), [...area]) || nearest(outline, at).distance < beside;
  const planes = interchangesOf(lines).filter(({ at }) => within(at, 40));
  const nodes = [...nodesOf(lines).values()].filter(({ at }) => within(at, 12) && !partOf(planes, at));
  return [
    ...clustersOf(nodes, outline.perMetre).map((cluster) => ({ at: middleOf(cluster), streets: streetsAt(cluster), reach: sameWithin(false) })),
    ...planes.map(({ at, streets }) => ({ at, streets, reach: sameWithin(true) })),
  ]
    .map(({ at, streets, reach }): FoundJunction => ({ at: pointOf(at), along: Math.hypot(at[0] - middle[0], at[1] - middle[1]) / outline.perMetre, streets, reach }))
    .sort((a, b) => a.along - b.along);
}

/** The streets out of a place as they run today: a junction's arms, or a street's two ways on and those named that meet it there, a pedestrian street too; none where there's no street within 25 m. */
export function waysOut(lines: readonly StreetLine[], at: W): WayOut[] {
  const beside = sameWithin(false);
  const read = readJunction(lines, at);
  if (read && read.layout.arms.length) {
    const [x, y] = worldOf(read.at);
    if (Math.hypot(x - at[0], y - at[1]) * metresPerWorld(read.at[0]) <= beside) return read.layout.arms.map(({ bearing, name }) => ({ bearing, name }));
  }
  const street = lines
    .filter(meets)
    .map((line) => ({ line, name: line.tags.name, ...nearest(line, at) }))
    .filter(({ distance }) => distance <= beside)
    .sort((a, b) => a.distance - b.distance)[0];
  if (!street) return [];
  const bearing = bearingOf(street.dir);
  const met = lines
    .filter(({ tags, tunnel }) => tags.name && tags.name !== street.name && !tunnel)
    .flatMap((line): WayOut[] => {
      const here = nearest(line, street.foot);
      if (here.distance > beside) return [];
      return [lookOut, -lookOut].flatMap((on) => {
        const to = here.along + on;
        if (to < 0 || to > lengthOf(line)) return [];
        const way = bearingOf(heading(street.foot, placeAt(line, to).at));
        const apart = bearingsApart(way, bearing);
        return Math.min(apart, 180 - apart) > 40 ? [{ bearing: way, name: line.tags.name }] : [];
      });
    });
  return [...[bearing, (bearing + 180) % 360].map((one) => ({ bearing: one, name: street.name })), ...met];
}

/** A way out of a junction followed some metres on, over where one way gives over to the next. */
function follow(nodes: ReadonlyMap<string, Node>, ends: ReadonlyMap<string, { line: StreetLine; index: number }[]>, start: StreetLine, from: number, ahead: 1 | -1, inside: ReadonlySet<Node>, metres: number) {
  let line = start;
  let index = from;
  let step = ahead;
  let left = metres;
  for (let guard = 0; guard < 200; guard++) {
    const next = index + step;
    if (!line.points[next]) {
      // The way ends: on along the one that goes on straightest.
      const dir = heading(line.points[index - step], line.points[index]);
      const onward = (ends.get(keyOf(line.latlng[index])) ?? [])
        .filter((way) => way.line !== line)
        .flatMap(({ line: way, index: at }) => ([1, -1] as const).flatMap((go) => (way.points[at + go] ? [{ way, at, go, dir: heading(way.points[at], way.points[at + go]) }] : [])))
        .sort((a, b) => b.dir[0] * dir[0] + b.dir[1] * dir[1] - (a.dir[0] * dir[0] + a.dir[1] * dir[1]))[0];
      if (!onward || onward.dir[0] * dir[0] + onward.dir[1] * dir[1] < 0.6) return { line, at: line.points[index], step, far: metres - left };
      ({ way: line, at: index, go: step } = onward);
      continue;
    }
    const span = Math.abs(line.at[next] - line.at[index]);
    if (span >= left) {
      const t = left / (span || 1);
      const [a, b] = [line.points[index], line.points[next]];
      return { line, at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] as W, step, far: metres };
    }
    left -= span;
    index = next;
    // Back in the junction: a link between two of its nodes, not a way out.
    const node = nodes.get(keyOf(line.latlng[index]));
    if (node && inside.has(node)) return undefined;
  }
  return undefined;
}

/** How much a road carries, for who gives way to whom. */
const ranks = ["living_street", "residential", "road", "unclassified", "tertiary", "secondary", "primary", "trunk", "motorway"];
const rankOf = (line: StreetLine) => ranks.indexOf((line.tags.highway ?? "").replace("_link", ""));

/**
 * An arm's strips as cut: what lies between its two carriageways is a
 * median, and on each side it ends at its sidewalk, not at the path in the
 * park beyond.
 */
function stripsOf(lanes: readonly Lane[]): Lane[] {
  const carriage = lanes.map((lane) => driven({ lanes: [lane] }));
  const [first, last] = [carriage.indexOf(true), carriage.lastIndexOf(true)];
  const beside = (strips: readonly Lane[]) => {
    const end = strips.findIndex((lane, i) => lane.kind === "unknown" && (i > 0 || i === strips.length - 1));
    return end < 0 ? strips : strips.slice(0, end);
  };
  return [
    ...beside(lanes.slice(0, first).reverse()).toReversed(),
    ...lanes.slice(first, last + 1).map((lane): Lane => (lane.kind === "unknown" ? { kind: "median", width: lane.width } : lane)),
    ...beside(lanes.slice(last + 1)),
  ];
}

/** The junction nearest a point, within some 40 m, as OpenStreetMap has it today. */
export function readJunction(lines: readonly StreetLine[], at: W): { at: Point; layout: JunctionLayout } | undefined {
  const planes = readInterchange(lines, at);
  if (planes) return planes;
  const nodes = nodesOf(lines);
  const first = [...nodes.values()][0];
  if (!first) return undefined;
  const { perMetre } = first.ways[0].line;
  const away = ([x, y]: W) => Math.hypot(x - at[0], y - at[1]) / perMetre;
  const cluster = clustersOf([...nodes.values()].filter((node) => away(node.at) < 90), perMetre).sort((a, b) => away(middleOf(a)) - away(middleOf(b)))[0];
  if (!cluster || away(middleOf(cluster)) > 40) return undefined;
  const middle = middleOf(cluster);
  const inside = new Set(cluster);
  const ring = cluster.flatMap(({ ways }) => ways.map(({ line }) => line)).find(isRing);
  const ringRadius = ring ? ring.points.reduce((sum, [x, y]) => sum + Math.hypot(x - middle[0], y - middle[1]), 0) / ring.points.length / perMetre : 0;

  // Where ways end, for following one into the next.
  const ends = new Map<string, { line: StreetLine; index: number }[]>();
  for (const line of lines)
    if (meets(line))
      for (const index of [0, line.points.length - 1]) {
        const key = keyOf(line.latlng[index]);
        const here = ends.get(key);
        if (here) here.push({ line, index });
        else ends.set(key, [{ line, index }]);
      }

  // Every way out, and where it is some way off; two that leave side by side are one street's two carriageways.
  const out = cluster
    .flatMap(({ ways }) => ways)
    .filter(({ line }) => !isRing(line))
    .flatMap(({ line, index }) => ([1, -1] as const).flatMap((ahead) => (line.points[index + ahead] ? (follow(nodes, ends, line, index, ahead, inside, lookOut) ?? []) : [])))
    .filter(({ far }) => far > 8)
    .map((way) => ({ ...way, bearing: bearingOf(heading(middle, way.at)), rank: rankOf(way.line), flow: onewayOf(way.line.tags) * way.step }))
    .sort((a, b) => b.rank - a.rank);
  const arms: typeof out = [];
  for (const way of out) {
    const twin = arms.find((other) => {
      const apart = bearingsApart(other.bearing, way.bearing);
      return apart < (ring ? 35 : 24) || (apart < 55 && other.flow * way.flow < 0 && other.line.tags.name === way.line.tags.name);
    });
    if (!twin) arms.push(way);
    // One street's other carriageway: the arm leaves between the two.
    else if (twin.flow * way.flow < 0) twin.bearing = bearingOf(heading(middle, [(twin.at[0] + way.at[0]) / 2, (twin.at[1] + way.at[1]) / 2]));
  }
  arms.splice(mostArms);
  if (arms.length < 2) return undefined;

  const crossings = lines.filter((line) => isCrossing(line) && isZebra(line) && away(line.points[0]) < 60);
  const highest = Math.max(...arms.map(({ rank }) => rank));
  const uneven = arms.some(({ rank }) => rank < highest);
  const made = arms.map(({ line, at: place, bearing, step, rank }): JunctionArm => {
    const lanes = stripsOf(cutAcross(lines, line, place, { bearing, reach: 22 }).lanes);
    // Its arrows, told the way it's drawn: coming in is against the way out.
    const turns = step === 1 ? line.turns?.backward : line.turns?.forward;
    const out = heading(middle, place);
    const crossed = crossings.some(({ points }) => {
      const [x, y] = points[Math.floor(points.length / 2)];
      const [dx, dy] = [(x - middle[0]) / perMetre, (y - middle[1]) / perMetre];
      const along = dx * out[0] + dy * out[1];
      return along > 3 && along < ringRadius + 24 && Math.abs(dy * out[0] - dx * out[1]) < 9;
    });
    const ways = incoming(lanes).length;
    return {
      ...newArm(bearing, lanes, line.tags.name),
      crossing: crossed || undefined,
      yields: (uneven && rank < highest) || undefined,
      turns: turns?.length === ways ? turns.map((turn) => (turn === "none" ? "" : turn)) : undefined,
    };
  });
  const lights = crossings.some((line) => away(line.points[0]) < 45 && (line.tags.crossing === "traffic_signals" || line.tags["crossing:signals"] === "yes"));
  return {
    at: pointOf(middle),
    layout: cleanLayout({
      form: ring ? "roundabout" : "cross",
      control: ring ? "yield" : lights ? "signals" : uneven ? "yield" : "right",
      radius: ring ? 8 : 6,
      // The ring's line runs down its lane's middle.
      ...(ring && { island: ringRadius - ring.kerbs[1] }),
      arms: made,
    }),
  };
}
