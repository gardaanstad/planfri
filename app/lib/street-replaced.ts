/**
 * What of today's streets a plan takes the place of, for the map to leave
 * out while the plan shows: what lies where it's laid, the sidewalks and
 * cycleways along it where it has its own, and the road the project is
 * about (by its number or name) wherever it runs beside the plan, as a
 * temporary road round the works does. Streets that only cross it stay, and
 * those it takes go on past its ends. Pure, as street-geometry.ts is.
 */
import type { Point } from "./data";
import { roadEdges } from "./interchange-geometry";
import type { Junction } from "./junction";
import { type CrossSection, layoutOf } from "./street";
import { type StreetLine, groundReach, isCrossing, planStretches } from "./street-geometry";
import { type GroundLine, type Stretch, type W, distinct, groundLine, lengthOf, metresPerWorld, nearest, placeAt, pointOf, worldOf } from "./street-line";

/** A planned layout as it's laid: its line, how far to each side of it its ground reaches (none where it's all in a tunnel), whether it has paths of its own, and what of today's it's instead of: the road the project is about, or an interchange's roads. */
export type Laying = { line: readonly Point[]; reach?: readonly [left: number, right: number]; paths: boolean; road?: RoadName; interchange?: boolean };
export type RoadName = { number?: string; title: string };

/** How far off the plan the project's own road is taken, by its number and by its name, in metres. */
const numbered = 260;
const named = 60;
/** How far off a planned interchange's roads today's are. */
const interchanged = 45;
/** How far past the plan's edge a sidewalk along it is today's. */
const beside = 6;
const step = 4;

const numberOf = (text: string) => {
  const match = /\b(E|Rv|Fv|Fylkesveg|Fylkesvei|Riksveg|Riksvei)\.?\s?(\d{1,4})\b/i.exec(text);
  return match ? (/^e$/i.test(match[1]) ? `E${match[2]}` : match[2]) : undefined;
};
const folded = (text: string) => text.toLocaleLowerCase("nb").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The road a project is about, by its title: "E18 Lysaker–Ramstadsletta", "Skippergata". */
export const roadOf = (title: string): RoadName => ({ number: numberOf(title), title: ` ${folded(title)} ` });
/** Whether a way is of that road: by its number, or by its street's name in the title. */
export function isRoad({ tags }: Pick<StreetLine, "tags">, { number, title }: RoadName): "number" | "name" | undefined {
  if (number && hasNumber(tags.ref, number)) return "number";
  return tags.name && title.includes(` ${folded(tags.name)} `) ? "name" : undefined;
}

/** What a project's plan lays: each section's layout along its stretch, and an interchange's roads. */
export function layings({
  title = "",
  line,
  sections,
  junctions,
}: {
  title?: string;
  line: readonly Point[];
  sections: readonly Pick<CrossSection, "at" | "from" | "bearing" | "after" | "afterDecks">[];
  junctions: readonly Pick<Junction, "at" | "after">[];
}): Laying[] {
  const road = roadOf(title);
  return [
    ...planStretches(line, sections).map(({ section, line }): Laying => {
      const layout = layoutOf(section, "after")!;
      return { line, reach: groundReach(layout), paths: layout.lanes.some(({ kind }) => kind === "walk" || kind === "cycleway" || kind === "plaza"), road };
    }),
    ...junctions.flatMap(({ at, after }) =>
      (after?.form === "interchange" ? (after.roads ?? []) : []).flatMap((one): Laying[] => {
        if (one.line.length < 2 || !one.lanes.length) return [];
        const [[x, y], perMetre] = [worldOf(at), 1 / metresPerWorld(at[0])];
        return [
          {
            line: one.line.map(([east, north]) => pointOf([x + east * perMetre, y - north * perMetre])),
            ...(one.level === 0 && !one.tunnel && { reach: roadEdges(one) }),
            paths: false,
            interchange: true,
          },
        ];
      }),
    ),
  ];
}
/** The number of a road a plan takes the place of, the plan's line in world pixels, and how far off it the road is gone, in them: from where it's no longer the planned one's to where it's another. */
export type GoneRoad = { number: string; line: readonly W[]; from: number; to: number };
export const goneRoads = (plans: readonly Laying[]): GoneRoad[] =>
  laid(plans).flatMap(({ road, ground }) => (road?.number ? [{ number: road.number, line: ground.points, from: onPlan * ground.perMetre, to: numbered * ground.perMetre }] : []));
/** Whether a road with these numbers is gone at a place. */
export function isGone(ref: string, [x, y]: W, roads: readonly GoneRoad[]) {
  let gone = false;
  for (const { number, line, from, to } of roads) {
    if (!hasNumber(ref, number)) continue;
    const off = line.reduce((least, [ax, ay], i) => {
      const [bx, by] = line[Math.max(0, i - 1)];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      return Math.min(least, Math.hypot(ax + dx * t - x, ay + dy * t - y));
    }, Infinity);
    if (off < from) return false;
    gone ||= off < to;
  }
  return gone;
}
/** How far off the plan's line a plate of its road still stands for it, in metres. */
const onPlan = 20;
const hasNumber = (ref: string | undefined, number: string) => (ref ?? "").split(";").some((one) => one.replace(/\s/g, "") === number);

const big = /^(motorway|trunk)(_link)?$|_link$/;

type Laid = Laying & { ground: GroundLine; box: [number, number, number, number] };
/** Layouts ready to be asked about many ways. */
export const laid = (plans: readonly Laying[]): Laid[] =>
  plans.flatMap((plan) => {
    const points = distinct(plan.line);
    if (points.length < 2) return [];
    const ground = groundLine(points);
    const pad = numbered * ground.perMetre;
    const [xs, ys] = [ground.points.map(([x]) => x), ground.points.map(([, y]) => y)];
    return [{ ...plan, ground, box: [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad] as Laid["box"] }];
  });

/** The stretches of a way that plans take the place of. */
export function replacedOn(line: StreetLine, plans: readonly Laid[]): Stretch[] {
  if (isCrossing(line) || line.tags.railway) return [];
  const near = plans.filter(({ box }) => line.points.some(([x, y]) => x > box[0] && x < box[2] && y > box[1] && y < box[3]));
  if (!near.length) return [];
  const about = near.map(({ road }) => road && line.road && isRoad(line, road));
  const taken = (at: number) => {
    const spot = placeAt(line, at);
    return near.some(({ ground, reach, paths, interchange }, i) => {
      const foot = nearest(ground, spot.at);
      if (foot.beyond > 0) return false;
      if (about[i] && foot.distance < (about[i] === "number" ? numbered : named)) return true;
      if (interchange && foot.distance < interchanged && big.test(line.tags.highway ?? "")) return true;
      if (!reach || line.layer !== 0) return false;
      // Along it, not across it.
      if (Math.abs(foot.dir[0] * spot.dir[0] + foot.dir[1] * spot.dir[1]) < 0.88) return false;
      const past = line.road ? 1 : paths ? beside : 0;
      return foot.offset > reach[0] - past && foot.offset < reach[1] + past;
    });
  };
  const length = lengthOf(line);
  const count = Math.max(1, Math.ceil(length / step));
  const out: Stretch[] = [];
  /** Where it changes between two places along it, to a third of a metre. */
  const turn = (from: number, to: number, first: boolean) => {
    while (to - from > 0.3) {
      const middle = (from + to) / 2;
      if (taken(middle) === first) from = middle;
      else to = middle;
    }
    return (from + to) / 2;
  };
  let before = taken(0);
  let start = 0;
  for (let k = 1; k <= count; k++) {
    const [last, at] = [(length * (k - 1)) / count, (length * k) / count];
    const now = taken(at);
    if (now !== before) {
      const where = turn(last, at, before);
      if (now) start = where;
      else out.push([start, where]);
      before = now;
    }
  }
  if (before) out.push([start, length]);
  // A scrap left between two, or between one and where the way ends by it, goes too.
  const joined: Stretch[] = [];
  for (const [from, to] of out) {
    const last = joined.at(-1);
    if (last && from - last[1] < scrap) last[1] = to;
    else joined.push([from, to]);
  }
  // Today's goes in a little under the plan's end, with no seam between them.
  return joined.filter(([from, to]) => to - from > 1).map(([from, to]) => [from && from + under, to < length ? to - under : to]);
}
const under = 0.4;
const scrap = 10;
