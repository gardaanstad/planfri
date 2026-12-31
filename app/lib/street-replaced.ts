/**
 * What of today's streets a plan takes the place of, for the map to leave
 * out while the plan shows: what lies where it's laid, the sidewalks and
 * cycleways along it where it has its own, and the road the project is
 * about (by its number or name) wherever it runs beside the plan, as a
 * temporary road round the works does. Streets that only cross it stay, and
 * those it takes go on past its ends. Pure, as street-geometry.ts is.
 */
import type { Point, Status } from "./data";
import { type DrawnRoad, type MapDrawing, hasElements, isFastRoad, liesOver, placesIn } from "./map-drawing/model";
import { type LaidStrips, edgesOf } from "./map-drawing/lines";
import { sharedGround } from "./map-drawing/over-sections";
import { type Placed, meets } from "./map-drawing/shapes";
import type { CrossSection, Lane } from "./street";
import { parts } from "./street-draw";
import { type StreetLine, holds, isCrossing } from "./street-geometry";
import { type GoneRoad, hasNumber, onPlan } from "./street-gone";
import { groundReach } from "./street-joint";
import { type GroundLine, type Nearest, type Stretch, type W, bridged, distinct, groundLine, lengthOf, nearest, placeAt, pointOf, stretchesWhere } from "./street-line";

/** A planned layout as it's laid: its line, how far to each side of it its ground reaches (none where it's all in a tunnel), whether it has paths of its own, and what of today's it's instead of: the road the project is about. */
export type Laying = { line: readonly Point[]; reach?: readonly [left: number, right: number]; paths: boolean; road?: RoadName; /** Today's streets, by their ways, it says are gone. */ gone?: readonly number[]; /** One of a project's drawn roads, to join the streets of its tiles. */ drawn?: { road: DrawnRoad; status?: Status; strips?: LaidStrips }; /** What else of its map drawing lies in the tiles: today's paths and trees give way to its areas. */ elements?: readonly Placed[]; /** How the project stands, whose colour what it draws is outlined in. */ status?: Status; /** Nothing's laid: the project's about the street that's there, which is outlined where it runs along the line. */ traced?: RoadName };
export type RoadName = { number?: string; title: string };

/** How far off the plan the project's own road is taken, by its number and by its name, in metres. */
const numbered = 260;
const named = 60;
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

/** What a project's plan lays: each section's layout along its stretch, but where a drawn road takes its place, and what's drawn. */
export function layings({
  title = "",
  status,
  line,
  drawing,
  sections,
}: {
  title?: string;
  status?: Status;
  drawing?: MapDrawing;
  line: readonly Point[];
  sections: readonly Pick<CrossSection, "at" | "from" | "bearing" | "after" | "afterDecks">[];
}): Laying[] {
  const road = roadOf(title);
  const { stretches, roads: drawn, joins, inTiles } = sharedGround(line, sections, drawing);
  const walked = (lanes: readonly Lane[]) => lanes.some(({ kind }) => kind === "walk" || kind === "cycleway" || kind === "plaza");
  const roads = [...drawn.map((road) => ({ road })), ...joins];
  // The road it's about goes from beside where it's drawn: the rest of it is as it is till it's drawn too.
  const main = roads.some(({ road: { kind } }) => kind === "motorway" || kind === "main") ? /^(motorway|main)$/ : /^(street|access)$/;
  return [
    // From corner to corner of what's drawn: those it takes away lie somewhere there.
    ...(drawing?.gone?.length && (hasElements(drawing) || line.length > 1) ? [{ line: cornersOf(hasElements(drawing) ? placesIn(drawing) : line), paths: false, gone: drawing.gone.map(({ way }) => way) }] : []),
    ...(inTiles.length ? [{ line: boxOf(inTiles), paths: false, elements: inTiles, ...(status && { status }) }] : []),
    ...stretches.flatMap(({ layout, line, taken }): Laying[] => {
      const laid = { reach: groundReach(layout), paths: walked(layout.lanes), road };
      if (!taken.length) return [{ line, ...laid }];
      const ground = groundLine(distinct(line));
      return parts(ground, taken.map(({ from, to }): Stretch => [from, to])).map(({ points }) => ({ line: points.map(pointOf), ...laid }));
    }),
    ...roads.map(({ road: one, strips }: (typeof joins)[number] | { road: DrawnRoad; strips?: undefined }): Laying => ({
      line: one.line,
      ...(one.level === 0 && !one.tunnel && { reach: strips ? edgesOf(one.lanes, strips.centre) : edgesOf(one.lanes) }),
      paths: one.kind === "path" || walked(one.lanes),
      ...(main.test(one.kind) && { road }),
      drawn: { road: one, ...(status && { status }), ...(strips && { strips }) },
    })),
  ];
}
/** What a project on a street that's there has on the map, where no plan of it is told: that street outlined, as wide as it is. */
export const tracing = ({ title, status, line }: { title: string; status: Status; line: readonly Point[] }): Laying => ({ line, paths: false, status, traced: roadOf(title) });

/** From one corner of the ground round some places to the other. */
function cornersOf(places: readonly Point[]): Point[] {
  const [lats, lngs] = [places.map(([lat]) => lat), places.map(([, lng]) => lng)];
  return [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]];
}
const boxOf = (all: readonly Placed[]) => cornersOf(all.flatMap(({ box: [west, north, east, south] }) => [pointOf([west, north]), pointOf([east, south])]));
/** The roads these plans take the place of, by their numbers. */
export const goneRoads = (plans: readonly Laying[]): GoneRoad[] =>
  laid(plans.filter(({ road }) => road?.number)).flatMap(({ road, ground }) => (road?.number ? [{ number: road.number, line: ground.points, from: onPlan * ground.perMetre, to: numbered * ground.perMetre }] : []));

type Extent = [west: number, north: number, east: number, south: number];
/** `box`: all it may take anything from; `tight`: where it lies itself. */
type Laid = Laying & { ground: GroundLine; box: Extent; tight: Extent };
/** Layouts ready to be asked about many ways. */
export const laid = (plans: readonly Laying[]): Laid[] =>
  plans.flatMap((plan) => {
    const points = distinct(plan.line);
    if (points.length < 2) return [];
    const ground = groundLine(points);
    // One that takes no road's place by its name reaches no further than it's laid.
    const own = beside + (plan.traced ? alongTrace.named : Math.max(...(plan.reach ?? [0]).map(Math.abs)));
    const [xs, ys] = [ground.points.map(([x]) => x), ground.points.map(([, y]) => y)];
    const extent = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const grown = (metres: number) => extent.map((edge, i) => edge + (i < 2 ? -1 : 1) * metres * ground.perMetre) as Extent;
    return [{ ...plan, ground, tight: grown(own), box: grown(plan.road || plan.gone ? numbered : own) }];
  });

type PlacedArea = Extract<Placed, { ring: W[] }>;
/** Whether a drawn area takes the place of a way where it lies in it: a square of the paths there, a house and water of every street on the ground too. */
const takesPath = (one: Placed, line: StreetLine): one is PlacedArea =>
  "area" in one && one.level === 0 && line.layer === 0 && !line.tunnel && (one.area.surface === "building" || one.area.surface === "water" || (!line.road && !liesOver(one.area))) && meets(one.box, line.extent);
/** What takes the place of today's trees where they stand: all but what's green already. */
export const clears = (one: Placed): one is PlacedArea => "area" in one && one.level === 0 && one.area.surface !== "grass" && one.area.surface !== "planting" && one.area.surface !== "gravel";

/** How much of a house a plan covers for it to go, how many places across it are asked, and how far apart along a road, in metres. */
const [razedBy, asked, apart] = [0.25, 10, 2];
/** How far past its edges the grass along a drawn fast road reaches, in metres (street-geometry.ts). */
const grass = 5;
/**
 * Whether today's house goes for a plan: a quarter of it lies under what's
 * laid or drawn on the ground, or a road's middle runs through it. All of
 * it, then: no corner of one is left standing by the road. One that's less
 * in the way stays, as a line drawn a metre or two off takes no row of
 * houses down, and the ground goes in under its wall as today's does.
 */
export function razes(house: { box: Extent; rings: readonly (readonly W[])[] }, plans: readonly Laid[]): boolean {
  const [outer, ...holes] = house.rings;
  const inside = (at: W) => holds(outer, at) && !holes.some((hole) => holds(hole, at));
  const over = plans.flatMap(({ ground, reach, tight, drawn, elements }) => {
    if (!meets(house.box, tight)) return [];
    if (elements) return elements.flatMap((one) => ("area" in one && one.level === 0 && meets(one.box, house.box) ? [{ covers: (at: W) => holds(one.ring, at), middle: false }] : []));
    if (!reach || !ground) return [];
    const past = drawn && drawn.road.kind !== "path" && isFastRoad(drawn.road) ? grass : 0;
    const middle = (drawn?.road.kind ?? "street") !== "path" && ground.points.some((point, i) => {
      if (!i) return false;
      const last = ground.points[i - 1];
      if (Math.max(last[0], point[0]) < house.box[0] || Math.min(last[0], point[0]) > house.box[2] || Math.max(last[1], point[1]) < house.box[1] || Math.min(last[1], point[1]) > house.box[3]) return false;
      const count = Math.ceil((ground.at[i] - ground.at[i - 1]) / apart);
      return Array.from({ length: count + 1 }, (_, k): W => [last[0] + ((point[0] - last[0]) * k) / count, last[1] + ((point[1] - last[1]) * k) / count]).some(inside);
    });
    return [{ covers: (at: W) => { const { offset, beyond } = nearest(ground, at); return !beyond && offset > reach[0] - past && offset < reach[1] + past; }, middle }];
  });
  if (!over.length) return false;
  if (over.some(({ middle }) => middle)) return true;
  const [west, north, east, south] = house.box;
  let [all, covered] = [0, 0];
  for (let i = 0; i < asked; i++)
    for (let k = 0; k < asked; k++) {
      const at: W = [west + ((i + 0.5) / asked) * (east - west), north + ((k + 0.5) / asked) * (south - north)];
      if (!inside(at)) continue;
      all++;
      if (over.some(({ covers }) => covers(at))) covered++;
    }
  return all > 0 && covered >= all * razedBy;
}

/** How far off a traced line a street is still the one it's of: any street, one its title names, and how far past the street's edges what runs along it is its sidewalk or cycleway, in metres. The shortest stretch of it. */
const alongTrace = { any: 9, named: 26, beside: 3.4, least: 12 };
const widthOf = ({ lanes }: StreetLine) => lanes.reduce((sum, { width }) => sum + width, 0);
/** How much of one way another runs with it (the cosine between them) to be along it. */
const alike = 0.92;
/**
 * The stretches of today's ways that are the street a project is about
 * (`tracing`): the streets along its line, and what's walked and cycled on
 * beside them; roads in tunnels too, which the project may be of instead.
 */
export function tracedOn(lines: readonly StreetLine[], { ground, traced, tight }: Laid): Map<StreetLine, Stretch[]> {
  const out = new Map<StreetLine, Stretch[]>();
  if (!traced) return out;
  const near = lines.filter((line) => !line.tags.railway && !isCrossing(line) && line.lanes.length > 0 && meets(line.extent, tight));
  const where = (line: StreetLine, so: (at: W, dir: W) => boolean) => {
    const found = bridged(stretchesWhere(lengthOf(line), step, 0.3, (at) => { const spot = placeAt(line, at); return so(spot.at, spot.dir); }), scrap).filter(([from, to]) => to - from > Math.min(alongTrace.least, lengthOf(line) * 0.8));
    if (found.length) out.set(line, found);
  };
  const along = (foot: Nearest, dir: W) => foot.beyond <= 0 && Math.abs(foot.dir[0] * dir[0] + foot.dir[1] * dir[1]) > alike;
  // One it names is it, however the line's drawn.
  const isStreet = (line: StreetLine) => (line.road && !line.minor) || line.tags.highway === "pedestrian";
  const roads = near.filter(isStreet);
  for (const line of roads) {
    const most = isRoad(line, traced) ? alongTrace.named : alongTrace.any;
    where(line, (at, dir) => { const foot = nearest(ground, at); return foot.distance < most && along(foot, dir); });
  }
  const streets = [...out.keys()].filter((line) => !line.tunnel);
  for (const line of near) {
    if (line.road || isStreet(line) || line.tunnel) continue;
    const half = widthOf(line) / 2;
    where(line, (at, dir) =>
      streets.some((street) => {
        const foot = nearest(street, at);
        const past = half + alongTrace.beside;
        return along(foot, dir) && foot.offset > -street.centre - past && foot.offset < widthOf(street) - street.centre + past && out.get(street)!.some(([from, to]) => foot.along > from - 2 && foot.along < to + 2);
      }),
    );
  }
  return out;
}

/** The stretches of a way that plans take the place of. */
export function replacedOn(line: StreetLine, plans: readonly Laid[]): Stretch[] {
  if (plans.some(({ gone }) => gone?.includes(line.id))) return [[0, lengthOf(line)]];
  if (line.tags.railway) return [];
  const areas = plans.flatMap(({ elements, tight }) => (elements && meets(line.extent, tight) ? elements.flatMap((one) => (takesPath(one, line) ? [one] : [])) : []));
  const inAreas = areas.length ? stretchesWhere(lengthOf(line), 2, 0.1, (at) => areas.some(({ ring }) => holds(ring, placeAt(line, at).at))) : [];
  if (isCrossing(line)) return inAreas;
  // A drawing's roads are all about the same one: asked once.
  const known = new Map<RoadName, ReturnType<typeof isRoad>>();
  const aboutOf = (road: RoadName) => {
    if (!known.has(road)) known.set(road, isRoad(line, road));
    return known.get(road);
  };
  const within = ([west, north, east, south]: Extent) => line.extent[0] < east && line.extent[2] > west && line.extent[1] < south && line.extent[3] > north;
  // Those it could give way to by its name lie some way off; the rest lie on it.
  const near = plans.flatMap((plan): (Laid & { about: ReturnType<typeof isRoad> })[] => {
    const about = plan.road && line.road ? aboutOf(plan.road) : undefined;
    return about ? (within(plan.box) ? [{ ...plan, about }] : []) : plan.reach && line.layer === 0 && within(plan.tight) ? [{ ...plan, about }] : [];
  });
  if (!near.length) return inAreas;
  const taken = (at: number) => {
    const spot = placeAt(line, at);
    return near.some(({ ground, reach, paths, about }) => {
      const foot = nearest(ground, spot.at);
      if (foot.beyond > 0) return false;
      if (about && foot.distance < (about === "number" ? numbered : named)) return true;
      if (!reach || line.layer !== 0) return false;
      // Along it, not across it.
      if (Math.abs(foot.dir[0] * spot.dir[0] + foot.dir[1] * spot.dir[1]) < 0.88) return false;
      const past = line.road ? 1 : paths ? beside : 0;
      return foot.offset > reach[0] - past && foot.offset < reach[1] + past;
    });
  };
  const length = lengthOf(line);
  // A scrap left between two, or between one and where the way ends by it, goes too.
  const joined = bridged([...stretchesWhere(length, step, 0.3, taken), ...inAreas], scrap);
  // Today's goes in a little under the plan's end, with no seam between them.
  return joined.filter(([from, to]) => to - from > 1).map(([from, to]) => [from && from + under, to < length ? to - under : to]);
}
const under = 0.4;
const scrap = 10;
