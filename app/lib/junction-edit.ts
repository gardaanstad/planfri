/**
 * What the editor of an intersection does to a layout (junction-input.tsx):
 * starting one, where its arms could go, turning them, giving them a section's strips,
 * a refuge, arrows. Each gives a new layout or arm back. Kept apart from
 * lib/junction.ts, which every page has.
 */
import { type JunctionArm, type JunctionLayout, type Place, armId, incoming, motor, sideOf } from "./junction";
import { type Lane, turned } from "./street";
import { bearingsApart } from "./street-line";

/** Another layout's arms as one's own: the same ids, nothing shared to change by mistake. */
export const copyLayout = (layout: JunctionLayout): JunctionLayout => ({
  ...layout,
  arms: layout.arms.map((arm) => ({ ...arm, lanes: arm.lanes.map((lane) => ({ ...lane })), ...(arm.turns && { turns: [...arm.turns] }) })),
  ...(layout.roads && { roads: layout.roads.map((road) => ({ ...road, line: road.line.map(([east, north]): Place => [east, north]), lanes: road.lanes.map((lane) => ({ ...lane })) })) }),
});

/** An ordinary street's arm. */
export const newArm = (bearing: number, lanes?: Lane[], name?: string): JunctionArm => ({
  id: armId(),
  ...(name && { name }),
  bearing,
  lanes: lanes ?? [
    { kind: "walk", width: 2.5 },
    { kind: "car", width: 3, dir: "backward" },
    { kind: "car", width: 3, dir: "forward" },
    { kind: "walk", width: 2.5 },
  ],
  crossing: true,
});

/** Where an arm's traffic out begins, among its strips: a refuge stands before it. */
const divide = (lanes: readonly Lane[]) => lanes.findIndex((lane) => motor(lane) && lane.dir === "forward");
/** Whether an arm's two ways are kept apart by a median: a refuge for who crosses. */
export function hasRefuge(lanes: readonly Lane[]) {
  const at = divide(lanes);
  return at > 0 && lanes[at - 1].kind === "median";
}
/** Whether it could have one: traffic both ways. */
export const takesRefuge = (lanes: readonly Lane[]) => hasRefuge(lanes) || (divide(lanes) > 0 && incoming(lanes).length > 0);
export function withRefuge(lanes: readonly Lane[], on: boolean): Lane[] {
  if (on === hasRefuge(lanes)) return [...lanes];
  const at = divide(lanes);
  if (on) return [...lanes.slice(0, at), { kind: "median", width: 2 }, ...lanes.slice(at)];
  return lanes.filter((_, i) => i !== at - 1);
}

const compass = (bearing: number) => ((bearing % 360) + 360) % 360;
/** The least two arms are apart, and how near a street's own way or straight across from another one is as it's turned is set there, in degrees. */
const apartLeast = 15;
const streetWithin = 6;
const straightWithin = 4;

/**
 * Where an arm turned to a bearing ends up: on a way a street already runs
 * there (`ways`: the project's line, the arm today) when it's near one, or
 * straight across from another arm, and clear of those beside it.
 */
export function turnedTo(arms: readonly JunctionArm[], id: string, bearing: number, ways: readonly number[] = []) {
  const others = arms.filter((arm) => arm.id !== id);
  const nearest = (bearings: readonly number[], within: number) =>
    bearings.filter((one) => bearingsApart(one, bearing) <= within).sort((a, b) => bearingsApart(a, bearing) - bearingsApart(b, bearing))[0] as number | undefined;
  const settled = nearest(ways, streetWithin) ?? nearest(others.map((arm) => compass(arm.bearing + 180)), straightWithin);
  const to = compass(settled ?? Math.round(bearing));
  const crowded = others.find((arm) => bearingsApart(arm.bearing, to) < apartLeast);
  if (!crowded) return to;
  const side = ((to - crowded.bearing + 540) % 360) - 180 < 0 ? -1 : 1;
  const beside = compass(crowded.bearing + side * apartLeast);
  // No room there either: it stays where it was.
  return others.some((arm) => arm !== crowded && bearingsApart(arm.bearing, beside) < apartLeast) ? (arms.find((arm) => arm.id === id)?.bearing ?? to) : beside;
}

/** The same turned a step on, which settles on a way only as it comes to it, so it can leave one too. */
export function steppedTo(arms: readonly JunctionArm[], id: string, by: number, ways: readonly number[] = []) {
  const to = (arms.find((arm) => arm.id === id)?.bearing ?? 0) + by;
  return turnedTo(arms, id, to, ways.filter((way) => bearingsApart(way, to) < Math.abs(by) / 2));
}

/** A way out one more arm could take, and the street it would be, where that goes on. */
export type Opening = { bearing: number; lanes?: Lane[]; name?: string };
/** How wide a gap between arms is before a street could well come out in it, in degrees. */
const wide = 100;
/**
 * Where one more arm could go: on from each street that ends at the
 * junction, else in the middle of each wide gap; where there's neither, in
 * the widest there is.
 */
export function openings({ arms }: Pick<JunctionLayout, "arms">): Opening[] {
  const sorted = [...arms].sort((a, b) => a.bearing - b.bearing);
  const gaps = sorted.map(({ bearing }, i) => ({ from: bearing, width: (sorted[(i + 1) % sorted.length].bearing - bearing + 360) % 360 || 360 }));
  const widest = Math.max(0, ...gaps.map(({ width }) => width));
  return gaps
    .filter(({ width }) => width >= wide)
    .concat(widest < wide && widest >= 2 * apartLeast ? gaps.filter(({ width }) => width === widest).slice(0, 1) : [])
    .flatMap(({ from, width }) => {
      const on = sorted.filter((arm) => {
        const past = compass(arm.bearing + 180 - from);
        return past >= 30 && past <= width - 30;
      });
      return on.length ? on.map(({ bearing, lanes, name }) => ({ bearing: compass(bearing + 180), lanes: turned(lanes), name })) : [{ bearing: Math.round(compass(from + width / 2)) }];
    });
}

/** Whether an arm is the street a section is cut across: along the way it's looked, or back. */
export const alongSection = (arm: Pick<JunctionArm, "bearing">, bearing: number | undefined) => {
  if (bearing === undefined) return false;
  const apart = bearingsApart(arm.bearing, bearing);
  return Math.min(apart, 180 - apart) <= 35;
};
/** A section's strips as an arm's own, seen looking out along it. */
export const sectionStrips = (arm: Pick<JunctionArm, "bearing">, lanes: readonly Lane[], bearing: number): Lane[] =>
  bearingsApart(arm.bearing, bearing) > 90 ? turned(lanes) : lanes.map((lane) => ({ ...lane }));
/** A layout with a section's strips on the arms of its street. */
export const withSection = (layout: JunctionLayout, lanes: readonly Lane[], bearing: number): JunctionLayout => ({
  ...layout,
  arms: layout.arms.map((arm) => (alongSection(arm, bearing) ? { ...arm, lanes: sectionStrips(arm, lanes, bearing), turns: undefined } : arm)),
});

/** The same arms round an island, a refuge where who crosses gets one. */
export const asRoundabout = (layout: JunctionLayout): JunctionLayout => ({
  ...layout,
  form: "roundabout",
  control: "yield",
  island: layout.island ?? 8,
  arms: layout.arms.map((arm) => ({ ...arm, lanes: takesRefuge(arm.lanes) ? withRefuge(arm.lanes, true) : arm.lanes, yields: undefined, turns: undefined })),
});

/** An ordinary junction, its first street along a bearing: a crossroads, or one where a street ends. */
export const plainLayout = (bearing: number, turns: readonly number[] = [0, 90, 180, 270]): JunctionLayout => ({
  form: "cross",
  control: "right",
  radius: 6,
  arms: turns.map((turn) => newArm(Math.round(compass(bearing + turn)))),
});

/** How near each other two junctions are the same one, in metres: an interchange's middle is wherever its roads are taken to cross. */
export const sameWithin = (interchange: boolean) => (interchange ? 200 : 25);

/** A street out of a place: the way it runs, and its name. */
export type WayOut = { bearing: number; name?: string };
/** How far off square a street meets another and is still the one across it, in degrees. */
const acrossWithin = 50;
/**
 * Ordinary junctions to start from where nothing's drawn, their first street
 * along a bearing: a crossroads, one where a street ends on either side, the
 * side a street does meet it first, and a roundabout. Arms lie on the
 * streets there already (`ways`), named after them.
 */
export function plainStarts(bearing: number, ways: readonly WayOut[] = []): { name: string; layout: JunctionLayout }[] {
  const out = (to: number, within: number) => ways.filter((way) => bearingsApart(way.bearing, to) <= within).sort((a, b) => bearingsApart(a.bearing, to) - bearingsApart(b.bearing, to))[0] as WayOut | undefined;
  const ahead = out(bearing, 40) ?? { bearing };
  const back = out(ahead.bearing + 180, 40) ?? { ...ahead, bearing: ahead.bearing + 180 };
  const sides = [90, 270].map((turn) => {
    const met = out(ahead.bearing + turn, acrossWithin);
    return { met, way: met ?? { bearing: ahead.bearing + turn } };
  });
  // A street that ends there goes on across by the same name.
  const across = sides.map(({ met, way }, i) => (met ? way : { ...way, name: sides[1 - i].met?.name }));
  const layout = (streets: readonly WayOut[]): JunctionLayout => ({ ...plainLayout(0, []), arms: streets.map(({ bearing, name }) => newArm(Math.round(compass(bearing)), undefined, name)) });
  const tees = sides.map(({ met, way }) => ({ name: `T-kryss mot ${sideOf(way.bearing).toLowerCase()}`, met, layout: layout([ahead, back, way]) }));
  return [
    { name: "Kryss", layout: layout([ahead, across[0], back, across[1]]) },
    ...tees.sort((a, b) => Number(Boolean(b.met)) - Number(Boolean(a.met))).map(({ name, layout }) => ({ name, layout })),
    { name: "Rundkjøring", layout: asRoundabout(layout([ahead, across[0], back, across[1]])) },
  ];
}

/** The ways an arrow points, from the left. */
export const arrowWays = ["left", "through", "right"] as const;
export type ArrowWay = (typeof arrowWays)[number];
/** Whether a lane's arrow points a way, as OpenStreetMap writes it: "slight_left" is left too. */
export const pointsTo = (turn: string | undefined, way: ArrowWay) => (turn ?? "").split(";").some((one) => one.endsWith(way));
/** An arm's arrows with one way of one lane's put on or taken off. */
export function withArrow(arm: Pick<JunctionArm, "lanes" | "turns">, lane: number, way: ArrowWay): string[] | undefined {
  const turns = incoming(arm.lanes).map((_, i) => {
    const turn = arm.turns?.[i];
    if (i !== lane) return turn ?? "";
    return arrowWays.filter((one) => pointsTo(turn, one) !== (one === way)).join(";");
  });
  return turns.some(Boolean) ? turns : undefined;
}
