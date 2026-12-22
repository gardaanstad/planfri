/**
 * A street's cross-section read off OpenStreetMap at a point: a line cut
 * across the street there, through every way it meets within reach (the
 * street's own lanes, sidewalks and cycleways drawn beside it, tram
 * tracks), each way's strips set where it lies. A sidewalk drawn beside the
 * street reaches its kerb (`sidewalkReach`), as the map draws it; what else
 * lies between ways and no way accounts for is `unknown`, and the cut stops
 * where a wide gap says the street has ended. A width the map doesn't have
 * tagged is an estimate (`about`), as is how deep or high another level is. What runs along it in tunnels
 * under and on bridges over are its other levels. Pure, as street-geometry.ts
 * is.
 */
import { type Deck, type Lane, kindInfo, laneOffsets, mostDecks, mostTubes, totalWidth, turned } from "./street";
import { type StreetLine, isCrossing, isSidewalk, sidewalkReach } from "./street-geometry";
import { onewayOf } from "./osm-lanes";
import { type W, bearingOf, heading, nearest, opposed, rightOf } from "./street-line";
import { crossingShare } from "./street-corners";

export type StreetCutResult = {
  /** On the ground, left to right looking along `bearing`. */
  lanes: Lane[];
  /** Over and under it. */
  decks: Deck[];
  /** How far to the right of the street's own line its left edge lies, in metres. */
  left: number;
  /** The way it's looked along, degrees clockwise from north. */
  bearing: number;
  /** The ways it went through, the street's own first. */
  ways: number[];
};

type Piece = { lane: Lane; from: number; to: number; /** The way it's a strip of. */ way: number; rank: number; sidewalk: boolean; /** A driveway's or a car park's beside the street, not of it. */ apart: boolean; /** The street it's one way of: a road's name or number, where its ways are drawn apart. */ street?: string };

const bridged = (line: StreetLine) => Boolean(line.tags.bridge && line.tags.bridge !== "no");
/** How far to each side roads on other levels are looked for, in metres, and how far apart two of them are one level's. */
const levelReach = 60;
const oneLevel = 45;
/** How near the ground's own strips a level lies to be shown under or over a street pressed on the map, in metres: one further off isn't the street's. */
const ownLevel = 5;
/** Ground narrower than this between a sidewalk and what's by it is the sidewalk's, in metres. */
const scrap = 0.6;

/**
 * The section across `main` at the point nearest `at`, as far as `reach`
 * metres each side, looked along the way `main` is drawn, or along
 * `bearing` where given (the section's own). Roads in tunnels under it and
 * on bridges over it that run its way are its other levels. `paved` for one
 * shown beside the map: the ground from the kerb to a sidewalk is paving, as the map
 * fills it (street-fill.ts), where a project's section leaves it unknown, and
 * levels that lie off to the street's side aren't its own.
 */
export function cutAcross(lines: Iterable<StreetLine>, main: StreetLine, at: W, options: { reach?: number; bearing?: number; paved?: boolean } = {}): StreetCutResult {
  const reach = options.reach ?? 30;
  const near = nearest(main, at);
  const turn = options.bearing !== undefined && opposed(bearingOf(near.dir), options.bearing);
  const dir: W = turn ? [-near.dir[0], -near.dir[1]] : near.dir;
  const right = rightOf(dir);
  const origin = near.foot;
  const ways: number[] = [];
  const stripsOf = (line: StreetLine, lineDir: W) => {
    const same = lineDir[0] * dir[0] + lineDir[1] * dir[1] >= 0;
    const lanes = same ? line.lanes : turned(line.lanes);
    return { lanes, centre: same ? line.centre : totalWidth(line.lanes) - line.centre };
  };

  // Every way the cut crosses that runs along the street, not across it.
  const end = (side: 1 | -1): W => [origin[0] + right[0] * side * levelReach * main.perMetre, origin[1] + right[1] * side * levelReach * main.perMetre];
  const [a, b] = [end(-1), end(1)];
  const met: { line: StreetLine; offset: number; dir: W }[] = [];
  for (const line of lines) {
    if (line.id === main.id || isCrossing(line)) continue;
    let best: { offset: number; dir: W } | undefined;
    for (let i = 0; i < line.points.length - 1; i++) {
      const hit = crossingShare(a, b, line.points[i], line.points[i + 1]);
      if (hit === undefined) continue;
      const lineDir = heading(line.points[i], line.points[i + 1]);
      if (Math.abs(lineDir[0] * dir[0] + lineDir[1] * dir[1]) < 0.7) continue;
      const offset = (hit - 0.5) * 2 * levelReach;
      if (!best || Math.abs(offset) < Math.abs(best.offset)) best = { offset, dir: lineDir };
    }
    // The way the street goes on in, where the cut falls just where one ends.
    const goesOn = (other: StreetLine, offset: number) => line.road && other.road && line.tunnel === other.tunnel && line.layer === other.layer && Math.abs(best!.offset - offset) < 1.2;
    if (best && !goesOn(main, 0) && !met.some((one) => goesOn(one.line, one.offset))) met.push({ line, ...best });
  }

  // On the ground: the street itself, or over one in a tunnel the road nearest it, and what lies beside.
  const onGround = met.filter(({ line }) => !line.tunnel && (bridged(main) ? line.layer === main.layer : !bridged(line)));
  const own = main.tunnel
    ? onGround.filter(({ line, offset }) => line.road && Math.abs(offset) < 20).sort((x, y) => Math.abs(x.offset) - Math.abs(y.offset))[0]
    : { line: main, offset: 0, dir: near.dir };
  const strips: Piece[] = [];
  const place = ({ line, offset, dir: lineDir }: { line: StreetLine; offset: number; dir: W }, rank: number) => {
    const { lanes, centre } = stripsOf(line, lineDir);
    for (const { lane, from, to } of laneOffsets(lanes, centre)) strips.push({ lane, from: offset + from, to: offset + to, way: line.id, rank, sidewalk: isSidewalk(line), apart: rank > 0 && line.minor && line.road && line.lanes.every((one) => one.kind === "car" && !one.rails), ...(line.road && onewayOf(line.tags) && { street: line.tags.name ?? line.tags.ref }) });
    ways.push(line.id);
  };
  if (own) {
    place(own, 0);
    for (const one of onGround) if (one !== own && Math.abs(one.offset - own.offset) <= reach) place(one, 1 + Math.abs(one.offset - own.offset));
  }

  // Under it and over it.
  const off = [...(main.tunnel ? [{ line: main, offset: 0, dir: near.dir }] : []), ...met].filter(({ line, offset }) => line.road && (line.tunnel || (bridged(line) && !bridged(main) && Math.abs(offset) <= reach)));
  const levels: (typeof off)[] = [];
  for (const one of off.sort((x, y) => x.offset - y.offset)) {
    // A road's two tubes are one level, however OpenStreetMap has them over each other.
    const level = levels.find((all) => {
      const [{ line }] = all;
      const alike = depthOf(line) === depthOf(one.line) || (nameOf(line) !== undefined && nameOf(line) === nameOf(one.line));
      return line.tunnel === one.line.tunnel && alike && one.offset - all[all.length - 1].offset < oneLevel;
    });
    if (level) level.push(one);
    else levels.push([one]);
  }
  const spansOf = (all: typeof off) =>
    all.map(({ line, offset, dir: lineDir }) => {
      const { lanes, centre } = stripsOf(line, lineDir);
      return { lanes, from: offset - centre, to: offset - centre + totalWidth(lanes) };
    });
  const decksAt = (middle: number, ground?: readonly [from: number, to: number]): Deck[] => {
    const near = (all: typeof off) => !options.paved || main.tunnel || !ground || spansOf(all).some(({ from, to }) => from < ground[1] + ownLevel && to > ground[0] - ownLevel);
    return levels.filter(near).slice(0, mostDecks).map((all) => {
      const spans = spansOf(all);
      ways.push(...all.map(({ line }) => line.id));
      const [{ line }] = all;
      const name = nameOf(line);
      const offset = Math.round(((spans[0].from + spans[spans.length - 1].to) / 2 - middle) * 10) / 10;
      return { id: `d-${line.id}`, form: line.tunnel ?? "bridge", ...(name && { name }), tubes: spans.slice(0, mostTubes).map(({ lanes }) => lanes), level: depthOf(line), about: true as const, ...(offset && { offset }) };
    });
  };
  const result = (lanes: Lane[], middle: number, left = 0, ground?: readonly [from: number, to: number]): StreetCutResult => ({ lanes, decks: decksAt(middle, ground), left, bearing: Math.round(bearingOf(dir) * 10) / 10, ways: [...new Set(ways)] });
  // Nothing on the ground over a tunnel but the ground: its own middle is the section's.
  if (!own) {
    const { lanes, centre } = stripsOf(main, near.dir);
    return result([], totalWidth(lanes) / 2 - centre);
  }

  // Each stretch of the cut goes to the strip that ranks first there: the
  // street's own, then the nearest way's.
  const pieces = withTracks(strips);
  const edges = [...new Set(pieces.flatMap(({ from, to }) => [from, to]))].sort((x, y) => x - y);
  const cells: { from: number; to: number; piece?: Piece }[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const [from, to] = [edges[i], edges[i + 1]];
    if (to - from < 1e-6) continue;
    const middle = (from + to) / 2;
    const owner = pieces.filter((piece) => piece.from <= middle && piece.to >= middle).sort((x, y) => x.rank - y.rank)[0];
    cells.push({ from, to, piece: owner });
  }
  // From the street's middle outward, as far as the street goes: a gap
  // wider than 6 m ends it, one between its own two carriageways (a
  // motorway's, a planted middle's) not before 20.
  const middle = Math.max(0, cells.findIndex((cell) => cell.from <= own.offset && cell.to >= own.offset));
  const divided = (index: number) => {
    const [left, right] = [cells[index - 1]?.piece, cells[index + 1]?.piece];
    return (left?.lane.kind === "shoulder" && right?.lane.kind === "shoulder") || (left?.street !== undefined && left.street === right?.street);
  };
  const ends = (index: number) => cells[index].piece?.apart || (!cells[index].piece && cells[index].to - cells[index].from > (divided(index) ? 20 : 6));
  // Past its sidewalk, a path with ground between is the park's or the
  // yard's; but its sidewalk both tagged and drawn is one.
  const reached = (by: 1 | -1) => {
    let index = middle;
    for (; cells[index + by] && !ends(index + by); index += by) {
      const [here, next, after] = [cells[index].piece, cells[index + by], cells[index + 2 * by]?.piece];
      if (index === middle || next.piece || !here || !isWalk(here.lane) || !after || !isWalk(after.lane)) continue;
      if (here.rank || !after.sidewalk || next.to - next.from > sidewalkReach) break;
    }
    return index;
  };
  let first = reached(-1);
  let last = reached(1);
  // The ground before a driveway beside it is no more the street's than the driveway.
  while (first < middle && !cells[first].piece) first++;
  while (last > middle && !cells[last].piece) last--;

  // One strip cut by another's edge is one again.
  const runs: { piece?: Piece; width: number }[] = [];
  for (const cell of cells.slice(first, last + 1)) {
    const previous = runs[runs.length - 1];
    const width = cell.to - cell.from;
    if (previous && previous.piece === cell.piece) previous.width += width;
    else runs.push({ piece: cell.piece, width });
  }
  // A sidewalk drawn short of the kerb reaches it.
  const reaches = (walk?: Piece, kerb?: Piece) =>
    walk && kerb && (options.paved ? isWalk(walk.lane) && kindInfo[kerb.lane.kind].carriageway : walk.sidewalk && !kerb.rank);
  for (const [i, run] of runs.entries()) {
    if (run.piece || (run.width > sidewalkReach && !options.paved)) continue;
    const [before, after] = [runs[i - 1], runs[i + 1]];
    const walk = reaches(before?.piece, after?.piece) ? before : reaches(after?.piece, before?.piece) ? after : undefined;
    if (!walk) continue;
    walk.width += run.width;
    run.width = 0;
  }
  if (options.paved)
    for (const [i, run] of runs.entries()) {
      const walk = !run.piece && run.width < scrap ? [runs[i - 1], runs[i + 1]].find((beside) => beside?.piece && isWalk(beside.piece.lane)) : undefined;
      if (!walk) continue;
      walk.width += run.width;
      run.width = 0;
    }
  // A sliver goes to the strip before it, and strips alike side by side (a
  // sidewalk drawn on its own beside the street's) join.
  const lanes: Lane[] = [];
  for (const run of runs) {
    if (!run.width) continue;
    const lane: Lane = run.piece ? { ...run.piece.lane, width: run.width } : { kind: "unknown", width: run.width, about: true };
    const previous = lanes[lanes.length - 1];
    if (previous && (run.width < 0.3 || alike(previous, lane))) previous.width += run.width;
    else lanes.push(lane);
  }
  // Widths measured off the map, not a strip's own, are no finer than a decimetre.
  const tagged = new Set(pieces.map(({ lane }) => lane.width));
  for (const lane of lanes) {
    const width = Math.round(lane.width * 100) / 100;
    if (tagged.has(width)) lane.width = width;
    else {
      lane.width = Math.round(lane.width * 10) / 10;
      lane.about = true;
    }
  }
  // Between a road's two carriageways a median, with a rail where they have shoulders.
  for (const [i, lane] of lanes.entries()) {
    const [before, after] = [lanes[i - 1], lanes[i + 1]];
    const railed = before?.kind === "shoulder" && after?.kind === "shoulder";
    const [left, right] = railed ? [lanes[i - 2], lanes[i + 2]] : [before, after];
    if (lane.kind === "unknown" && isMotor(left) && isMotor(right) && left.dir === "backward" && right.dir === "forward") lanes[i] = { kind: "median", width: lane.width, about: true, ...(railed && { barrier: true }) };
  }
  // A sidewalk with traffic on both sides, the tram's or the bus's on one, is a stop's platform.
  for (const [i, lane] of lanes.entries()) {
    const [left, right] = [lanes[i - 1], lanes[i + 1]];
    if (lane.kind === "walk" && isTraffic(left) && isTraffic(right) && (isTransit(left) || isTransit(right))) lanes[i] = { ...lane, kind: "platform" };
  }
  // Two tracks side by side no one has said the ways of: traffic keeps right.
  const tracks = lanes.filter((lane) => lane.kind === "tram");
  if (tracks.length === 2 && tracks.every((lane) => lane.dir === "both")) [tracks[0].dir, tracks[1].dir] = ["backward", "forward"];
  return result(lanes, (cells[first].from + cells[last].to) / 2, cells[first].from, [cells[first].from, cells[last].to]);
}

/** How far from a road a sidewalk of its is looked for, and the most ground between a road and another path along it, in metres. */
const sidewalkAway = 20;
const pathAway = 6;
/**
 * The road a way beside it belongs to at a place, whose section it's part
 * of: a sidewalk's, or an unnamed path's, cycleway's or track's that runs
 * along it. None for a road, and for a path of its own.
 */
export function roadBeside(lines: Iterable<StreetLine>, way: StreetLine, at: W): StreetLine | undefined {
  const sidewalk = way.tags.footway === "sidewalk";
  if (way.road || way.tags.highway === "steps" || (way.tags.name && !sidewalk)) return undefined;
  const spot = nearest(way, at);
  let best: { road: StreetLine; gap: number } | undefined;
  for (const road of lines) {
    if (!road.road || road.minor || road.tunnel || road.layer !== way.layer) continue;
    const foot = nearest(road, spot.foot);
    if (foot.beyond > 0 || foot.distance > 40 || Math.abs(foot.dir[0] * spot.dir[0] + foot.dir[1] * spot.dir[1]) < 0.7) continue;
    const gap = Math.max(-road.centre - foot.offset, foot.offset - totalWidth(road.lanes) + road.centre, 0) - totalWidth(way.lanes) / 2;
    if (sidewalk ? foot.distance > sidewalkAway : gap > pathAway) continue;
    if (!best || gap < best.gap) best = { road, gap };
  }
  return best?.road;
}

/** How far outside a lane a track may be drawn and still run in it, in metres: one tagged as the tram's, or one whose width is a guess. */
const trackSlack = ({ rails, about }: Lane) => (rails ? 1.5 : about ? 1 : 0);
/**
 * The strips with the tram's tracks where they run. OpenStreetMap draws a
 * track as a way of its own, in a street's lane too: the two are one strip,
 * the lane with rails in it, whatever of the track's width is drawn past a
 * lane no one has measured. Drawn tracks say which of a street's lanes have
 * rails, over its tags. Two tracks over each other, at points, are one.
 */
function withTracks(strips: readonly Piece[]): Piece[] {
  const railed = new Set<Piece>();
  const apart = new Set<Piece>();
  for (const track of strips.filter(({ lane }) => lane.kind === "tram").sort((a, b) => a.rank - b.rank)) {
    const at = (track.from + track.to) / 2;
    const off = ({ from, to }: Piece) => Math.max(from - at, at - to, 0);
    const lane = strips
      .filter((piece) => isMotor(piece.lane) && off(piece) <= trackSlack(piece.lane))
      .sort((a, b) => off(a) - off(b) || a.rank - b.rank)[0];
    if (lane) railed.add(lane);
    else if (![...apart].some((one) => off(one) === 0)) apart.add(track);
  }
  const drawn = new Set([...railed].map(({ way }) => way));
  return strips
    .filter((piece) => piece.lane.kind !== "tram" || apart.has(piece))
    .map((piece) => (drawn.has(piece.way) ? { ...piece, lane: { ...piece.lane, rails: railed.has(piece) || undefined } } : piece));
}

const isWalk = ({ kind }: Lane) => kind === "walk" || kind === "plaza";
const isMotor = (lane: Lane | undefined): lane is Lane => lane?.kind === "car" || lane?.kind === "bus";
const isTraffic = (lane: Lane | undefined): lane is Lane => lane?.kind === "tram" || isMotor(lane);
const isTransit = ({ kind, rails }: Lane) => kind === "bus" || kind === "tram" || Boolean(rails);
/** A tunnel's or a bridge's own name, or the road's where it's named for it. */
const nameOf = ({ tunnel, tags }: StreetLine) => tags[tunnel ? "tunnel:name" : "bridge:name"] ?? (/tunnel|lokk|bru\b/i.test(tags.name ?? "") ? tags.name : undefined);

/** How deep a tunnel lies, or how high a bridge is, where OpenStreetMap only says which goes over which. */
function depthOf(line: StreetLine) {
  const layer = Math.abs(Number.parseInt(line.tags.layer ?? "", 10)) || 1;
  if (line.tunnel === "box") return 7 * layer;
  return line.tunnel ? 15 + 9 * (layer - 1) : 6.5 * layer;
}

/** Two strips that read as one side by side: ground, not lanes. */
const joins = new Set<Lane["kind"]>(["walk", "plaza", "unknown", "green", "edge", "median"]);
const alike = (a: Lane, b: Lane) => a.kind === b.kind && joins.has(a.kind) && Boolean(a.trees) === Boolean(b.trees);
