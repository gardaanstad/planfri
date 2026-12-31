/**
 * Planned streets joined to today's, tile by tile (street-store.ts), so that
 * each junction is drawn as any other: OpenStreetMap's streets meet where
 * they share a point, and a planned one lies some way off the street it's
 * instead of, whose points its side streets have. Here they get points on
 * the planned one:
 *
 * - a street that crosses it or ends within it does so on its line, however
 *   many of today's points it had there;
 * - where the plan ends it goes on in today's street, at the junction it
 *   ends by, if it ends by one;
 * - it stops at a roundabout and goes on past it, but for a busway that
 *   runs through its middle today; and it lies on the bridge today's street
 *   is on;
 * - a crossing goes over it from kerb to kerb, and one over a side street
 *   moves with the kerb by it, to stay at the mouth.
 *
 * Pure, and the same from whichever tile it's worked out in.
 */
import type { Point, Status } from "../data";
import { onewayOf } from "../osm-lanes";
import { laneOffsets } from "../street";
import { crossingShare } from "../street-corners";
import { type StreetLine, extentOf, isCrossing } from "../street-geometry";
import { type GroundLine, type Nearest, type Stretch, type W, cutWays, distinct, groundLine, heading, lengthOf, nearest, outside, placeAt, pointOf, slice, stretchesWhere, worldOf } from "../street-line";
import type { StreetWay } from "../street-tiles";
import { type LaidStrips, lineWithin } from "./lines";
import { type DrawnRoad, isPaved, isRing, placeKey, placeOf } from "./model";

/** A planned road among a tile's streets, by a number of its own. */
export type Planned = { road: DrawnRoad; status?: Status; strips?: LaidStrips; id: number };

/** How far from a plan's end the junction or the street it goes on in may lie, how near its ends a street that comes in does so at them, and how near each other two do so at one place, in metres. */
const [endsBy, atEnd, together] = [13, 8, 2.5];
/** The shortest bit of today's street left between a plan's end and a junction, in metres. */
const leftover = 24;
/** How far past a planned street's edges a point of another's is still within it, in metres. */
const slack = 1.5;
/** How far off a planned street today's own may lie where it's on a bridge, in metres. */
const sameStreet = 9;
/** How far out along a side street a crossing is at its mouth, and how far from the kerb across it one's middle is at least, in metres. */
const [mouth, clear] = [26, 3.4];

type Spot = { point: Point; at: W; /** One of the way's own, not where it's cut. */ own: boolean };
type Piece = { line: StreetLine; spots: Spot[]; changed: boolean };
type Laid = Planned & { ground: GroundLine; reach: [number, number]; kerbs: [number, number]; box: readonly [number, number, number, number]; joints: { along: number; point: Point }[]; ends: { start?: Point; end?: Point }; rings: Stretch[]; /** How it lay before it was led aside: today's streets were cut off by that. */ was: GroundLine; bridges: { from: number; to: number; layer: number }[] };

const spotOf = (at: W, own = false): Spot => { const point = placeOf(pointOf(at)); return { point, at: worldOf(point), own }; };
const same = (a: Point, b: Point) => placeKey(placeOf(a)) === placeKey(placeOf(b));
const cross = (a: W, b: W) => a[0] * b[1] - a[1] * b[0];

export function joinStreets(ways: readonly StreetWay[], lines: ReadonlyMap<number, StreetLine>, hidden: ReadonlyMap<number, readonly Stretch[]>, planned: readonly Planned[]): { ways: StreetWay[]; planned: Planned[]; /** The stretches of today's bridges the planned lie on instead of. */ away: Map<number, Stretch[]> } {
  const away = new Map<number, Stretch[]>();
  const laid = planned.flatMap((one): Laid[] => {
    const { road, strips } = one;
    if (road.level !== 0 || road.tunnel || road.kind === "path" || road.ramp || isRing(road)) return [];
    const points = distinct(road.line);
    if (points.length < 2) return [];
    const ground = groundLine(points);
    const all = laneOffsets(road.lanes, strips?.centre ?? lineWithin(road.lanes));
    const paved = all.filter(({ lane }) => isPaved(lane));
    if (!paved.length) return [];
    const reach: [number, number] = [all[0].from, all[all.length - 1].to];
    const by = (Math.max(-reach[0], reach[1]) + 15) * ground.perMetre;
    const [west, north, east, south] = extentOf(ground.points);
    return [{ ...one, ground, reach, kerbs: [paved[0].from, paved[paved.length - 1].to], box: [west - by, north - by, east + by, south + by], joints: [], ends: {}, rings: [], was: ground, bridges: [] }];
  });
  if (!laid.length) return { ways: [...ways], planned: [...planned], away };
  const touches = ({ extent }: StreetLine, { box }: Laid) => extent[0] < box[2] && extent[2] > box[0] && extent[1] < box[3] && extent[3] > box[1];

  /** Whether a roundabout's way may be of one it comes to, on its far side. */
  const isBy = ({ extent }: StreetLine, { box, ground }: Laid) => { const by = 70 * ground.perMetre; return extent[0] - by < box[2] && extent[2] + by > box[0] && extent[1] - by < box[3] && extent[3] + by > box[1]; };
  // Today's roads there, as far as they stay.
  const pieces = new Map<number, Piece[]>();
  const roads: StreetLine[] = [];
  const kept = new Set<number>();
  for (const line of lines.values()) {
    if (!line.road || line.tunnel || !laid.some((one) => (isRound(line) ? isBy(line, one) : touches(line, one)))) continue;
    roads.push(line);
    if (line.layer !== 0) continue;
    // A roundabout a street laid out from its sections comes to stays one, all of it.
    const crossed = isRound(line) && laid.some((one) => one.strips && isBy(line, one));
    const away = crossed ? [] : (hidden.get(line.id) ?? []);
    if (crossed && hidden.has(line.id)) kept.add(line.id);
    const length = lengthOf(line);
    pieces.set(line.id, outside(line, away).flatMap(([from, to]): Piece[] => {
      const run = to - from > 0.5 ? slice(line, from, to) : undefined;
      if (!run) return [];
      const own = new Map(line.at.map((at, i) => [at, line.latlng[i]]));
      const spots = run.points.map((at, i): Spot => { const point = own.get(run.at[i]); return point ? { point, at, own: true } : spotOf(at); });
      return [{ line, spots, changed: from > 0 || to < length || kept.has(line.id) }];
    }));
  }
  const all = () => [...pieces.values()].flat();

  for (const one of laid) {
    // The bridge today's street is on carries it too: nothing under that meets it.
    const over = roads.filter((line) => line.layer > 0 && touches(line, one));
    if (!over.length) continue;
    for (const line of over) {
      for (const [from, to] of stretchesWhere(lengthOf(one.ground), 3, 0.3, (at) => {
        const spot = placeAt(one.ground, at);
        const foot = nearest(line, spot.at);
        return !foot.beyond && foot.distance < sameStreet && Math.abs(foot.dir[0] * spot.dir[0] + foot.dir[1] * spot.dir[1]) > 0.93;
      })) if (to - from > 5) one.bridges.push({ from, to, layer: line.layer });
      const gone = stretchesWhere(lengthOf(line), 3, 0.3, (at) => {
        const spot = placeAt(line, at);
        const foot = nearest(one.ground, spot.at);
        return !foot.beyond && foot.offset > one.reach[0] - slack && foot.offset < one.reach[1] + slack && Math.abs(foot.dir[0] * spot.dir[0] + foot.dir[1] * spot.dir[1]) > 0.93;
      }).filter(([from, to]) => to - from > 5);
      if (gone.length) away.set(line.id, [...(away.get(line.id) ?? []), ...gone]);
    }
  }
  const raised = (one: Laid, along: number) => one.bridges.some(({ from, to }) => along > from && along < to);

  for (const one of laid) {
    const rings = ringsOf(all().filter(({ line }) => isRound(line) && isBy(line, one)));
    followBusways(one, rings);
    meetRings(one, rings);
  }
  // Each end first: what comes in by it does so there.
  for (const one of laid) for (const end of ["start", "end"] as const) settleEnd(one, end);
  for (const one of laid) meetRoads(one);
  for (const one of laid) meetDrawn(one);
  const paths = new Map<number, Point[]>();
  for (const line of lines.values()) if (!line.road && !line.tunnel && line.layer === 0 && !line.tags.railway && (isCrossing(line) || line.tags.highway === "cycleway") && !(hidden.get(line.id)?.length)) for (const one of laid) if (touches(line, one)) meetPath(one, line);
  moveCrossings();

  const out = ways.flatMap((way): StreetWay[] => {
    const own = pieces.get(way.id);
    const flat = (points: readonly Point[]) => points.flat();
    if (own?.some(({ changed }) => changed) || (own && !own.length && hidden.has(way.id)))
      return own!.filter(({ spots }) => spots.length > 1).map(({ spots }, i) => ({ ...way, id: way.id + (i + 1) * cutWays, line: flat(spots.map(({ point }) => point)) }));
    const path = paths.get(way.id);
    return [path ? { ...way, line: flat(path) } : way];
  });
  const byId = new Map(laid.map((one) => [one.id, one]));
  return { ways: out, planned: planned.flatMap((one) => { const known = byId.get(one.id); return known ? cutUp(known) : [one]; }), away };

  /** A place on a planned street for others to meet it at: one there already, where that's near by. */
  function jointAt(one: Laid, along: number, at?: Point): Point {
    const length = lengthOf(one.ground);
    for (const [end, far] of [["start", along], ["end", length - along]] as const) if (far < atEnd) return one.ends[end] ?? placeOf(end === "start" ? one.road.line[0] : one.road.line[one.road.line.length - 1]);
    const known = one.joints.find((joint) => Math.abs(joint.along - along) < together);
    if (known) return known.point;
    const point = at ?? placeOf(pointOf(placeAt(one.ground, along).at));
    one.joints.push({ along, point });
    return point;
  }

  type Ring = { ring: Piece[]; middle: W; reach: number };
  /** Roundabouts, each of its ways, as far as they've been read. */
  function ringsOf(ways: readonly Piece[]): Ring[] {
    const out: Ring[] = [];
    const left = [...ways];
    while (left.length) {
      const ring = [left.pop()!];
      for (let more = true; more; ) {
        const next = left.findIndex(({ spots }) => ring.some((other) => [spots[0], spots[spots.length - 1]].some(({ point }) => same(point, other.spots[0].point) || same(point, other.spots[other.spots.length - 1].point))));
        if ((more = next >= 0)) ring.push(...left.splice(next, 1));
      }
      const middle = middleOf(ring.map(({ spots }) => spots.map(({ at }) => at)));
      if (!middle) continue;
      const places = ring.flatMap(({ spots }) => spots.map(({ at }) => at));
      const reach = places.reduce((sum, [x, y]) => sum + Math.hypot(x - middle[0], y - middle[1]), 0) / places.length;
      out.push({ ring, middle, reach });
    }
    return out;
  }
  /** Where it's inside a roundabout. */
  function insideOf({ ground }: Laid, { middle, reach }: Ring) {
    return stretchesWhere(lengthOf(ground), 1, 0.05, (along) => { const [x, y] = placeAt(ground, along).at; return Math.hypot(x - middle[0], y - middle[1]) < reach; });
  }
  /** A busway through a roundabout's middle lies as today's does there, which is on the ground, led to it from some way off. */
  function followBusways(one: Laid, rings: readonly Ring[]) {
    for (const ring of rings)
      for (const [from, to] of insideOf(one, ring)) {
        const { ground, road } = one;
        const busway = runsThrough(one, from, to);
        const nodes = (busway?.latlng ?? []).flatMap((point, i) => {
          const at = busway!.points[i];
          const { along } = nearest(ground, at);
          return along > from - 10 && along < to + 10 && Math.hypot(at[0] - ring.middle[0], at[1] - ring.middle[1]) < ring.reach + ground.perMetre ? [{ along, point }] : [];
        });
        if (nodes.length < 2) continue;
        if (nodes[0].along > nodes[nodes.length - 1].along) nodes.reverse();
        const off = Math.max(...[nodes[0], nodes[nodes.length - 1]].map(({ point }) => Math.abs(nearest(ground, worldOf(point)).offset)));
        const by = Math.max(12, off * 6);
        const own = ground.at.map((along, i) => ({ along, point: road.line.length === ground.points.length ? road.line[i] : pointOf(ground.points[i]) }));
        const length = lengthOf(ground);
        const ends = [from - by, to + by].map((along) => (along > 0 && along < length ? [{ along, point: pointOf(placeAt(ground, along).at) }] : []));
        const line = distinct([...own.filter(({ along }, i) => along < from - by || !i), ...ends[0], ...nodes, ...ends[1], ...own.filter(({ along }, i) => along > to + by || i === own.length - 1)].map(({ point }) => point));
        one.road = { ...road, line };
        one.ground = groundLine(line);
      }
  }
  /** A roundabout it comes to: it ends at it, and begins again past it. */
  function meetRings(one: Laid, rings: readonly Ring[]) {
    const { ground } = one;
    const length = lengthOf(ground);
    for (const { ring, middle, reach } of rings) {
      for (const [from, to] of insideOf(one, { ring, middle, reach })) {
        if (!runsThrough(one, from, to)) one.rings.push([from, to]);
        for (const along of [from, to]) {
          if (along < 0.1 || along > length - 0.1) continue;
          // On its own line there, which is no circle to the metre.
          const at = placeAt(ground, along).at;
          let best = { far: Infinity, piece: ring[0], after: 1, on: at };
          for (const piece of ring)
            for (let k = 1; k < piece.spots.length; k++) {
              const [p, q] = [piece.spots[k - 1].at, piece.spots[k].at];
              const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
              const share = Math.max(0, Math.min(1, ((at[0] - p[0]) * dx + (at[1] - p[1]) * dy) / (dx * dx + dy * dy || 1)));
              const on: W = [p[0] + dx * share, p[1] + dy * share];
              const far = Math.hypot(at[0] - on[0], at[1] - on[1]) / ground.perMetre;
              if (far < best.far) best = { far, piece, after: k, on };
            }
          const { piece, after, on } = best;
          const near = [after - 1, after].map((k) => piece.spots[k]).find((spot) => Math.hypot(spot.at[0] - on[0], spot.at[1] - on[1]) < 1.5 * ground.perMetre);
          const spot = near ?? spotOf(on);
          if (!near) {
            piece.spots.splice(after, 0, spot);
            piece.changed = true;
          }
          one.joints.push({ along, point: placeOf(spot.point) });
        }
      }
    }
  }
  /** Today's busway through a roundabout's middle there, for a street of buses alone to go as it does. */
  function runsThrough({ road: { lanes }, ground }: Laid, from: number, to: number) {
    if (from < 1 || to > lengthOf(ground) - 1 || to - from < 8 || lanes.some((lane) => isPaved(lane) && lane.kind !== "bus" && lane.kind !== "tram")) return undefined;
    return roads.find((line) => line.layer === 0 && !isRound(line) && stretchesWhere(to - from, 2, 0.5, (at) => {
      const spot = placeAt(ground, from + at);
      const foot = nearest(line, spot.at);
      return !foot.beyond && foot.distance < sameStreet && Math.abs(foot.dir[0] * spot.dir[0] + foot.dir[1] * spot.dir[1]) > 0.7;
    }).reduce((sum, [a, b]) => sum + b - a, 0) > 0.75 * (to - from));
  }
  /** Where a plan ends: at the junction by it, or where today's street goes on. */
  function settleEnd(one: Laid, end: "start" | "end") {
    const line = one.road.line;
    const last = placeOf(end === "start" ? line[0] : line[line.length - 1]);
    // It goes on in another planned one.
    if (planned.some((other) => other.id !== one.id && (same(other.road.line[0], last) || same(other.road.line[other.road.line.length - 1], last) || other.road.line.some((point) => same(point, last))))) return;
    const length = lengthOf(one.ground);
    const along = end === "start" ? 0 : length;
    if (one.rings.some(([from, to]) => from <= along && to >= along) || raised(one, along)) return;
    const { at, dir } = placeAt(one.ground, along);
    const out: W = end === "start" ? [-dir[0], -dir[1]] : dir;
    // Its two ways far apart, they go on in today's two, not at one point between them.
    const broad = isBroad(one);
    let best: { spot: Spot; score: number } | undefined;
    const count = new Map<string, number>();
    const near = all().filter(({ line }) => touches(line, one) && !isRound(line));
    const across = new Set<string>();
    for (const { spots, line } of all()) for (const [i, { point, at: spot }] of spots.entries()) {
      const way = heading(spots[Math.max(0, i - 1)].at, i ? spot : spots[1]?.at ?? spot);
      if (!line.minor && Math.abs(way[0] * out[0] + way[1] * out[1]) < 0.6) across.add(placeKey(point));
      count.set(placeKey(point), (count.get(placeKey(point)) ?? 0) + (line.minor ? 0 : i && i < spots.length - 1 ? 2 : 1));
    }
    for (const { spots, line } of near)
      for (const [i, spot] of spots.entries()) {
        const [dx, dy] = [(spot.at[0] - at[0]) / one.ground.perMetre, (spot.at[1] - at[1]) / one.ground.perMetre];
        const far = Math.hypot(dx, dy);
        const aside = Math.abs(cross(out, [dx, dy]));
        if (far > endsBy || aside > 7 || line.minor) continue;
        const next = spots[i + 1] ?? spots[i - 1];
        const edge = i === 0 || i === spots.length - 1;
        const way = heading(spot.at, (i === 0 ? next : spots[i - 1]).at);
        // Today's street going on from there, or a junction.
        const onward = edge && !(broad && isOneWay(line)) && way[0] * out[0] + way[1] * out[1] > 0.8;
        const junction = (count.get(placeKey(spot.point)) ?? 0) > 2 && (!broad || across.has(placeKey(spot.point)));
        if (!onward && !junction) continue;
        const score = far - (junction ? 5 : 0);
        if (!best || score < best.score) best = { spot, score };
      }
    if (!best && broad) return;
    if (!best) {
      // Across a street's middle with no point there.
      for (const { spots, line } of near) {
        if (line.minor) continue;
        for (let k = 1; k < spots.length; k++) {
          const share = crossingShare([at[0] - out[0] * 9 * one.ground.perMetre, at[1] - out[1] * 9 * one.ground.perMetre], [at[0] + out[0] * 9 * one.ground.perMetre, at[1] + out[1] * 9 * one.ground.perMetre], spots[k - 1].at, spots[k].at);
          if (share === undefined) continue;
          const spot = spotOf([at[0] + out[0] * (share * 18 - 9) * one.ground.perMetre, at[1] + out[1] * (share * 18 - 9) * one.ground.perMetre]);
          for (const piece of near) for (let i = 1; i < piece.spots.length; i++) if (piece.spots[i - 1] === spots[k - 1] && piece.spots[i] === spots[k]) { piece.spots.splice(i, 0, spot); piece.changed = true; break; }
          one.ends[end] = spot.point;
          return;
        }
      }
      return;
    }
    // On to the junction its street comes to soon after, where that's all there's left of today's.
    if ((count.get(placeKey(best.spot.point)) ?? 0) < 3) {
      let from = best.spot;
      let far = 0;
      /** What's been passed of today's, way by way: all of it goes if there's a junction there. */
      const passed: { piece: Piece; spots: Spot[] }[] = [];
      while (far < leftover) {
        const piece = near.find((one) => !passed.some((other) => other.piece === one) && [one.spots[0], one.spots[one.spots.length - 1]].some((spot) => spot && same(spot.point, from.point)));
        if (!piece) break;
        const along = same(piece.spots[0].point, from.point) ? piece.spots : [...piece.spots].reverse();
        let i = 1;
        for (; i < along.length; i++) {
          far += Math.hypot(along[i].at[0] - along[i - 1].at[0], along[i].at[1] - along[i - 1].at[1]) / one.ground.perMetre;
          if (far > leftover || (count.get(placeKey(along[i].point)) ?? 0) > 2) break;
        }
        passed.push({ piece, spots: along.slice(0, Math.min(i, along.length - 1)) });
        from = along[Math.min(i, along.length - 1)];
        if (i < along.length) break;
      }
      if (far <= leftover && (count.get(placeKey(from.point)) ?? 0) > 2) {
        for (const { piece, spots } of passed) {
          piece.spots = piece.spots.filter((spot) => !spots.includes(spot));
          piece.changed = true;
        }
        best = { spot: from, score: 0 };
      }
    }
    one.ends[end] = placeOf(best.spot.point);
    // All cut off by it come to it.
    for (const piece of near)
      for (const i of [0, piece.spots.length - 1]) {
        const spot = piece.spots[i];
        if (spot.own || Math.hypot(spot.at[0] - best.spot.at[0], spot.at[1] - best.spot.at[1]) > 6 * one.ground.perMetre) continue;
        piece.spots[i] = { point: one.ends[end]!, at: best.spot.at, own: false };
        piece.changed = true;
      }
  }

  /** Streets that cross it or come in on it. */
  function meetRoads(one: Laid) {
    const { ground, reach } = one;
    const length = lengthOf(ground);
    const isEnd = (point: Point) => (one.ends.start && same(one.ends.start, point)) || (one.ends.end && same(one.ends.end, point));
    // What meets a roundabout goes on doing so.
    const rings = new Set(all().flatMap(({ line, spots }) => (isRound(line) && touches(line, one) ? spots.map(({ point }) => placeKey(point)) : [])));
    const within = ({ point, at }: Spot) => {
      if (isEnd(point) || rings.has(placeKey(point))) return undefined;
      const foot = nearest(ground, at);
      if (foot.beyond > 0 && (foot.beyond > 3 || (foot.along < length / 2 ? one.ends.start : one.ends.end))) return undefined;
      const inside = ({ offset, beyond }: Nearest) => !beyond && offset > reach[0] - slack && offset < reach[1] + slack;
      return (inside({ ...foot, beyond: 0 }) || (one.was !== ground && inside(nearest(one.was, at)))) && Math.hypot(foot.offset) < 60 && !raised(one, foot.along) && !one.rings.some(([from, to]) => foot.along > from - 1 && foot.along < to + 1) ? foot : undefined;
    };
    /** Where a broad street ends, today's two ways each go on as they are. */
    const goesOn = ({ line, spots }: Piece, i: number) => {
      if (spots[i].own || !isBroad(one) || !isOneWay(line) || (i && i < spots.length - 1)) return false;
      const { dir, along } = nearest(ground, spots[i].at);
      const way = heading(spots[i].at, spots[i ? i - 1 : 1]?.at ?? spots[i].at);
      return (along < 20 || along > length - 20) && Math.abs(way[0] * dir[0] + way[1] * dir[1]) > 0.8;
    };
    /** Each street's points within it one after another, and those of others at the same places. */
    const groups: { keys: Set<string>; best: { offset: number; along: number } }[] = [];
    const near = all().filter(({ line }) => touches(line, one) && !isRound(line));
    const runs: { piece: Piece; from: number; to: number }[] = [];
    for (const piece of near) {
      let from = -1;
      for (let i = 0; i <= piece.spots.length; i++) {
        const foot = i < piece.spots.length && !goesOn(piece, i) ? within(piece.spots[i]) : undefined;
        if (foot && from < 0) from = i;
        if (foot || from < 0) continue;
        runs.push({ piece, from, to: i - 1 });
        from = -1;
      }
    }
    for (const { piece, from, to } of runs) {
      // What only runs along it, all of it within, is of the street it's instead of.
      const keys = new Set<string>();
      let best = { offset: Infinity, along: 0 };
      for (let i = from; i <= to; i++) {
        const foot = within(piece.spots[i])!;
        keys.add(placeKey(piece.spots[i].point));
        if (Math.abs(foot.offset) < Math.abs(best.offset)) best = { offset: foot.offset, along: foot.along };
      }
      const joined = groups.filter((group) => [...keys].some((key) => group.keys.has(key)));
      for (const group of joined) {
        groups.splice(groups.indexOf(group), 1);
        for (const key of group.keys) keys.add(key);
        if (Math.abs(group.best.offset) < Math.abs(best.offset)) best = group.best;
      }
      groups.push({ keys, best });
    }
    const places = new Map(groups.flatMap(({ keys, best }) => { const point = jointAt(one, best.along); return [...keys].map((key) => [key, point] as const); }));
    for (const piece of near) {
      const next: Spot[] = [];
      for (const spot of piece.spots) {
        const point = within(spot) ? places.get(placeKey(spot.point)) : undefined;
        if (!point) next.push(spot);
        else if (!next.length || !same(next[next.length - 1].point, point)) next.push({ point, at: worldOf(point), own: false });
        if (point) piece.changed = true;
      }
      piece.spots = next;
      // One that crosses it between two points of its own.
      for (let k = 1; k < piece.spots.length; k++) {
        const [a, b] = [piece.spots[k - 1], piece.spots[k]];
        for (let i = 1; i < ground.points.length; i++) {
          const [p, q] = [ground.points[i - 1], ground.points[i]];
          const share = crossingShare(p, q, a.at, b.at);
          if (share === undefined || Math.abs(cross(heading(p, q), heading(a.at, b.at))) < 0.34) continue;
          const along = ground.at[i - 1] + (ground.at[i] - ground.at[i - 1]) * share;
          if (raised(one, along) || one.rings.some(([from, to]) => along >= from && along <= to)) continue;
          const point = jointAt(one, along);
          if (same(point, a.point) || same(point, b.point) || piece.spots.some((spot) => same(spot.point, point))) continue;
          piece.spots.splice(k, 0, { point, at: worldOf(point), own: false });
          piece.changed = true;
          k++;
          break;
        }
      }
    }
  }

  /** Two that are drawn, one across the other on the ground with no point they share. */
  function meetDrawn(one: Laid) {
    for (const other of laid) {
      if (other.id >= one.id || other.box[0] > one.box[2] || other.box[2] < one.box[0] || other.box[1] > one.box[3] || other.box[3] < one.box[1]) continue;
      if (one.road.line.some((point) => other.road.line.some((their) => same(point, their)))) continue;
      const [a, b] = [one.ground, other.ground];
      for (let i = 1; i < a.points.length; i++)
        for (let k = 1; k < b.points.length; k++) {
          const share = crossingShare(a.points[i - 1], a.points[i], b.points[k - 1], b.points[k]);
          if (share === undefined || Math.abs(cross(heading(a.points[i - 1], a.points[i]), heading(b.points[k - 1], b.points[k]))) < 0.34) continue;
          const point = jointAt(one, a.at[i - 1] + (a.at[i] - a.at[i - 1]) * share);
          other.joints.push({ along: nearest(b, worldOf(point)).along, point });
        }
    }
  }

  /** A crossing or a cycleway over it: at one point, and a crossing from kerb to kerb. */
  function meetPath(one: Laid, line: StreetLine) {
    const { ground, kerbs } = one;
    const points = paths.get(line.id) ?? line.latlng;
    const at = points.map(worldOf);
    for (let k = 1; k < at.length; k++)
      for (let i = 1; i < ground.points.length; i++) {
        const [p, q] = [ground.points[i - 1], ground.points[i]];
        const share = crossingShare(p, q, at[k - 1], at[k]);
        if (share === undefined || Math.abs(cross(heading(p, q), heading(at[k - 1], at[k]))) < 0.5) continue;
        const along = ground.at[i - 1] + (ground.at[i] - ground.at[i - 1]) * share;
        if (raised(one, along) || one.rings.some(([from, to]) => along >= from && along <= to)) return;
        const point = placeOf(pointOf(placeAt(ground, along).at));
        const inside = (spot: W) => { const { offset, along: there } = nearest(ground, spot); return Math.abs(there - along) < 8 && offset > kerbs[0] - 0.5 && offset < kerbs[1] + 0.5; };
        const [before, after] = [at.slice(0, k).findLastIndex((spot) => !inside(spot)), at.findIndex((spot, n) => n >= k && !inside(spot))];
        const way = heading(at[k - 1], at[k]);
        const slant = Math.abs(cross(heading(p, q), way));
        // On to the kerb, where it ended short of it.
        const past = (sign: 1 | -1): Point => {
          const right = cross(heading(p, q), way) * sign > 0;
          const far = ((right ? kerbs[1] : -kerbs[0]) + 0.3) / slant;
          const middle = worldOf(point);
          return placeOf(pointOf([middle[0] + way[0] * sign * far * ground.perMetre, middle[1] + way[1] * sign * far * ground.perMetre]));
        };
        // Its own sidewalks are what a crossing comes from: no paving of today's over them.
        const [onSide, onOther] = ([-1, 1] as const).map((sign) => (cross(heading(p, q), way) * sign > 0 ? one.reach[1] - kerbs[1] : kerbs[0] - one.reach[0]) > 1 && isCrossing(line));
        paths.set(line.id, [...(before < 0 || onSide ? [past(-1)] : points.slice(0, before + 1)), point, ...(after < 0 || onOther ? [past(1)] : points.slice(after))]);
        // Not by a junction's own point, whose mouth it's in.
        if (!one.joints.some((joint) => Math.abs(joint.along - along) < 1)) one.joints.push({ along, point });
        return;
      }
  }

  /** Crossings over the streets that come in, at their mouths as they are now. */
  function moveCrossings() {
    const crossings = [...lines.values()].filter((line) => isCrossing(line) && !line.road && laid.some((one) => touches(line, one)) && !paths.has(line.id));
    if (!crossings.length) return;
    for (const piece of all()) {
      if (piece.line.minor || isRound(piece.line)) continue;
      for (const one of laid) {
        if (!touches(piece.line, one)) continue;
        for (const [i, joint] of piece.spots.entries()) {
          if (joint.own || !(one.joints.some(({ point }) => same(point, joint.point)) || [one.ends.start, one.ends.end].some((point) => point && same(point, joint.point)))) continue;
          for (const step of [1, -1] as const) {
            // Out along it to the crossings near the mouth.
            let far = 0;
            for (let k = i + step; piece.spots[k] && far < mouth; k += step) {
              far += Math.hypot(piece.spots[k].at[0] - piece.spots[k - step].at[0], piece.spots[k].at[1] - piece.spots[k - step].at[1]) / piece.line.perMetre;
              const over = crossings.find((line) => !paths.has(line.id) && line.latlng.some((point) => same(point, piece.spots[k].point)));
              if (!over || far > mouth) continue;
              const by = shiftOf(one, joint.at, piece.spots[i + step].at, far);
              if (Math.abs(by) < 0.4) break;
              const way = heading(piece.spots[k - step].at, piece.spots[k].at);
              const moved = (at: W): Point => placeOf(pointOf([at[0] + way[0] * by * piece.line.perMetre, at[1] + way[1] * by * piece.line.perMetre]));
              const [from, to] = [piece.spots[k].point, moved(piece.spots[k].at)];
              paths.set(over.id, over.latlng.map((point, n) => (same(point, from) ? to : moved(over.points[n]))));
              // Its place on the street among the points that are farther out, or nearer.
              const [spot] = piece.spots.splice(k, 1);
              const target = far + by;
              let [at, on] = [step === 1 ? i : i - 1, 0];
              while (piece.spots[at] && piece.spots[at + step]) {
                const length = Math.hypot(piece.spots[at + step].at[0] - piece.spots[at].at[0], piece.spots[at + step].at[1] - piece.spots[at].at[1]) / piece.line.perMetre;
                if (on + length >= target) break;
                on += length;
                at += step;
              }
              piece.spots.splice(step === 1 ? at + 1 : at, 0, { ...spot, point: to, at: worldOf(to), own: false });
              piece.changed = true;
              break;
            }
          }
          break;
        }
      }
    }
  }
  /** How much farther out along a side street its crossing is to lie: as much as the kerb across its mouth has moved, and clear of that. */
  function shiftOf(one: Laid, joint: W, next: W, far: number) {
    const foot = nearest(one.ground, joint);
    const way = heading(joint, next);
    const right = cross(foot.dir, way) > 0;
    const slant = Math.max(0.4, Math.abs(cross(foot.dir, way)));
    const now = (right ? one.kerbs[1] : -one.kerbs[0]) / slant;
    // Today's kerb on that side, of the street it's instead of.
    let before: number | undefined;
    for (const line of roads) {
      if (line.minor || !hidden.has(line.id)) continue;
      const there = nearest(line, joint);
      if (there.beyond > 2 || there.distance > 14) continue;
      const along = there.dir[0] * foot.dir[0] + there.dir[1] * foot.dir[1];
      if (Math.abs(along) < 0.88) continue;
      // Where its line lies to the right of the planned one's, and its kerb from that.
      const off = -there.offset * Math.sign(along);
      const kerb = (right ? 1 : -1) * off + ((right ? 1 : -1) * along > 0 ? line.kerbs[1] : -line.kerbs[0]);
      before = Math.max(before ?? -Infinity, kerb / slant);
    }
    const asked = before === undefined ? far : far + now - before;
    return Math.max(asked, now + clear) - far;
  }

  /** A planned street with its joints among its points, in parts: up to a roundabout and past it, and on a bridge. */
  function cutUp(one: Laid): Planned[] {
    const { ground, road, strips, joints, ends, rings, bridges } = one;
    const length = lengthOf(ground);
    const cuts = [...new Set(bridges.flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b).filter((at, i, all) => at > 3 && at < length - 3 && (!i || at - all[i - 1] > 3));
    const parts = outside({ points: [], at: [0, length] }, rings).flatMap(([from, to]) => {
      const inner = cuts.filter((at) => at > from + 3 && at < to - 3);
      return [from, ...inner].map((start, i): Stretch => [start, inner[i] ?? to]);
    }).filter(([from, to]) => to - from > 2);
    /** How near an end that has moved its own points give way to it, and how near a joint: places are told to a decimetre, which close by each other turns a street. */
    const clearOf = 3;
    const aside = (end: "start" | "end") => { const point = ends[end]; return point ? Math.max(9, Math.abs(nearest(ground, worldOf(point)).offset) * 5) : 0; };
    const round = { start: aside("start"), end: aside("end") };
    const all = [...ground.at.map((along, i) => ({ along, point: placeOf(road.line.length === ground.points.length ? road.line[i] : pointOf(ground.points[i])), fixed: false })), ...joints.map((joint) => ({ ...joint, fixed: true }))].sort((a, b) => a.along - b.along);
    return parts.map(([from, to], i): Planned => {
      const at = (along: number): Point => joints.find((joint) => Math.abs(joint.along - along) < 0.05)?.point ?? placeOf(pointOf(placeAt(ground, along).at));
      const [first, last] = [from ? at(from) : (ends.start ?? placeOf(road.line[0])), to < length ? at(to) : (ends.end ?? placeOf(road.line[road.line.length - 1]))];
      const inner = all.filter(({ along, fixed }) => along > from + (fixed ? 0.3 : !from && ends.start ? round.start : 0.6) && along < to - (fixed ? 0.3 : to === length && ends.end ? round.end : 0.6));
      // Its own points close by a joint would only make it wobble.
      const spaced = inner.filter(({ along, fixed }) => fixed || (!joints.some((joint) => Math.abs(joint.along - along) < clearOf) && along > from + clearOf && along < to - clearOf));
      const line = [first, ...spaced.map(({ point }) => point), last].filter((point, k, those) => !k || !same(point, those[k - 1]));
      const layer = bridges.find((bridge) => (from + to) / 2 > bridge.from && (from + to) / 2 < bridge.to)?.layer ?? 0;
      return { ...one, id: one.id - i * 1e6, road: { ...road, line, level: layer }, ...(strips && { strips: { ...strips, start: from ? undefined : strips.start, end: to < length ? undefined : strips.end } }) };
    }).map(({ road, status, strips, id }) => ({ road, ...(status && { status }), ...(strips && { strips }), id }));
  }
}
/** The middle of what goes round, by all of it or an arc. */
function middleOf(lines: readonly (readonly W[])[]): W | undefined {
  const all = lines.flat();
  if (all.length < 3) return undefined;
  // The circle that fits them all best, from the first, so what's left of the numbers is where they lie.
  const [ox, oy] = all[0];
  let [xx, xy, yy, x, y, xz, yz, z] = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const [px, py] of all) {
    const [a, b] = [(px - ox) * 1e5, (py - oy) * 1e5];
    const c = a * a + b * b;
    xx += a * a; xy += a * b; yy += b * b; x += a; y += b; xz += a * c; yz += b * c; z += c;
  }
  const n = all.length;
  const [a, b, c] = [xx - (x * x) / n, xy - (x * y) / n, yy - (y * y) / n];
  const [d, e] = [(xz - (x * z) / n) / 2, (yz - (y * z) / n) / 2];
  const det = a * c - b * b;
  return Math.abs(det) < 1e-12 ? undefined : [ox + (d * c - e * b) / det / 1e5, oy + (e * a - d * b) / det / 1e5];
}
/** Whether its two ways lie so far apart that today's street goes on in two. */
const isBroad = ({ kerbs, road }: Laid) => kerbs[1] - kerbs[0] > 14 && new Set(road.lanes.flatMap(({ kind, dir }) => (kind === "car" && dir ? [dir] : []))).size > 1;
const isOneWay = ({ tags }: StreetLine) => onewayOf(tags) !== 0;
const isRound = ({ tags }: StreetLine) => tags.junction === "roundabout" || tags.junction === "circular";
