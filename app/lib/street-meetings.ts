/**
 * Where today's streets meet along a project's line, for a section to take
 * over from the one before it at a corner: the points of OpenStreetMap's
 * where roads meet, those of one crossing together, and a motorway's
 * interchange, ramps and all, as one place about where its roads cross.
 * Pure, over the streets read (components/street-ways.ts).
 */
import type { Point } from "./data";
import { onewayOf } from "./osm-lanes";
import { crossingShare } from "./street-corners";
import type { StreetLine } from "./street-geometry";
import { type GroundLine, type W, nearest, pointOf } from "./street-line";

const isRing = ({ tags }: StreetLine) => tags.junction === "roundabout" || tags.junction === "circular";
const keyOf = ([lat, lng]: Point) => `${lat},${lng}`;
const gap = (a: W, b: W, perMetre: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) / perMetre;

// ---------------------------------------------------------------------------
// Interchanges

const isLink = ({ tags }: StreetLine) => tags.highway === "motorway_link" || tags.highway === "trunk_link";
/** A motorway, or a trunk road one way: a carriageway of a big road. */
const isMain = ({ tags }: StreetLine) => tags.highway === "motorway" || (tags.highway === "trunk" && onewayOf(tags) !== 0);
/** The streets an interchange takes with it: more than a house's own road. */
const isThrough = ({ tags }: StreetLine) => /^(primary|secondary|tertiary|unclassified|busway)(_link)?$/.test(tags.highway ?? "");
/** How near two ramps are to be of one interchange, and how far one reaches, in metres. */
const rampsTogether = 160;
const reaches = { least: 110, most: 330 };

type Interchange = { at: W; reach: number; perMetre: number };

/** The interchanges among some streets, each about where its roads cross. */
function interchangesOf(lines: readonly StreetLine[]): Interchange[] {
  const mains = lines.filter(isMain);
  if (!mains.length) return [];
  const mainPoints = new Set(mains.flatMap(({ latlng }) => latlng.map(keyOf)));
  // Ramps that touch each other or lie near, together; one that leaves no main road isn't one.
  const groups: StreetLine[][] = [];
  for (const link of lines.filter((line) => line.road && isLink(line))) {
    const touching = groups.filter((group) => group.some((other) => ends(other).some((a) => ends(link).some((b) => gap(a, b, link.perMetre) < rampsTogether))));
    const merged = [link, ...touching.flat()];
    for (const group of touching) groups.splice(groups.indexOf(group), 1);
    groups.push(merged);
  }
  return groups
    .filter((group) => group.length > 1 && group.some(({ latlng }) => latlng.some((point) => mainPoints.has(keyOf(point)))))
    .map((links) => {
      const { perMetre } = links[0];
      const points = links.flatMap(({ points }) => points);
      const middle: W = [mean(points.map(([x]) => x)), mean(points.map(([, y]) => y))];
      const touched = new Set(links.flatMap(({ latlng }) => latlng.map(keyOf)));
      const near = (line: StreetLine) => line.points.some((point) => gap(point, middle, perMetre) < reaches.most);
      const streets = lines.filter((line) => line.road && !isLink(line) && !isMain(line) && line.latlng.some((point) => touched.has(keyOf(point))));
      // Where a street the ramps lead to crosses the main road, nearest the middle of them all; else that middle.
      const crossings = mains.filter(near).flatMap((main) => (streets.length ? streets : lines.filter((line) => isThrough(line) && near(line))).flatMap((street) => crossed(main, street)));
      const at = crossings.reduce<W | undefined>((a, b) => (!a || gap(b, middle, perMetre) < gap(a, middle, perMetre) ? b : a), undefined) ?? middle;
      const reach = Math.min(reaches.most, Math.max(reaches.least, ...points.map((point) => gap(point, at, perMetre) + 25)));
      return { at, reach, perMetre };
    });
}
const ends = ({ points }: StreetLine) => [points[0], points[points.length - 1]];
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
function crossed(a: StreetLine, b: StreetLine): W[] {
  const out: W[] = [];
  for (let i = 0; i < a.points.length - 1; i++)
    for (let k = 0; k < b.points.length - 1; k++) {
      const [p, q] = [a.points[i], a.points[i + 1]];
      const share = crossingShare(p, q, b.points[k], b.points[k + 1]);
      if (share !== undefined) out.push([p[0] + (q[0] - p[0]) * share, p[1] + (q[1] - p[1]) * share]);
    }
  return out;
}
/** Whether a place is within one of some interchanges: a corner there is a part of it. */
const partOf = (planes: readonly Interchange[], at: W) => planes.some((one) => gap(one.at, at, one.perMetre) < one.reach);

// ---------------------------------------------------------------------------
// Corners

/** The roads whose meeting makes a junction; a driveway's doesn't. */
const meets = (line: StreetLine) => line.road && !line.minor && !line.tunnel;
/** How near each other two meetings are one junction (a street in two carriageways meets another twice), in metres. */
const together = 28;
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

/** The corners on a line, in their order along it: where it crosses, meets or runs into other streets. */
export function cornersAlong(lines: readonly StreetLine[], line: GroundLine): Point[] {
  const planes = interchangesOf(lines).filter(({ at }) => nearest(line, at).distance < 90);
  const nodes = [...nodesOf(lines).values()].filter(({ at }) => nearest(line, at).distance < 18 && !partOf(planes, at));
  return [...clustersOf(nodes, line.perMetre).map(middleOf), ...planes.map(({ at }) => at)]
    .map((at) => ({ at, along: nearest(line, at).along }))
    .sort((a, b) => a.along - b.along)
    .map(({ at }) => pointOf(at));
}
