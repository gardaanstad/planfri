/**
 * The lines a recipe's places are said by (recipe.ts): a project's own line, a
 * road drawn on it, one of today's streets. Each is a line on the ground in
 * metres (ground.ts) that knows its strips where it's asked, so a place may be
 * by its kerb or in its third lane. Pure.
 */
import { foldName } from "../agent-drawing";
import type { Point } from "../data";
import { type CrossSection, type Lane, laneOffsets } from "../street";
import type { StreetLine } from "../street-geometry";
import { isFast, partsOf } from "../street-joint";
import { type GroundLine, type W, lengthOf, nearest, placeAt, smoothed } from "../street-line";
import { planStretches } from "../street-plan";
import { type Ground, between, runOf } from "./ground";
import { lineWithin } from "./lines";
import { type DrawnRoad, isPaved } from "./model";

/** A strip where it lies, in metres right of the line. */
export type StripAt = { lane: Lane; from: number; to: number };
export type Track = {
  name: string;
  run: GroundLine;
  /** Its strips where it is, seen the way it runs; none where they aren't known. */
  strips: (along: number) => StripAt[] | undefined;
  /** What it is besides the project's own line. */
  road?: string;
  street?: StreetLine[];
  level: number;
};

const placedStrips = (lanes: readonly Lane[], centre: number): StripAt[] => laneOffsets(lanes, centre);
export const roadTrack = (name: string, points: readonly W[], lanes: readonly Lane[], level: number, road: string): Track => {
  const strips = lanes.length ? placedStrips(lanes, lineWithin(lanes)) : undefined;
  return { name, run: runOf(points), strips: () => strips, road, level };
};

/** The project's line, its bends rounded as its sections are laid along it, with the planned strips of each. */
export function lineTrack(ground: Ground, line: readonly Point[], sections: readonly CrossSection[]): Track | undefined {
  const points = line.map(ground.to);
  if (points.length < 2) return undefined;
  const stretches = planStretches(line, sections).map(({ layout, line: laid }) => ({ run: runOf(laid.map(ground.to)), row: partsOf(layout).ground, fast: isFast(layout) }));
  const fast = stretches.some((one) => one.fast);
  const plain = runOf(points);
  const run = runOf(smoothed(plain, fast ? 6 : 3, undefined, [], undefined, fast ? 160 : 30, 0.035).points);
  return {
    name: "line",
    run,
    level: 0,
    strips(along) {
      const { at } = placeAt(run, along);
      const [here] = stretches.map(({ run, row }) => ({ row, ...nearest(run, at) })).sort((a, b) => a.distance + a.beyond - b.distance - b.beyond);
      return here && here.distance < 3 && here.beyond < 1 && here.row.strips.length ? here.row.strips.map((lane, i) => ({ lane, from: here.row.edges[i], to: here.row.edges[i + 1] })) : undefined;
    },
  };
}

/** One of the project's drawn roads. */
export function drawnTrack(ground: Ground, name: string, road: DrawnRoad): Track {
  return roadTrack(name, road.line.map(ground.to), road.lanes, road.level, road.id);
}

const nameOf = ({ tags }: StreetLine) => tags.name ?? tags["tunnel:name"] ?? tags["bridge:name"];
/** Whether a street goes by a name: its own, its number ("E 18", "Rv. 162"), or its way's ("w12345"). */
function goesBy(line: StreetLine, asked: string) {
  if (/^w\d+$/.test(asked)) return line.id === Number(asked.slice(1));
  const name = nameOf(line);
  if (name && foldName(name) === foldName(asked)) return true;
  const number = /^(?:(E)|Rv|Fv|Ring|R)?\.?\s?(\d{1,4})$/i.exec(asked.trim());
  return Boolean(number && (line.tags.ref ?? "").split(";").some((ref) => ref.replace(/\s/g, "") === `${number[1]?.toUpperCase() ?? ""}${number[2]}`));
}

/**
 * Today's streets of a name, their ways joined end to end as straight on as
 * they go, longest first. Each runs eastward, or northward where that's
 * nearer its way, so its right is its south side or its east.
 */
export function streetTracks(ground: Ground, streets: readonly StreetLine[], asked: string): Track[] {
  const own = streets.filter((line) => goesBy(line, asked) && line.latlng.length > 1);
  const roads = own.filter(({ road, tunnel }) => road && !tunnel);
  return chained(ground, roads.length ? roads : own, asked);
}
export function chained(ground: Ground, ways: readonly StreetLine[], name: string): Track[] {
  const left = ways.map((street) => ({ street: [street], points: street.latlng.map(ground.to) }));
  const same = (a: W, b: W) => between(a, b) < 0.2;
  const way = (points: W[], end: boolean): W => (end ? sub(points[points.length - 1], points[points.length - 2]) : sub(points[0], points[1]));
  const sub = (a: W, b: W): W => {
    const by = between(a, b) || 1;
    return [(a[0] - b[0]) / by, (a[1] - b[1]) / by];
  };
  for (;;) {
    let best: { a: number; b: number; from: boolean; to: boolean; straight: number } | undefined;
    for (let a = 0; a < left.length; a++)
      for (let b = a + 1; b < left.length; b++)
        for (const from of [true, false])
          for (const to of [true, false]) {
            const [p, q] = [left[a].points, left[b].points];
            if (!same(p[from ? p.length - 1 : 0], q[to ? q.length - 1 : 0])) continue;
            const [u, v] = [way(p, from), way(q, to)];
            const straight = -(u[0] * v[0] + u[1] * v[1]);
            if (straight > -0.2 && (!best || straight > best.straight)) best = { a, b, from, to, straight };
          }
    if (!best) break;
    const [p, q] = [left[best.a], left[best.b]];
    const first = best.from ? p.points : [...p.points].reverse();
    const then = best.to ? [...q.points].reverse() : q.points;
    left[best.a] = { street: [...p.street, ...q.street], points: [...first, ...then.slice(1)] };
    left.splice(best.b, 1);
  }
  return left
    .map(({ street, points }): Track => {
      const [a, b] = [points[0], points[points.length - 1]];
      const [east, north] = [b[0] - a[0], a[1] - b[1]];
      const back = Math.abs(east) >= Math.abs(north) ? east < 0 : north < 0;
      const run = runOf(back ? [...points].reverse() : points);
      const parts = street.map((line) => ({ line, run: runOf(line.latlng.map(ground.to)) }));
      return {
        name,
        run,
        street,
        level: street[0].layer,
        strips(along) {
          const { at, dir } = placeAt(run, along);
          const [{ line, foot }] = parts.map(({ line, run }) => ({ line, foot: nearest(run, at) })).sort((a, b) => a.foot.distance - b.foot.distance);
          const strips = placedStrips(line.lanes, line.centre);
          return foot.dir[0] * dir[0] + foot.dir[1] * dir[1] >= 0 ? strips : flipped(strips);
        },
      };
    })
    .sort((a, b) => lengthOf(b.run) - lengthOf(a.run));
}
const back = { forward: "backward", backward: "forward", both: "both" } as const;
/** Strips seen the other way along. */
export const flipped = (strips: readonly StripAt[]): StripAt[] => [...strips].reverse().map(({ lane, from, to }) => ({ lane: lane.dir ? { ...lane, dir: back[lane.dir] } : lane, from: -to, to: -from }));

/** How far out a side goes: to the outermost of what's driven on, or to the last strip's edge. */
export function edgeOf(strips: readonly StripAt[], what: "kerb" | "edge"): [left: number, right: number] {
  const paved = what === "kerb" ? strips.filter(({ lane }) => isPaved(lane)) : strips;
  const all = paved.length ? paved : strips;
  return [all[0].from, all[all.length - 1].to];
}
