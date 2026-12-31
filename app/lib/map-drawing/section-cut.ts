/**
 * A cross-section cut from a project's map drawing, across one of its roads:
 * every road drawn there with its strips, what's on bridges over it and in
 * tunnels under it as its levels, and the squares, lawns and platforms
 * drawn between and beside them as strips of their own. The other way from
 * a road that follows a section (`DrawnRoad.section`), and as today's is
 * read off OpenStreetMap (street-cut.ts). Pure.
 */
import type { Point } from "../data";
import { type CrossSection, type Lane, type LaneKind, cleanLane, deckId, turned } from "../street";
import { crossingShare } from "../street-corners";
import { cutAcross } from "../street-cut";
import { type StreetLine, holds } from "../street-geometry";
import { type W, bearingOf, groundLine, nearest, opposed, rightOf, worldOf } from "../street-line";
import { laid, layings, replacedOn } from "../street-replaced";
import { drawnLine } from "./lines";
import { type DrawnRoad, type MapDrawing, type Surface, liesOver } from "./model";

/** How far to each side of the road the cut looks for other roads, and past the outermost for squares and lawns, in metres. */
const [reach, beside] = [45, 30];
/** How far off the project's line a road may run and still be cut as part of its street, in metres. */
const alongside = 45;
/** The narrowest ground between two of them with grass on it, in metres. */
const verge = 1.5;
/** What's left of a lane where another road lies over it, too narrow to drive in, in metres. */
const sliver = 2.2;
/** How near the cut a tree stands to be in it, along the road, in metres. */
const treeNear = 9;

const lanesOf: Partial<Record<Surface, Lane["kind"]>> = { paving: "plaza", gravel: "plaza", sand: "plaza", walk: "walk", grass: "green", planting: "green", island: "median", platform: "platform", cycle: "cycleway" };
/** Side by side, two of these are one strip. */
const joining = new Set<LaneKind>(["walk", "plaza", "green", "median", "unknown", "platform"]);

/** Where along the project's line a road is cut, and the way the line heads there: none for one that doesn't run along it, as a section is of the project's street. */
export function placeForCut(line: readonly Point[], road: Pick<DrawnRoad, "line">, at: Point): { along: number; bearing: number } | undefined {
  if (line.length < 2 || road.line.length < 2) return undefined;
  const [route, own] = [groundLine(line), groundLine(road.line)];
  const spot = nearest(own, worldOf(at));
  const foot = nearest(route, spot.foot);
  if (foot.beyond || foot.distance > alongside || Math.abs(foot.dir[0] * spot.dir[0] + foot.dir[1] * spot.dir[1]) < 0.8) return undefined;
  return { along: foot.along, bearing: bearingOf(foot.dir) };
}

/** The road to cut across where a section is: the nearest that runs along the street there, a path or a ramp only where there's no other as near. */
export function roadForCut({ roads }: Pick<MapDrawing, "roads">, at: Point, bearing: number): DrawnRoad | undefined {
  const place = worldOf(at);
  let best: { road: DrawnRoad; far: number } | undefined;
  for (const road of roads) {
    if (road.line.length < 2) continue;
    const { beyond, distance, dir } = nearest(groundLine(road.line), place);
    const apart = (((bearingOf(dir) - bearing) % 180) + 180) % 180;
    if (beyond || distance > alongside || Math.min(apart, 180 - apart) > 37) continue;
    const far = distance + (road.kind === "path" ? 30 : road.ramp ? 15 : 0);
    if (!best || far < best.far) best = { road, far };
  }
  return best?.road;
}

type Piece = { from: number; to: number; lane: Lane | undefined; rank: number };

/**
 * The planned side of a section across a drawn road where it's nearest `at`,
 * looked along `bearing`; `today`'s streets that stay are in it too.
 * `alone`: it's that road's own strips and no more, which can follow it.
 */
export function cutDrawing(drawing: MapDrawing, id: string, at: Point, { title, bearing, today = [] }: { title?: string; bearing: number; today?: Iterable<StreetLine> }): (Pick<CrossSection, "after" | "afterDecks"> & { alone: boolean }) | undefined {
  const lines = drawing.roads.flatMap((road, i) => {
    const line = drawnLine(road, -1 - i);
    return line ? [{ road, line: { ...line, tags: { ...line.tags, layer: String(road.level) } } }] : [];
  });
  const main = lines.find(({ road }) => road.id === id);
  if (!main) return undefined;
  const plans = laid(layings({ title, drawing, line: [], sections: [] }));
  const near = nearest(main.line, worldOf(at));
  const stays = (line: StreetLine) => {
    const { along } = nearest(line, near.foot);
    return !replacedOn(line, plans).some(([from, to]) => along >= from - 1 && along <= to + 1);
  };
  const cut = cutAcross([...lines.map(({ line }) => line), ...[...today].filter(stays)], main.line, near.foot, { bearing, reach });

  // On the cut, in metres right of the road's line.
  const back = opposed(bearingOf(near.dir), bearing);
  const dir: W = back ? [-near.dir[0], -near.dir[1]] : near.dir;
  const right = rightOf(dir);
  const by = main.line.perMetre;
  const spot = (metres: number): W => [near.foot[0] + right[0] * metres * by, near.foot[1] + right[1] * metres * by];
  let end = cut.left;
  // Between roads for traffic alone lies the grass the map draws along them, or what parts them.
  const between = (lane: Lane): Lane => (main.line.green ? { kind: lane.width < verge ? "buffer" : "green", width: lane.width, about: true } : lane);
  const strips = cut.lanes.map((lane): Piece => ({ from: end, to: (end += lane.width), ...(lane.kind === "unknown" ? { lane: between(lane), rank: 3 } : { lane, rank: 1 }) }));
  const [first, last] = strips.length ? [strips[0].from, end] : [0, 0];
  const [least, most] = [first - beside, last + beside];
  const plane = main.road.tunnel ? 0 : Math.max(0, main.road.level);
  const areas = (drawing.areas ?? []).flatMap((area): Piece[] => {
    if ((area.level ?? 0) !== plane) return [];
    const ring = area.ring.map(worldOf);
    const [a, b] = [spot(least), spot(most)];
    const crossed = ring.flatMap((corner, i) => {
      const share = crossingShare(a, b, corner, ring[(i + 1) % ring.length]);
      return share === undefined ? [] : [least + share * (most - least)];
    });
    const ends = [least, ...crossed.sort((x, y) => x - y), most];
    const kind = lanesOf[area.surface];
    // A building or a pond ends the street, as nothing drawn does.
    const lane = kind && ({ kind, width: 0, ...(kind === "cycleway" && { dir: "both" as const }) } satisfies Lane);
    return ends.slice(1).flatMap((to, i) => (to - ends[i] > 0.05 && holds(ring, spot((ends[i] + to) / 2)) ? [{ from: ends[i], to, lane, rank: liesOver(area) ? 0 : 2 }] : []));
  });

  const pieces = [...strips, ...areas];
  const edges = [...new Set(pieces.flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b);
  const cells = edges.slice(1).flatMap((to, i) => {
    const from = edges[i];
    if (to - from < 0.01) return [];
    const middle = (from + to) / 2;
    return [{ from, to, piece: pieces.filter((piece) => piece.from <= middle && piece.to >= middle).sort((a, b) => a.rank - b.rank)[0] as Piece | undefined }];
  });
  const middle = cells.findIndex(({ from, to }) => from <= 0 && to >= 0);
  const runs: { lane: Lane; from: number; to: number; whole: boolean }[] = [];
  if (middle >= 0 && cells[middle].piece?.lane) {
    const out = (step: 1 | -1) => {
      let at = middle;
      while (cells[at + step]?.piece?.lane) at += step;
      return at;
    };
    for (const { from, to, piece } of cells.slice(out(-1), out(1) + 1)) {
      const lane = piece!.lane!;
      const before = runs.at(-1);
      const whole = piece!.rank % 2 === 1 && Math.abs(to - from - lane.width) < 0.02;
      if (before && (before.lane === lane || (before.lane.kind === lane.kind && joining.has(lane.kind)) || to - from < (lane.kind === "car" || lane.kind === "bus" ? sliver : 0.3))) {
        before.to = to;
        before.whole = false;
      } else runs.push({ lane, from, to, whole });
    }
  }
  // Trees in the lawns the cut goes through, or a row of them.
  const trees = [
    ...(drawing.things ?? []).flatMap(({ kind, at }) => (kind === "tree" ? [worldOf(at)] : [])).flatMap((at) => {
      const [x, y] = [(at[0] - near.foot[0]) / by, (at[1] - near.foot[1]) / by];
      return Math.abs(x * dir[0] + y * dir[1]) < treeNear ? [x * right[0] + y * right[1]] : [];
    }),
    ...(drawing.lines ?? []).flatMap(({ kind, line }) => {
      if (kind !== "trees") return [];
      const share = line.slice(1).map((to, i) => crossingShare(spot(least), spot(most), worldOf(line[i]), worldOf(to))).find((one) => one !== undefined);
      return share === undefined ? [] : [least + share * (most - least)];
    }),
  ];
  const lanes = runs.map(({ lane, from, to, whole }) =>
    cleanLane({
      ...lane,
      width: whole ? lane.width : Math.round((to - from) * 10) / 10,
      ...(lane.kind === "green" && (lane.trees || trees.some((at) => at > from && at < to)) && { trees: true }),
    }),
  );
  const decks = cut.decks.map((deck) => ({ ...deck, id: deckId() }));
  if (!lanes.length && !decks.length) return undefined;
  const told = (all: readonly Lane[]) => JSON.stringify(all.map(({ kind, width, dir }) => [kind, width, dir]));
  const alone = !decks.length && told(back ? turned(main.line.lanes) : main.line.lanes) === told(lanes);
  return { ...(lanes.length && { after: lanes }), ...(decks.length && { afterDecks: decks }), alone };
}
/** The section, placed on the project's line: only shown on its page where it's more than one road's (`CrossSection.drawn`). */
export const sectionOf = ({ alone, ...sides }: NonNullable<ReturnType<typeof cutDrawing>>, own: Pick<CrossSection, "id" | "at" | "bearing" | "name">): CrossSection => ({ ...own, ...sides, ...(!alone && { drawn: true }) });
