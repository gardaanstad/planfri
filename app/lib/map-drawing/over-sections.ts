/**
 * How a project's map drawing and its cross-sections share the ground. A
 * plain city street's sections are one of the tiles' streets
 * (street-store.ts), from end to end, so it meets today's as any other does
 * (joining.ts); what runs on other levels, and roads for traffic alone, are
 * laid along the line over the tiles (street-plan.ts). A drawn road takes
 * the place of either where it runs, so
 * an interchange can be drawn half way along a road that's otherwise laid
 * out from its sections. By rule, never by setting:
 *
 * - Where drawn roads run along the line, over a good part of the laid
 *   road's own lanes, it isn't laid (`taken`): two ways of a motorway each
 *   drawn beside the line do, a ramp that joins it doesn't, nor a path,
 *   unless a path is all that's laid. A few metres left between two such go.
 * - Where a drawn road only crosses it, ends at it or goes over it on a
 *   bridge, and where it comes to a drawn roundabout, the laid street itself
 *   is one of the tiles' streets for that bit (`joins`), which know how
 *   corners round, sidewalks open and a bridge lies over.
 * - What's painted, put up or planted on the laid street lies over it, the
 *   rest in the tiles (`onTop`).
 *
 * Pure.
 */
import type { Point } from "../data";
import { type CrossSection, type Lane, type SectionLayout, kindInfo, turned } from "../street";
import { crossingShare } from "../street-corners";
import type { Box } from "../street-draw";
import { extentOf, holds } from "../street-geometry";
import { deckOf, groundReach, isFast, isUnder, layoutReach, meeting, partsOf } from "../street-joint";
import { type GroundLine, type Stretch, type W, bridged, denser, distinct, groundLine, heading, lengthOf, nearest, outside, placeAt, pointOf, rightOf, slice, stretchesWhere } from "../street-line";
import { type PlanStretch, type PlanTaken, planStretches } from "../street-plan";
import { type LaidStrips, edgesOf, laidId } from "./lines";
import { type DrawnRoad, type MapDrawing, isRing, liesOver } from "./model";
import { type Placed, meets, placed } from "./shapes";

type Section = Pick<CrossSection, "at" | "from" | "bearing" | "after" | "afterDecks">;
/** A section's stretch, and where it isn't laid. */
export type SharedStretch<S> = PlanStretch<S> & { taken: PlanTaken[] };
export type Shared<S> = {
  stretches: SharedStretch<S>[];
  /** The drawn roads, those that end by the laid street or cross it led to a point of its; and that street where it's one of the tiles' too: where they meet, and under a drawn bridge. */
  roads: DrawnRoad[];
  joins: LaidRoad[];
  /** What lies on the laid street, over it; and what's in the tiles. */
  onTop: Placed[];
  /** Whether a place is on a carriageway of what's laid there. */
  paved: (at: W) => boolean;
  inTiles: Placed[];
};

/** How much of the laid road's own lanes drawn ones must lie over to take its place. */
const share = 0.4;
/** The shortest bit laid between two taken, or from one to where the plan ends, in metres. */
const scrap = 15;
/** How far before a drawn roundabout the laid street is the tiles', how far past the edge of a road that crosses it, for the corners, and to each side of a bridge, for its shadow. */
const [beforeRing, corners, shadow] = [25, 14, 8];
/** How far past the laid street's middle or short of its edge a road that ends by it may, and still be led to it, in metres. */
const short = 2;
/** How far off the laid street what's drawn may stand and still reach over it: a crown's half. */
const overhang = 5;
/** How far the one goes in under the other where the laid street stops for a drawn road, for no gap to show, in metres. */
const lap = 0.3;
/** How far a drawn road's middle may lie off the laid one's for the one to go on in the other, in metres. */
const inLine = 1.5;

/** Where a drawn road meets the laid street: how far along that, the place, and at which of the road's ends or after which of its points. */
type Meet = { road: DrawnRoad; along: number; place: Point; end?: "start" | "end"; after?: number; /** Its half width, where it isn't a roundabout. */ half?: number };
/** A road with those places among its points: one that ended by the street ends there. */
function meetingAt(road: DrawnRoad, meets: readonly Meet[]): DrawnRoad {
  if (!meets.length) return road;
  const line = road.line.flatMap((point, i) => [point, ...meets.flatMap(({ after, place }) => (after === i ? [place] : []))]);
  for (const { end, place } of meets) {
    if (!end) continue;
    const last = end === "start" ? 0 : line.length - 1;
    // On from where it ended, or back to it from just past the middle.
    if (line.length > 2) line[last] = place;
    else line.splice(end === "start" ? 0 : line.length, 1, place);
  }
  return { ...road, line };
}
const segmentOf = ({ at }: GroundLine, along: number) => Math.max(0, at.findIndex((far) => far > along) - 1);

type Flat = { road: DrawnRoad; ground: GroundLine; edges: readonly [number, number]; box: Box; ring: boolean };
const flat = (road: DrawnRoad): Flat[] => {
  const points = distinct(road.line);
  if (points.length < 2 || !road.lanes.length) return [];
  const [ground, edges] = [groundLine(points), edgesOf(road.lanes)];
  const by = Math.max(-edges[0], edges[1]) * ground.perMetre;
  const [west, north, east, south] = extentOf(ground.points);
  return [{ road, ground, edges, box: [west - by, north - by, east + by, south + by], ring: isRing(road) }];
};

/** A bit of a street laid out from its sections, as a drawn road, and how its strips lie. */
export type LaidRoad = { road: DrawnRoad; strips: LaidStrips };
/** Whether a section is a street in town: all on the ground, and not for traffic alone. */
const isPlain = (layout: SectionLayout) => layout.lanes.some(({ kind }) => kindInfo[kind].carriageway) && !layout.decks.length && !isFast(layout);
/** Worked out once for a line and its sections, the last few hundred. */
const undrawn = new Map<string, Shared<Section>>();
const nothing: Pick<MapDrawing, "roads"> = { roads: [] };

const known = new WeakMap<object, { key: string; shared: Shared<Section> }>();
/** Worked out once for a drawing with the same line and sections: what's hidden of today's asks, and what's laid. */
export function sharedGround<S extends Section>(line: readonly Point[], sections: readonly S[], drawing: Pick<MapDrawing, "roads" | "areas" | "lines" | "things"> | undefined): Shared<S> {
  const key = JSON.stringify([line, sections]);
  if (!drawing) {
    const made = (undrawn.get(key) as Shared<S> | undefined) ?? divided(planStretches(line, sections), nothing);
    undrawn.delete(key);
    undrawn.set(key, made as Shared<Section>);
    if (undrawn.size > 400) undrawn.delete(undrawn.keys().next().value!);
    return made;
  }
  const was = known.get(drawing);
  if (was?.key === key) return was.shared as Shared<S>;
  const shared = divided(planStretches(line, sections), drawing);
  known.set(drawing, { key, shared: shared as Shared<Section> });
  return shared;
}
function divided<S>(all: PlanStretch<S>[], drawing: Pick<MapDrawing, "roads" | "areas" | "lines" | "things">): Shared<S> {
  const roads = drawing.roads.flatMap(flat);
  const elements = placed(drawing);
  if (!all.length) return { stretches: [], roads: drawing.roads, joins: [], onTop: [], paved: () => false, inTiles: elements };
  const laid = all.map((stretch, i) => laying(stretch, roads, i, all[i - 1], all[i + 1]));

  // Taken from end to end of the plan, for the scraps to be told: each stretch begins where the one before it ends.
  const starts = laid.reduce<number[]>((sums, { length }) => [...sums, sums[sums.length - 1] + length], [0]);
  const whole = starts[starts.length - 1];
  const taken = bridged(laid.flatMap(({ taken }, i) => taken.map(([from, to]): Stretch => [from + starts[i], to + starts[i]])), scrap);
  if (taken.length) {
    if (taken[0][0] < scrap) taken[0][0] = 0;
    if (whole - taken[taken.length - 1][1] < scrap) taken[taken.length - 1][1] = whole;
  }
  const split = all.map((stretch, i): { stretch: SharedStretch<S>; joins: LaidRoad[] } => {
    const [start, { length, joins }] = [starts[i], laid[i]];
    const own = taken.flatMap(([from, to]): PlanTaken[] => {
      const [a, b] = [Math.max(0, from - start), Math.min(length, to - start)];
      if (b - a < 1) return [];
      // It's led into the drawn road's lanes where the one goes on in the other.
      const [into, out] = [a > 0 && laid[i].lanesAt(a + 0.5), b < length && laid[i].lanesAt(b - 0.5)];
      return [{ from: a && a + lap, to: b < length ? b - lap : b, ...(into && { before: into }), ...(out && { after: out }) }];
    });
    const plain = isPlain(stretch.layout);
    const bits = outsideOf(plain ? [[0, length]] : joins, plain ? own.map((one) => ({ ...one, from: one.from && one.from - lap, to: one.to < length ? one.to + lap : one.to })) : own);
    return { stretch: { ...stretch, taken: [...own, ...bits].sort((a, b) => a.from - b.from) }, joins: bits.flatMap(({ from, to }) => laid[i].joinOf(from, to)) };
  });
  const stretches = split.map(({ stretch }) => stretch);
  const lying = stretches.map((stretch, i) => ({ ...laid[i], left: outside({ points: [], at: [0, laid[i].length] }, stretch.taken.map(({ from, to }): Stretch => [from, to])) }));
  const onTop = new Set(elements.filter((one) => lying.some((on) => liesOn(one, on))));
  return {
    // Those that are the tiles' from end to end have nothing left to lay.
    stretches: stretches.filter((_, i) => lying[i].left.some(([from, to]) => to - from > 0.1)),
    roads: drawing.roads.map((road) => laid.reduce((now, { meetings }) => meetingAt(now, meetings.filter((one) => one.road === road)), road)),
    joins: split.flatMap(({ joins }) => joins),
    onTop: elements.filter((one) => onTop.has(one)),
    paved: (at) =>
      laid.some(({ line, reach, ways }) => {
        const { offset, beyond } = nearest(line, at);
        return !beyond && offset > reach[0] && offset < reach[1] && ways.some(([from, to]) => offset > from && offset < to);
      }),
    inTiles: elements.filter((one) => !onTop.has(one)),
  };
}
/** What of some stretches isn't taken already. */
const outsideOf = (stretches: readonly Stretch[], taken: readonly PlanTaken[]) =>
  stretches.flatMap(([from, to]) => outside({ points: [], at: [from, to] }, taken.map((one): Stretch => [one.from, one.to]))).map(([from, to]) => ({ from, to }));

/** A stretch as it lies, and what drawn roads do to it. */
function laying(stretch: PlanStretch<unknown>, roads: readonly Flat[], index: number, before?: PlanStretch<unknown>, after?: PlanStretch<unknown>) {
  const { layout } = stretch;
  const line = groundLine(distinct(stretch.line));
  const length = lengthOf(line);
  const { perMetre } = line;
  const reach = layoutReach(layout);
  const by = Math.max(-reach[0], reach[1]) * perMetre;
  const [west, north, east, south] = extentOf(line.points);
  const box: Box = [west - by, north - by, east + by, south + by];
  const near = roads.filter((one) => meets(one.box, box));
  const own = partsOf(layout);
  const driven = [...layout.lanes, ...layout.decks.flatMap(({ tubes }) => tubes.flat())].some(({ kind }) => kind === "car" || kind === "bus" || kind === "tram");
  const across = driven ? own.road.edges : own.ground.edges;
  const [left, right] = [across[0], across[across.length - 1]];

  /** Its carriageways, from edge to edge. */
  const ways = own.ground.strips.flatMap((lane, i): Stretch[] => (kindInfo[lane.kind].carriageway ? [[own.ground.edges[i] - 0.01, own.ground.edges[i + 1] + 0.01]] : []));

  /** Drawn roads that run along it at a place: where they lie to its right, and which way they're seen. */
  const besideAt = (at: number) => {
    const spot = placeAt(line, at);
    return near.flatMap((one) => {
      if (one.ring || (driven && one.road.kind === "path") || !holdsIn(one.box, spot.at, by)) return [];
      const foot = nearest(one.ground, spot.at);
      const along = foot.dir[0] * spot.dir[0] + foot.dir[1] * spot.dir[1];
      if (foot.beyond > 0 || Math.abs(along) < 0.88) return [];
      const back = along < 0;
      const [from, to] = back ? [foot.offset - one.edges[1], foot.offset - one.edges[0]] : [one.edges[0] - foot.offset, one.edges[1] - foot.offset];
      return [{ one, back, from, to, off: back ? foot.offset : -foot.offset }];
    });
  };
  const runs = (at: number) => {
    let [covered, end] = [0, left];
    for (const { from, to } of besideAt(at).sort((a, b) => a.from - b.from)) {
      covered += Math.max(0, Math.min(right, to) - Math.max(end, from));
      end = Math.max(end, Math.min(right, to));
    }
    return covered >= share * (right - left);
  };
  const candidates = near.filter(({ ring, road }) => !ring && !(driven && road.kind === "path"));
  const alongside = candidates.length ? stretchesWhere(length, 3, 0.05, runs) : [];

  // Roundabouts drawn on it, where it's on the ground as they are.
  const onGround = !deckOf(own) && layout.lanes.length > 0;
  const rings = onGround ? near.filter(({ ring, road }) => ring && road.level === 0 && !road.tunnel) : [];
  const inside = rings.flatMap(({ ground }) => stretchesWhere(length, 2, 0.05, (at) => holds(ground.points, placeAt(line, at).at)));
  // And bridges over it, paths' too, however they lie across it.
  const span = groundReach(layout);
  const over = span ? near.filter(({ road, ring }) => road.level > 0 && !ring) : [];
  const under = over.length
    ? stretchesWhere(length, 2, 0.5, (at) => {
        const spot = placeAt(line, at);
        const out = rightOf(spot.dir);
        return over.some((one) => {
          if (!holdsIn(one.box, spot.at, by)) return false;
          for (let offset = span![0]; ; offset = Math.min(span![1], offset + 2)) {
            const place: W = [spot.at[0] + out[0] * offset * perMetre, spot.at[1] + out[1] * offset * perMetre];
            const foot = holdsIn(one.box, place, 0) ? nearest(one.ground, place) : undefined;
            if (foot && !foot.beyond && foot.offset > one.edges[0] && foot.offset < one.edges[1]) return true;
            if (offset >= span![1]) return false;
          }
        });
      })
    : [];
  const meetings = onGround ? near.filter(({ road }) => road.level === 0 && !road.tunnel && road.kind !== "path").flatMap((one) => (one.ring ? ringMeets(one, inside) : roadMeets(one))) : [];
  /** Where it crosses a roundabout's own line. */
  function ringMeets({ road, ground }: Flat, inside: readonly Stretch[]): Meet[] {
    return inside.flat().flatMap((along): Meet[] => {
      const { at } = placeAt(line, along);
      const foot = nearest(ground, at);
      return foot.distance < 0.3 ? [{ road, along, place: pointOf(at), after: segmentOf(ground, foot.along) }] : [];
    });
  }
  /** Where a road ends at it, or crosses it. */
  function roadMeets({ road, ground, edges }: Flat): Meet[] {
    const out: Meet[] = [];
    const [first, last] = [0, ground.points.length - 1];
    for (const [end, next] of [[first, 1], [last, last - 1]]) {
      const foot = nearest(line, ground.points[end]);
      const way = heading(ground.points[end], ground.points[next]);
      if (foot.beyond || foot.offset < span![0] - short || foot.offset > span![1] + short || Math.abs(way[0] * foot.dir[0] + way[1] * foot.dir[1]) > 0.88) continue;
      out.push({ road, along: foot.along, place: pointOf(foot.foot), end: end === first ? "start" : "end", half: Math.max(-edges[0], edges[1]) });
    }
    for (let i = 1; i < line.points.length; i++)
      for (let k = 1; k <= last; k++) {
        const [p, q, a, b] = [line.points[i - 1], line.points[i], ground.points[k - 1], ground.points[k]];
        const share = crossingShare(p, q, a, b);
        if (share === undefined) continue;
        const along = line.at[i - 1] + (line.at[i] - line.at[i - 1]) * share;
        const [way, dir] = [heading(a, b), heading(p, q)];
        // Not one that runs along it, nor where it ends just past the middle.
        if (Math.abs(way[0] * dir[0] + way[1] * dir[1]) > 0.88 || out.some((one) => Math.abs(one.along - along) < 12)) continue;
        out.push({ road, along, place: pointOf([p[0] + (q[0] - p[0]) * share, p[1] + (q[1] - p[1]) * share]), after: k - 1, half: Math.max(-edges[0], edges[1]) });
      }
    return out;
  }
  const clamp = ([from, to]: Stretch): Stretch => [Math.max(0, from), Math.min(length, to)];
  const upToRings = inside.flatMap(([from, to]): Stretch[] => [clamp([from - beforeRing, from]), clamp([to, to + beforeRing])]);
  const underBridges = bridged(under.map(([from, to]) => clamp([from - shadow, to + shadow])), scrap).flatMap(([from, to]) => outside({ points: [], at: [from, to] }, upToRings));
  const atRoads = meetings.flatMap(({ along, half }): Stretch[] => (half === undefined ? [] : [clamp([along - half - corners, along + half + corners])]));
  const joins = bridged([...bridged([...atRoads, ...underBridges], scrap).flatMap(([from, to]) => outside({ points: [], at: [from, to] }, [...inside, ...upToRings]))], 0).concat(upToRings).filter(([from, to]) => to - from > 0.5);

  /** The lanes of the one drawn road it goes on in there, seen its way. */
  const lanesAt = (at: number): Lane[] | undefined => {
    const those = besideAt(at).filter(({ one }) => !one.road.ramp);
    const [first] = those;
    return those.length === 1 && Math.abs(first.off) < inLine ? (first.back ? turned(first.one.road.lanes) : first.one.road.lanes) : undefined;
  };
  /** Where its strips lie where it goes on in another section's: half way to that one's, as those of that one are, a broader side in as far as that. */
  const leadsTo = (next: PlanStretch<unknown> | undefined): { edges: number[]; lean: { by: number[]; aside: number } } | undefined => {
    if (!next) return undefined;
    const { ground, left: outLeft, right: outRight, lean, aside } = meeting(own, partsOf(next.layout))[0];
    const [first, last] = [ground[0] + (outLeft?.by ?? 0), ground[ground.length - 1] - (outRight?.by ?? 0)];
    return { edges: ground.map((edge) => Math.max(first, Math.min(last, edge))), lean: { by: ground.map((edge, i) => (edge < first || edge > last ? 0 : (lean.get(i) ?? 0))), aside } };
  };
  /** The street itself from one place to another, as it's laid, as a drawn road. */
  const joinOf = (from: number, to: number): LaidRoad[] => {
    // A hand's breadth in under what's laid to both sides of it, but to a roundabout's own line where it ends in one.
    const inRing = (at: number) => inside.some((ends) => ends.some((end) => Math.abs(end - at) < 0.01));
    // One that's a street of the tiles all along meets a drawn road at its end.
    const exact = (at: number) => isPlain(layout) || inRing(at);
    const piece = slice(line, exact(from) ? from : Math.max(0, from - lap), exact(to) ? to : Math.min(length, to + lap));
    if (!piece || !layout.lanes.length) return [];
    const here = meetings.filter(({ along }) => along > from - 0.01 && along < to + 0.01);
    const run = denser(piece, here.map(({ along }) => along));
    const places = run.points.map((point, i) => here.find(({ along }) => Math.abs(along - run.at[i]) < 0.15)?.place ?? pointOf(point));
    if (isPlain(layout))
      for (const [i, at] of [[0, from], [places.length - 1, to]] as const) {
        if (at < 0.01 || at > length - 0.01 || inRing(at)) continue;
        const ends = near.flatMap(({ road, ground }) => [0, ground.points.length - 1].map((k) => ({ point: road.line[k ? road.line.length - 1 : 0], far: Math.hypot(ground.points[k][0] - run.points[i][0], ground.points[k][1] - run.points[i][1]) / perMetre })));
        const nearest = ends.sort((a, b) => a.far - b.far)[0];
        if (nearest?.far < 5) places[i] = nearest.point;
      }
    const road: DrawnRoad = { id: laidId(`${index}-${Math.round(from)}`), kind: layout.lanes.some(({ kind }) => kind === "shoulder") ? "main" : driven ? "street" : "path", line: places, lanes: layout.lanes, level: 0 };
    const [start, end] = [from < 0.01 ? leadsTo(before) : undefined, to > length - 0.01 ? leadsTo(after) : undefined];
    return [{ road, strips: { centre: -own.ground.edges[0], ...(start && { start: start.edges }), ...(end && { end: end.edges }), ...((start || end) && { leans: { ...(start && { start: start.lean }), ...(end && { end: end.lean }) } }) } }];
  };
  return { stretch, line, length, reach, box, taken: [...alongside, ...inside.map(clamp)], joins, meetings, ways, lanesAt, joinOf };
}
const holdsIn = ([west, north, east, south]: Box, [x, y]: W, by: number) => x > west - by && x < east + by && y > north - by && y < south + by;
/** Whether an element lies on what's laid of a stretch, over it: what's painted or stands there, and surfaces laid over roads. */
function liesOn(one: Placed, { stretch: { layout }, line, box, reach, left }: { stretch: Pick<PlanStretch<unknown>, "layout">; line: GroundLine; box: Box; reach: readonly [number, number]; left: readonly Stretch[] }) {
  if ("area" in one && (!liesOver(one.area) || one.area.surface === "building")) return false;
  // On the ground's plane, or on a bridge of its own.
  if (one.level < 0 || (one.level > 0 && !layout.decks.some((deck) => !isUnder(deck)))) return false;
  const by = overhang * line.perMetre;
  if (!left.length || !meets(one.box, [box[0] - by, box[1] - by, box[2] + by, box[3] + by])) return false;
  const on = (at: W) => {
    const { along, offset, beyond } = nearest(line, at);
    return beyond < overhang && offset > reach[0] - overhang && offset < reach[1] + overhang && left.some(([from, to]) => along > from - overhang && along < to + overhang);
  };
  if ("thing" in one) return on(one.at);
  const run = "area" in one ? edgeOf(one.ring, one.perMetre) : one.ground;
  const length = lengthOf(run);
  return denser(run, Array.from({ length: Math.floor(length / 5) }, (_, i) => (i + 1) * 5)).points.some(on);
}
/** A ring as a line, round to where it begins. */
function edgeOf(ring: readonly W[], perMetre: number) {
  const points = [...ring, ring[0]];
  const at = points.reduce<number[]>((sums, [x, y], i) => [...sums, i ? sums[i - 1] + Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) / perMetre : 0], []);
  return { points, at };
}
