/**
 * An intersection (kryss) of a street project: how it lies today and how
 * it's planned, as its sections are (`lib/street.ts`). A layout is its arms
 * round its middle, each a street's strips as they leave it, and what's the
 * junction's own: its form, who gives way, how its corners turn. Drawn from
 * above by `lib/junction-geometry.ts`, on the page and on the map, and read
 * off OpenStreetMap by `lib/junction-read.ts`.
 */
import type { Point } from "./data";
import { type Lane, cleanLane, kindInfo, laneSummary, metres, shortId } from "./street";

export const junctionForms = ["cross", "roundabout", "interchange"] as const;
export type JunctionForm = (typeof junctionForms)[number];
export const junctionControls = ["right", "yield", "signals"] as const;
export type JunctionControl = (typeof junctionControls)[number];

export type JunctionArm = {
  /** Its own, kept through edits and from today's layout to the planned: `a-` and eight hex digits. */
  id: string;
  /** The street it is: "Sofienberggata". */
  name?: string;
  /** The way it leaves the middle, in degrees clockwise from north. */
  bearing: number;
  /** Its strips, left to right looking out along it: `forward` drives away, `backward` comes in, on the left. */
  lanes: Lane[];
  /** A pedestrian crossing over it. */
  crossing?: true;
  /** It gives way, where that's what decides (`yield`). */
  yields?: true;
  /** The arrows painted in each lane coming in, from the left as it's driven: "left", "left;through", or "" for none. */
  turns?: string[];
};

/**
 * A road of an interchange: a carriageway, a ramp or a street through it,
 * drawn as it runs. Where two share a point they meet; where they only cross
 * one goes over the other.
 */
export type JunctionRoad = {
  /** Its own, kept through edits: `r-` and eight hex digits. */
  id: string;
  name?: string;
  /** Its points, in metres east and north of the interchange's middle, the way its strips are seen. */
  line: Place[];
  lanes: Lane[];
  /** Over the ground (1 a bridge, 2 one over that) or under it (−1). */
  level: number;
  /** In a tunnel or under a lid there. */
  tunnel?: true;
  /** From one road to another. */
  ramp?: true;
};
export type Place = [east: number, north: number];

export type JunctionLayout = {
  form: JunctionForm;
  /** Who goes first; at a roundabout, those in it, whatever this says. */
  control: JunctionControl;
  /** How its kerbs round the corners, in metres. */
  radius: number;
  /** A roundabout's island, its radius in metres. */
  island?: number;
  /** Raised to the sidewalks' height; not a roundabout. */
  raised?: true;
  /** Clockwise from north; none in an interchange, which is its roads. */
  arms: JunctionArm[];
  roads?: JunctionRoad[];
};

export type Junction = {
  /** Its own, kept through edits: `k-` and eight hex digits. */
  id: string;
  /** The street it's with: "Sofienberggata". */
  name?: string;
  /** Its middle, `[lat, lng]`. */
  at: Point;
  before?: JunctionLayout;
  after?: JunctionLayout;
  /** The page the plan's own drawing is on, https. */
  source?: string;
  /** Today's read off OpenStreetMap, on this day, not drawn by hand. */
  osm?: string;
};

/** The arms and junctions a project may have (community-rules.ts). */
export const mostArms = 8;
export const mostJunctions = 12;
/** An interchange's roads, each one's points, and how far from its middle they reach, in metres. */
export const mostRoads = 80;
export const mostPoints = 60;
export const farthestRoad = 600;
export const levelNames = [
  { level: -1, name: "Under" },
  { level: 0, name: "Bakken" },
  { level: 1, name: "Over" },
  { level: 2, name: "Øverst" },
] as const;
/** How a corner or an island may measure, in metres. */
export const radiusRange = { min: 1, max: 25 } as const;
export const islandRange = { min: 1, max: 40 } as const;

export const formNames: Record<JunctionForm, string> = { cross: "Kryss", roundabout: "Rundkjøring", interchange: "Toplanskryss" };
export const controlNames: Record<JunctionControl, string> = { right: "Høyreregel", yield: "Vikeplikt", signals: "Lyskryss" };

export const junctionId = () => shortId("k");
export const armId = () => shortId("a");
export const roadId = () => shortId("r");

/** Whether an arm carries traffic, rather than being a path or a pedestrian street into the sidewalk. */
export const driven = (arm: Pick<JunctionArm, "lanes">) => arm.lanes.some((lane) => kindInfo[lane.kind].carriageway);
export const motor = (lane: Lane) => lane.kind === "car" || lane.kind === "bus";
/** The lanes coming in, from the left as they're driven: the arm's own from the right. */
export const incoming = (lanes: readonly Lane[]) => lanes.filter((lane) => motor(lane) && lane.dir === "backward").reverse();

/** The carriageway each go across it takes, in metres: one, or two with a refuge between. */
export function crossingLegs(lanes: readonly Lane[]): number[] {
  const carriage = lanes.map((lane) => Boolean(kindInfo[lane.kind].carriageway));
  const legs: number[] = [];
  let leg = 0;
  for (const [i, lane] of lanes.slice(0, carriage.lastIndexOf(true) + 1).entries()) {
    if (carriage[i]) leg += lane.width;
    else if (leg) {
      legs.push(leg);
      leg = 0;
    }
  }
  if (leg) legs.push(leg);
  return legs.map((width) => Math.round(width * 100) / 100);
}

const eight = ["Nord", "Nordøst", "Øst", "Sørøst", "Sør", "Sørvest", "Vest", "Nordvest"];
/** The side of the junction an arm is on, by the compass: "Nord". */
export const sideOf = (bearing: number) => eight[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];

/** What a layout is, in a few words: "Lyskryss · 4 armer · 3 gangfelt". */
export function junctionSummary({ form, control, raised, arms, roads = [] }: JunctionLayout) {
  if (form === "interchange") {
    const { ramps, bridges } = countRoads(roads);
    return [formNames.interchange, ramps > 0 && `${ramps} ${ramps === 1 ? "rampe" : "ramper"}`, bridges > 0 && `${bridges} ${bridges === 1 ? "bru" : "bruer"}`].filter(Boolean).join(" · ");
  }
  const crossings = arms.filter((arm) => arm.crossing).length;
  return [
    form === "roundabout" ? formNames.roundabout : control === "signals" ? controlNames.signals : `Kryss med ${controlNames[control].toLowerCase()}`,
    raised && form === "cross" && "opphøyd",
    `${arms.length} ${arms.length === 1 ? "arm" : "armer"}`,
    crossings > 0 && `${crossings} gangfelt`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What an arm is, as it's pointed at: "Sofienberggata, vest · 2 kjørefelt · 11 m · gangfelt". */
export function armSummary(arm: JunctionArm) {
  const side = sideOf(arm.bearing);
  return [arm.name ? `${arm.name}, ${side.toLowerCase()}` : side, laneSummary(arm.lanes), arm.crossing && "gangfelt"].filter(Boolean).join(" · ");
}

/** An interchange's ramps and bridges as they're built, not as they're mapped: one drawn in several pieces, end to end, is one. */
const countRoads = (roads: readonly JunctionRoad[]) => {
  const [ramps, others] = [roads.filter(({ ramp }) => ramp), roads.filter(({ ramp }) => !ramp)];
  // Where ramps end at a road they're each their own.
  const met = new Set(others.flatMap(({ line }) => line.map(String)));
  return { ramps: chains(ramps, met), bridges: chains(roads.filter(({ level }) => level > 0)) };
};
/** How many runs some roads make, two that end where they meet going on in each other: of three at a fork, one goes on and one is another. */
function chains(roads: readonly JunctionRoad[], apart: ReadonlySet<string> = new Set()) {
  const ends = new Map<string, number>();
  for (const { line } of roads) for (const end of new Set([line[0], line[line.length - 1]].map(String))) if (!apart.has(end)) ends.set(end, (ends.get(end) ?? 0) + 1);
  return roads.length - [...ends.values()].reduce((sum, count) => sum + Math.floor(count / 2), 0);
}
export const roadLength = ({ line }: Pick<JunctionRoad, "line">) => line.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - line[i][0], y - line[i][1]), 0);
/** What a road of an interchange is, as it's pointed at: "Rampe · kjørefelt · 5,5 m · over". */
export const roadSummary = (road: JunctionRoad) =>
  [road.name ?? (road.ramp ? "Rampe" : "Vei"), laneSummary(road.lanes), road.tunnel ? "i tunnel" : road.level > 0 ? "på bru" : road.level < 0 && "under"].filter(Boolean).join(" · ");

/** What two layouts are compared by, each as it reads; "–" where it has none. */
export function junctionFigures({ form, radius, island, arms, roads = [] }: JunctionLayout): { name: string; value: string }[] {
  if (form === "interchange") {
    const { ramps, bridges } = countRoads(roads);
    const paved = roads.reduce((sum, road) => sum + roadLength(road) * road.lanes.reduce((width, lane) => width + (kindInfo[lane.kind].carriageway ? lane.width : 0), 0), 0);
    return [
      { name: "Ramper", value: String(ramps) },
      { name: "Bruer", value: String(bridges) },
      { name: "Asfalt", value: `${metres(paved / 1000, 1)} daa` },
    ];
  }
  const crossed = arms.filter((arm) => arm.crossing && driven(arm));
  const longest = Math.max(0, ...crossed.flatMap((arm) => crossingLegs(arm.lanes)));
  return [
    { name: "Gangfelt", value: String(crossed.length) },
    { name: "Lengste gangfelt i ett", value: longest ? `${metres(longest, 1)} m` : "–" },
    { name: "Kjørefelt inn", value: String(arms.reduce((sum, arm) => sum + incoming(arm.lanes).length, 0)) },
    form === "roundabout" ? { name: "Sentraløyas radius", value: island ? `${metres(island, 1)} m` : "–" } : { name: "Hjørneradius", value: `${metres(radius, 1)} m` },
  ];
}

export const junctionName = (junction: Pick<Junction, "name">, index: number) => `Kryss ${index + 1}${junction.name ? ` · ${junction.name}` : ""}`;
export const hasJunctionLayout = (junction: Junction) => Boolean(junction.before || junction.after);

const between = (value: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, Math.round(value * 10) / 10));

function cleanArm({ id, name, bearing, lanes, crossing, yields, turns }: JunctionArm): JunctionArm {
  const called = name?.trim();
  const ways = incoming(lanes).length;
  const painted = turns?.slice(0, ways);
  return {
    id,
    ...(called && { name: called }),
    bearing: Math.round((((bearing % 360) + 360) % 360) * 10) / 10,
    lanes: lanes.map(cleanLane),
    ...(crossing && { crossing }),
    ...(yields && { yields }),
    ...(painted?.some(Boolean) && { turns: Array.from({ length: ways }, (_, i) => painted[i] ?? "") }),
  };
}

const decimetres = (value: number) => Math.round(value * 10) / 10 || 0;
function cleanRoad({ id, name, line, lanes, level, tunnel, ramp }: JunctionRoad): JunctionRoad {
  const called = name?.trim();
  return {
    id,
    ...(called && { name: called }),
    line: line.map(([east, north]): Place => [decimetres(east), decimetres(north)]).filter(([x, y], i, all) => !i || x !== all[i - 1][0] || y !== all[i - 1][1]),
    lanes: lanes.map(cleanLane),
    level: Math.min(2, Math.max(-2, Math.round(level))),
    ...(tunnel && { tunnel }),
    ...(ramp && { ramp }),
  };
}

/** A layout as stored: its arms clockwise, its measures within reason, flags only where they mean something. */
export function cleanLayout({ form, control, radius, island, raised, arms, roads = [] }: JunctionLayout): JunctionLayout {
  if (form === "interchange") return { form, control, radius: between(radius, radiusRange), arms: [], roads: roads.map(cleanRoad).filter(({ line, lanes }) => line.length > 1 && lanes.length) };
  return {
    form,
    control,
    radius: between(radius, radiusRange),
    ...(form === "roundabout" && { island: between(island ?? 8, islandRange) }),
    ...(raised && form === "cross" && { raised }),
    arms: arms.map(cleanArm).sort((a, b) => a.bearing - b.bearing),
  };
}

export function cleanJunction({ id, name, at, before, after, source, osm }: Junction): Junction {
  const called = name?.trim();
  const from = source?.trim();
  return {
    id,
    ...(called && { name: called }),
    at: [Math.round(at[0] * 1e6) / 1e6, Math.round(at[1] * 1e6) / 1e6],
    ...(before && { before: cleanLayout(before) }),
    ...(after && { after: cleanLayout(after) }),
    ...(from && { source: from }),
    ...(osm && before && { osm }),
  };
}

const parts = { before: "krysset i dag", after: "planlagt kryss", name: "navn", at: "sted", source: "kilde" } as const satisfies Partial<Record<keyof Junction, string>>;
export type JunctionChange = { id: string; was?: Junction; is?: Junction; /** Its place among the project's own, or a new one's. */ index: number; parts: (keyof typeof parts)[] };
/** The junctions a change adds, takes away or touches, in their order. */
export function junctionChanges(before: readonly Junction[] = [], after: readonly Junction[] = []): JunctionChange[] {
  const [olds, news] = [before.map(cleanJunction), after.map(cleanJunction)];
  return [...new Set([...olds, ...news].map(({ id }) => id))].flatMap((id) => {
    const [old, now] = [olds.findIndex((one) => one.id === id), news.findIndex((one) => one.id === id)];
    const [was, is] = [olds[old], news[now]] as (Junction | undefined)[];
    const changed = was && is ? (Object.keys(parts) as (keyof typeof parts)[]).filter((key) => JSON.stringify(was[key]) !== JSON.stringify(is[key])) : [];
    return was && is && !changed.length ? [] : [{ id, was, is, index: old < 0 ? now : old, parts: changed }];
  });
}
/** The same in words: "Kryss 1: planlagt kryss og kilde. Kryss 2 lagt til." */
export function junctionsChange(before: readonly Junction[] | undefined, after: readonly Junction[] | undefined) {
  const list = new Intl.ListFormat("nb");
  return junctionChanges(before, after)
    .map(({ was, is, index, parts: changed }) => {
      if (!was) return `Kryss ${index + 1} lagt til.`;
      if (!is) return `Kryss ${index + 1} fjernet.`;
      return `Kryss ${index + 1}: ${list.format(changed.map((key) => parts[key]))}.`;
    })
    .join(" ");
}
/** A project's junctions in a line, each by what its layouts are. */
export const junctionsSummary = (junctions: readonly Junction[] | undefined) =>
  junctions?.length
    ? junctions
        .map((junction, index) => {
          const layouts = [junction.before && `i dag ${junctionSummary(junction.before)}`, junction.after && `planlagt ${junctionSummary(junction.after)}`].filter(Boolean);
          return `${junctionName(junction, index)}: ${layouts.join("; ")}`;
        })
        .join(". ")
    : "–";
