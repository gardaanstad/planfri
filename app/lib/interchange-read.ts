/**
 * Interchanges read off OpenStreetMap: where a motorway's or a trunk road's
 * ramps are, the roads that meet and cross there, each with its lanes and
 * which goes over which, as an interchange's own (`JunctionRoad`). Pure,
 * over the streets read (components/street-source.ts).
 */
import type { Point } from "./data";
import { douglasPeucker } from "./geometry";
import { type JunctionLayout, type JunctionRoad, type Place, cleanLayout, mostPoints, mostRoads, roadId } from "./junction";
import { onewayOf } from "./osm-lanes";
import { type Lane, turned } from "./street";
import type { StreetLine } from "./street-geometry";
import { type W, pointOf } from "./street-line";
import { crossingShare } from "./street-corners";

export const isLink = ({ tags }: StreetLine) => tags.highway === "motorway_link" || tags.highway === "trunk_link";
/** A motorway, or a trunk road one way: a carriageway of a big road. */
export const isMain = ({ tags }: StreetLine) => tags.highway === "motorway" || (tags.highway === "trunk" && onewayOf(tags) !== 0);
/** The streets an interchange takes with it: more than a house's own road. */
const isThrough = ({ tags }: StreetLine) => /^(primary|secondary|tertiary|unclassified|busway)(_link)?$/.test(tags.highway ?? "");
const isRound = ({ tags }: StreetLine) => tags.junction === "roundabout" || tags.junction === "circular";
const keyOf = ([lat, lng]: Point) => `${lat},${lng}`;
const gap = (a: W, b: W, perMetre: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) / perMetre;

/** How near two ramps are to be of one interchange, and how far one reaches, in metres. */
const together = 160;
const reaches = { least: 110, most: 330 };

export type Interchange = { at: W; reach: number; perMetre: number; links: StreetLine[]; streets: string[] };

const known = new WeakMap<readonly StreetLine[], Interchange[]>();
/** The interchanges among some streets, each about where its roads cross; the same streets asked about again are remembered. */
export function interchangesOf(lines: readonly StreetLine[]): Interchange[] {
  const before = known.get(lines);
  if (before) return before;
  const found = findInterchanges(lines);
  known.set(lines, found);
  return found;
}
function findInterchanges(lines: readonly StreetLine[]): Interchange[] {
  const mains = lines.filter(isMain);
  if (!mains.length) return [];
  const mainPoints = new Set(mains.flatMap(({ latlng }) => latlng.map(keyOf)));
  // Ramps that touch each other or lie near, together; one that leaves no main road isn't one.
  const groups: StreetLine[][] = [];
  for (const link of lines.filter((line) => line.road && isLink(line))) {
    const touching = groups.filter((group) => group.some((other) => ends(other).some((a) => ends(link).some((b) => gap(a, b, link.perMetre) < together))));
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
      return { at, reach, perMetre, links, streets: [...new Set(streets.flatMap(({ tags }) => tags.name ?? []))].slice(0, 3) };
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
/** Whether a place is within one of some interchanges: a junction there is a part of it. */
export const partOf = (planes: readonly Interchange[], at: W) => planes.some((one) => gap(one.at, at, one.perMetre) < one.reach);

/** The interchange nearest a point, within some 60 m of its middle, as OpenStreetMap has it today. */
export function readInterchange(lines: readonly StreetLine[], at: W): { at: Point; layout: JunctionLayout } | undefined {
  const found = interchangesOf(lines)
    .map((one) => ({ one, away: gap(one.at, at, one.perMetre) }))
    .sort((a, b) => a.away - b.away)[0];
  if (!found || found.away > 60) return undefined;
  const { at: middle, reach, perMetre, links } = found.one;
  // The main road and all ramps, the streets those lead to, and what leaves a roundabout they end in; streets that only cross.
  const roadway = lines.filter((line) => line.road && !line.minor && line.points.some((point) => gap(point, middle, perMetre) < reach));
  const own = new Set(roadway.filter((line) => isMain(line) || isLink(line) || links.includes(line)));
  const touching = (some: Iterable<StreetLine>) => {
    const touched = new Set([...some].filter((line) => isLink(line) || isRound(line)).flatMap(({ latlng }) => latlng.map(keyOf)));
    return roadway.filter((line) => !own.has(line) && line.latlng.some((point) => touched.has(keyOf(point))));
  };
  for (const line of touching(own)) own.add(line);
  for (const line of touching(own)) own.add(line);
  // Those streets on, by their names.
  for (let more = true; more; ) {
    more = false;
    const named = new Set([...own].filter((line) => !isMain(line) && line.tags.name).flatMap(({ latlng, tags }) => latlng.map((point) => `${keyOf(point)} ${tags.name}`)));
    for (const line of roadway)
      if (!own.has(line) && line.tags.name && line.latlng.some((point) => named.has(`${keyOf(point)} ${line.tags.name}`))) {
        own.add(line);
        more = true;
      }
  }
  const mains = roadway.filter((line) => isMain(line) && !line.tunnel);
  for (const line of roadway) if (!own.has(line) && isThrough(line) && mains.some((main) => crossed(main, line).length)) own.add(line);
  // Its own first, should there be more than one holds.
  const rank = (line: StreetLine) => (isMain(line) ? 0 : isLink(line) ? 1 : 2);
  const taken = [...own].sort((a, b) => rank(a) - rank(b));
  const place = ([x, y]: W): Place => [Math.round(((x - middle[0]) / perMetre) * 10) / 10 || 0, Math.round(((middle[1] - y) / perMetre) * 10) / 10 || 0];

  const parts = taken.flatMap((line): Piece[] => within(line.points, middle, reach * perMetre).map((points) => ({ line, points: points.map(place) })));
  const roads = joined(parts)
    .map(({ line, points }): JunctionRoad => {
      const { tags, tunnel, layer } = line;
      return {
        id: roadId(),
        ...(tags.name && { name: tags.name }),
        line: points,
        lanes: line.lanes,
        level: tunnel ? -1 : Math.max(-1, Math.min(2, layer)),
        ...(tunnel && { tunnel: true }),
        ...(isLink(line) && { ramp: true }),
      };
    })
    .filter(({ line }) => line.length > 1);
  // Corners between roads stay; the rest is drawn with as few points as show it.
  const shared = new Map<string, number>();
  for (const { line } of roads) for (const point of line) shared.set(point.join(), (shared.get(point.join()) ?? 0) + 1);
  const layout = cleanLayout({
    form: "interchange",
    control: "yield",
    radius: 6,
    arms: [],
    roads: roads.slice(0, mostRoads).map((road) => ({ ...road, line: thinned(road.line, (point) => (shared.get(point.join()) ?? 0) > 1) })),
  });
  return layout.roads?.length ? { at: pointOf(middle), layout } : undefined;
}

type Piece = { line: StreetLine; points: Place[] };
/** A line's parts inside a circle, cut at its edge. */
function within(points: readonly W[], [cx, cy]: W, radius: number): W[][] {
  const out: W[][] = [];
  let now: W[] | undefined;
  const inside = ([x, y]: W) => (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
  for (const [i, point] of points.entries()) {
    const before = points[i - 1];
    if (before) {
      // Where between the two the circle is crossed.
      const [dx, dy] = [point[0] - before[0], point[1] - before[1]];
      const [fx, fy] = [before[0] - cx, before[1] - cy];
      const [a, b, c] = [dx * dx + dy * dy, 2 * (fx * dx + fy * dy), fx * fx + fy * fy - radius ** 2];
      const root = b * b - 4 * a * c;
      const hits = a && root > 0 ? [(-b - Math.sqrt(root)) / (2 * a), (-b + Math.sqrt(root)) / (2 * a)].filter((t) => t > 0 && t < 1) : [];
      for (const t of hits) {
        const at: W = [before[0] + dx * t, before[1] + dy * t];
        if (now) {
          now.push(at);
          now = undefined;
        } else out.push((now = [at]));
      }
    }
    if (!inside(point)) continue;
    if (now) now.push(point);
    else out.push((now = [point]));
  }
  return out.filter((part) => part.length > 1);
}

const strips = (lanes: readonly Lane[]) => JSON.stringify(lanes);
/** Ways that are one road drawn in pieces, as one: end to end, nothing else meeting there, all of them alike. */
function joined(parts: readonly Piece[]): Piece[] {
  const alike = (a: StreetLine, b: StreetLine) => a.layer === b.layer && a.tunnel === b.tunnel && isLink(a) === isLink(b) && a.tags.name === b.tags.name;
  const left = parts.map((part) => ({ ...part, points: [...part.points] }));
  const at = new Map<string, number>();
  for (const { points } of left) for (const point of points) at.set(point.join(), (at.get(point.join()) ?? 0) + 1);
  for (let i = 0; i < left.length; i++) {
    for (let k = 0; k < left.length; k++) {
      if (k === i) continue;
      const [a, b] = [left[i], left[k]];
      const last = a.points[a.points.length - 1];
      if ((at.get(last.join()) ?? 0) !== 2 || !alike(a.line, b.line) || a.points.length + b.points.length > mostPoints * 3) continue;
      const onward = b.points[0].join() === last.join();
      const back = !onward && b.points[b.points.length - 1].join() === last.join();
      if (!(onward || back) || strips(a.line.lanes) !== strips(onward ? b.line.lanes : turned(b.line.lanes))) continue;
      a.points.push(...(onward ? b.points : [...b.points].reverse()).slice(1));
      left.splice(k, 1);
      if (k < i) i--;
      k = -1;
    }
  }
  return left;
}

/** How far a point lies off the stretch between two others, in metres. */
function offSegment([x, y]: Place, [ax, ay]: Place, [bx, by]: Place) {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}

/** A line with only the points it takes to show it within a few decimetres, those `kept` staying. */
function thinned(line: readonly Place[], kept: (point: Place) => boolean): Place[] {
  for (const tolerance of [0.3, 0.8, 2, 5]) {
    const out: Place[] = [];
    let from = 0;
    for (let i = 1; i < line.length; i++) {
      if (i < line.length - 1 && !kept(line[i])) continue;
      const piece = douglasPeucker(line.slice(from, i + 1), tolerance, offSegment);
      out.push(...(out.length ? piece.slice(1) : piece));
      from = i;
    }
    if (out.length <= mostPoints || tolerance === 5) return out.slice(0, mostPoints);
  }
  return [...line];
}
