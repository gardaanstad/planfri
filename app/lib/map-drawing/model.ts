/**
 * What a project's map drawing (karttegning) is: the place as it'll be, drawn
 * from above in as much detail as anyone has. Four kinds of element, each a
 * plain shape on the map with its own id:
 *
 * - **roads**: a carriageway, ramp, roundabout, street, track or path, a line
 *   with its strips across and what it goes over or under;
 * - **areas**: a surface with a corner at each point: a square, a lawn, a
 *   traffic island, a building;
 * - **lines**: what's painted, put up or planted along a line: a crossing, a
 *   stop line, a noise screen, a row of trees;
 * - **things**: what stands in one place: a tree, a bench, a signal, an arrow.
 *
 * Nothing in it says how it's laid with the rest, which is by rule:
 *
 * - A project's cross-sections (street.ts) are laid along its line by
 *   themselves (street-plan.ts), and the drawing lies over them. So a simple
 *   street needs no drawing, and one with a new square and trees needs those
 *   alone drawn.
 * - Where a road is drawn it takes the place of what runs there, today's
 *   streets and the laid-out sections alike. So an interchange can be drawn
 *   in full detail half way along a road that's otherwise laid out from its
 *   sections. The sections are on the project's page either way.
 * - A road can be `section`: its strips are that section's, and follow it.
 * - Roads that share a point meet there, with corners, as they do with
 *   today's streets; where they only cross, one goes over the other.
 *
 * It's made by hand on the map (edit.ts, stamps.ts), from OpenStreetMap
 * (from-osm.ts), from the sections (from-sections.ts), or written by an
 * agent as a recipe (recipe.ts); all of them make these same shapes.
 */
import type { Point } from "../data";
import { type CrossSection, type Lane, cleanLane, kindInfo, laneSummary, layoutOf, shortId, turned } from "../street";
import { bearingOf, groundLine, lengthOf, nearest, opposed, placeAt, worldOf } from "../street-line";

/** What sort of road it is: how it's marked and what grows along it. A path is for those who walk and cycle. */
export const roadKinds = ["motorway", "main", "street", "access", "path"] as const;
export type RoadKind = (typeof roadKinds)[number];
export const roadKindNames: Record<RoadKind, string> = { motorway: "Motorvei", main: "Hovedvei", street: "Gate", access: "Adkomst", path: "Gang- og sykkelvei" };

export type DrawnRoad = {
  /** Its own, kept through edits: `r-` and eight hex digits. */
  id: string;
  name?: string;
  kind: RoadKind;
  /** From one road to another. */
  ramp?: true;
  /** Its points, `[lat, lng]`, down the middle of its traffic, the way its strips are seen along it. */
  line: Point[];
  /** Its strips, left to right looking along the line. */
  lanes: Lane[];
  /** The project's section whose planned strips these are, by its id: they change as it does (`withSections`). */
  section?: string;
  /** Over the ground (1 a bridge, 2 one over that) or under it. */
  level: number;
  /** Under the ground: through rock, or in a concrete one or under a lid. */
  tunnel?: "bore" | "box";
};
/** What an area is made of. */
export const surfaces = ["paving", "walk", "asphalt", "grass", "planting", "gravel", "water", "building", "island", "platform", "cycle", "sand"] as const;
export type Surface = (typeof surfaces)[number];
export const surfaceNames: Record<Surface, string> = {
  paving: "Plassgulv",
  walk: "Fortau",
  asphalt: "Asfalt",
  grass: "Gress",
  planting: "Beplantning",
  gravel: "Grus",
  water: "Vann",
  building: "Bygning",
  island: "Trafikkøy",
  platform: "Plattform",
  cycle: "Sykkelareal",
  sand: "Sand",
};
export type DrawnArea = {
  /** `f-` and eight hex digits. */
  id: string;
  name?: string;
  surface: Surface;
  /** Its corners in order, the last not the first over again. */
  ring: Point[];
  /** Laid over the roads there, as a kerb built out or a raised crossing is; else under them. Islands and platforms always are. */
  over?: true;
  /** The plane it's on, as a road's: a square on a lid is on the ground, one on a bridge over it. */
  level?: number;
};

/** What's drawn along a line. */
export const lineKinds = ["crossing", "cyclecrossing", "stop", "yield", "solid", "dashed", "yellow", "rails", "kerb", "guard", "noise", "wall", "fence", "hedge", "trees"] as const;
export type LineKind = (typeof lineKinds)[number];
/** `width`: how broad one is, in metres, where that can be chosen; `every`: how far apart what's in it stands. */
export const lineInfo: Record<LineKind, { name: string; group: "marking" | "barrier" | "planting"; width?: number; every?: number }> = {
  crossing: { name: "Gangfelt", group: "marking", width: 3 },
  cyclecrossing: { name: "Sykkelkryssing", group: "marking", width: 2.5 },
  stop: { name: "Stopplinje", group: "marking" },
  yield: { name: "Vikelinje", group: "marking" },
  solid: { name: "Heltrukken linje", group: "marking" },
  dashed: { name: "Stiplet linje", group: "marking" },
  yellow: { name: "Gul linje", group: "marking" },
  rails: { name: "Skinner", group: "marking" },
  kerb: { name: "Kantstein", group: "barrier" },
  guard: { name: "Rekkverk", group: "barrier" },
  noise: { name: "Støyskjerm", group: "barrier" },
  wall: { name: "Mur", group: "barrier", width: 0.5 },
  fence: { name: "Gjerde", group: "barrier" },
  hedge: { name: "Hekk", group: "planting", width: 1 },
  trees: { name: "Trerekke", group: "planting", every: 8 },
};
export type DrawnLine = {
  /** `l-` and eight hex digits. */
  id: string;
  kind: LineKind;
  /** The way it runs: over the carriageway for a crossing or a stop line. */
  line: Point[];
  width?: number;
  every?: number;
  level?: number;
};

/** What stands in one place, or is painted there. */
export const thingKinds = ["tree", "bush", "bench", "lamp", "signal", "shelter", "bikes", "fountain", "ahead", "left", "right", "ahead-left", "ahead-right", "cycle", "car", "bus", "tram"] as const;
export type ThingKind = (typeof thingKinds)[number];
/** `size`: across, for what's round, or how long, in metres; `turns`: it faces a way. */
export const thingInfo: Record<ThingKind, { name: string; group: "green" | "furniture" | "arrow" | "vehicle"; size: number; turns?: true }> = {
  tree: { name: "Tre", group: "green", size: 6 },
  bush: { name: "Busk", group: "green", size: 1.5 },
  bench: { name: "Benk", group: "furniture", size: 1.8, turns: true },
  lamp: { name: "Lyktestolpe", group: "furniture", size: 0.6 },
  signal: { name: "Trafikklys", group: "furniture", size: 0.6, turns: true },
  shelter: { name: "Leskur", group: "furniture", size: 4, turns: true },
  bikes: { name: "Sykkelstativ", group: "furniture", size: 4, turns: true },
  fountain: { name: "Fontene", group: "furniture", size: 4 },
  ahead: { name: "Pil rett fram", group: "arrow", size: 5, turns: true },
  left: { name: "Pil til venstre", group: "arrow", size: 5, turns: true },
  right: { name: "Pil til høyre", group: "arrow", size: 5, turns: true },
  "ahead-left": { name: "Pil rett fram og til venstre", group: "arrow", size: 5, turns: true },
  "ahead-right": { name: "Pil rett fram og til høyre", group: "arrow", size: 5, turns: true },
  cycle: { name: "Sykkelsymbol", group: "arrow", size: 2, turns: true },
  car: { name: "Bil", group: "vehicle", size: 4.6, turns: true },
  bus: { name: "Buss", group: "vehicle", size: 12, turns: true },
  tram: { name: "Trikk", group: "vehicle", size: 34, turns: true },
};
export type DrawnThing = {
  /** `t-` and eight hex digits. */
  id: string;
  kind: ThingKind;
  at: Point;
  /** The way it faces or points, in degrees clockwise from north. */
  bearing?: number;
  size?: number;
  level?: number;
};

/** A place in it worth a picture of its own on the project's page: "Strandkrysset". */
export type DrawingView = {
  /** `v-` and eight hex digits. */
  id: string;
  name: string;
  at: Point;
  /** How far from there it shows, in metres. */
  reach: number;
};

/** A street of today's that's gone as it's built, by its way in OpenStreetMap: a temporary road, an old bridge. */
export type GoneStreet = { way: number; name?: string };
export type MapDrawing = {
  roads: DrawnRoad[];
  areas?: DrawnArea[];
  lines?: DrawnLine[];
  things?: DrawnThing[];
  views?: DrawingView[];
  /** Today's streets taken away besides those its roads lie over. */
  gone?: GoneStreet[];
  /** The day its roads were last read off OpenStreetMap. */
  osm?: string;
  /** The page the plan's own drawing is on, https. */
  source?: string;
};
/** One of its elements, with which list it's in. */
export const elementLists = ["roads", "areas", "lines", "things"] as const;
export type ElementList = (typeof elementLists)[number];

/** The roads a drawing may have, each one's points, and those of all of them (community-rules.ts). */
export const mostRoads = 300;
export const mostPoints = 300;
export const mostPointsInAll = 8000;
export const mostGone = 200;
export const levels = { min: -3, max: 3 } as const;

/** As many areas, lines, things and views, and an area's or a line's points. */
export const mostAreas = 300;
export const mostLines = 500;
export const mostThings = 1500;
export const mostViews = 12;
export const mostCorners = 300;
/** How broad a line may be, how far apart what's in it, how large a thing, and how far a view may show, in metres. */
export const widthRange = { min: 0.2, max: 20 } as const;
export const everyRange = { min: 1, max: 50 } as const;
export const sizeRange = { min: 0.3, max: 60 } as const;
export const reachRange = { min: 15, max: 1000 } as const;

export const drawnRoadId = () => shortId("r");
export const areaId = () => shortId("f");
export const lineId = () => shortId("l");
export const thingId = () => shortId("t");
export const viewId = () => shortId("v");

/** A place as it's stored, to a decimetre, as OpenStreetMap's are read: two roads meet where theirs are the same. */
export const placeOf = ([lat, lng]: Point): Point => [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6];
export const samePlace = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
export const placeKey = ([lat, lng]: Point) => `${lat},${lng}`;

/** A roundabout: it ends where it begins. */
export const isRing = ({ line }: Pick<DrawnRoad, "line">) => line.length > 3 && samePlace(line[0], line[line.length - 1]);
/** A lane for motor traffic. */
export const motor = (lane: Pick<Lane, "kind">) => lane.kind === "car" || lane.kind === "bus";
/** The way its traffic runs, where that's one way alone. */
export function oneWayOf(lanes: readonly Lane[]): "forward" | "backward" | undefined {
  const ways = new Set(lanes.flatMap((lane) => (motor(lane) && lane.dir ? [lane.dir] : [])));
  const [way] = ways;
  return ways.size === 1 && way !== "both" ? way : undefined;
}
export const roadLength = ({ line }: Pick<DrawnRoad, "line">) => (line.length > 1 ? lengthOf(groundLine(line)) : 0);

export const levelName = ({ level, tunnel }: Pick<DrawnRoad, "level" | "tunnel">) => (tunnel === "box" ? "under lokk" : tunnel ? "i tunnel" : level > 0 ? "på bru" : level < 0 ? "under" : undefined);
/** What a road is, where it has no name: "Rampe", "Rundkjøring", "Motorvei". */
export const roadTitle = (road: DrawnRoad) => road.name ?? (isRing(road) ? "Rundkjøring" : road.ramp ? "Rampe" : roadKindNames[road.kind]);
/** The same in a few words, as it's pointed at: "Rampe · kjørefelt · 5,5 m · på bru". */
export const roadSummary = (road: DrawnRoad) => [roadTitle(road), laneSummary(road.lanes), levelName(road)].filter(Boolean).join(" · ");

function cleanRoad({ id, name, kind, ramp, line, lanes, section, level, tunnel }: DrawnRoad): DrawnRoad {
  const called = name?.trim();
  return {
    id,
    ...(called && { name: called }),
    kind,
    ...(ramp && kind !== "path" && { ramp }),
    line: line.map(placeOf).filter((point, i, all) => !i || !samePlace(point, all[i - 1])),
    lanes: lanes.map(cleanLane),
    ...(section && { section }),
    level: Math.min(levels.max, Math.max(levels.min, Math.round(tunnel ? Math.min(level, -1) : level))),
    ...(tunnel && { tunnel }),
  };
}
const within = (value: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, Math.round(value * 10) / 10));
const distinctPlaces = (points: readonly Point[]) => points.map(placeOf).filter((point, i, all) => !i || !samePlace(point, all[i - 1]));
const planeOf = (level: number | undefined) => Math.min(levels.max, Math.max(levels.min, Math.round(level ?? 0)));
/** Always over the roads, whatever's said. */
export const liesOver = ({ surface, over }: Pick<DrawnArea, "surface" | "over">) => Boolean(over) || surface === "island" || surface === "platform";

function cleanArea({ id, name, surface, ring, over, level }: DrawnArea): DrawnArea {
  const called = name?.trim();
  const corners = distinctPlaces(ring);
  if (corners.length > 1 && samePlace(corners[0], corners[corners.length - 1])) corners.pop();
  const plane = planeOf(level);
  return { id, ...(called && { name: called }), surface, ring: corners, ...(over && surface !== "island" && surface !== "platform" && { over }), ...(plane && { level: plane }) };
}
function cleanLine({ id, kind, line, width, every, level }: DrawnLine): DrawnLine {
  const { width: usual, every: apart } = lineInfo[kind];
  const plane = planeOf(level);
  return {
    id,
    kind,
    line: distinctPlaces(line),
    ...(usual && width && width !== usual && { width: within(width, widthRange) }),
    ...(apart && every && every !== apart && { every: within(every, everyRange) }),
    ...(plane && { level: plane }),
  };
}
function cleanThing({ id, kind, at, bearing, size, level }: DrawnThing): DrawnThing {
  const { size: usual, turns } = thingInfo[kind];
  const plane = planeOf(level);
  return {
    id,
    kind,
    at: placeOf(at),
    ...(turns && bearing !== undefined && { bearing: Math.round((((bearing % 360) + 360) % 360) * 10) / 10 }),
    ...(size && size !== usual && { size: within(size, sizeRange) }),
    ...(plane && { level: plane }),
  };
}
const cleanView = ({ id, name, at, reach }: DrawingView): DrawingView => ({ id, name: name.trim(), at: placeOf(at), reach: Math.round(within(reach, reachRange)) });

/** Cleaned once for each: a form asks at every key pressed. */
const cleaned = new WeakMap<MapDrawing, MapDrawing | undefined>();
/** A drawing as stored; none where there's nothing drawn. */
export function cleanDrawing(drawing: MapDrawing): MapDrawing | undefined {
  if (!cleaned.has(drawing)) cleaned.set(drawing, clean(drawing));
  return cleaned.get(drawing);
}
function clean({ roads, areas = [], lines = [], things = [], views = [], gone, osm, source }: MapDrawing): MapDrawing | undefined {
  const kept = {
    roads: roads.map(cleanRoad).filter(({ line, lanes }) => line.length > 1 && lanes.length),
    areas: areas.map(cleanArea).filter(({ ring }) => ring.length > 2),
    lines: lines.map(cleanLine).filter(({ line }) => line.length > 1),
    things: things.map(cleanThing),
  };
  if (!hasElements(kept) && !gone?.length) return undefined;
  const named = views.map(cleanView).filter(({ name }) => name);
  const from = source?.trim();
  return {
    roads: kept.roads,
    ...(kept.areas.length && { areas: kept.areas }),
    ...(kept.lines.length && { lines: kept.lines }),
    ...(kept.things.length && { things: kept.things }),
    ...(named.length && { views: named }),
    ...(gone?.length && { gone: gone.map(({ way, name }) => ({ way, ...(name && { name }) })) }),
    ...(osm && { osm }),
    ...(from && { source: from }),
  };
}
/** Whether anything's drawn. */
export const hasElements = (drawing: Partial<Pick<MapDrawing, ElementList>> | undefined) => elementLists.some((list) => drawing?.[list]?.length);
/** Every place in it, for how far it reaches. */
export const placesIn = ({ roads, areas = [], lines = [], things = [] }: Pick<MapDrawing, ElementList>): Point[] => [
  ...roads.flatMap(({ line }) => line),
  ...areas.flatMap(({ ring }) => ring),
  ...lines.flatMap(({ line }) => line),
  ...things.map(({ at }) => at),
];
/** The corners of what's round a view, or of all that's drawn. */
export function viewBox({ at: [lat, lng], reach }: Pick<DrawingView, "at" | "reach">): [Point, Point] {
  const [north, east] = [reach / 111_320, reach / (111_320 * Math.cos((lat * Math.PI) / 180))];
  return [placeOf([lat - north, lng - east]), placeOf([lat + north, lng + east])];
}

/** The strips a road takes from a section, seen the way the road runs: a tunnel's or a bridge's own where the road's in one. */
function sectionLanes(road: DrawnRoad, section: CrossSection): Lane[] | undefined {
  const layout = layoutOf(section, "after") ?? layoutOf(section, "before");
  if (!layout) return undefined;
  const form = road.tunnel ?? (road.level > 0 ? "bridge" : undefined);
  const tube = form && layout.decks.find((deck) => deck.form === form)?.tubes;
  // Of a tunnel's tubes, the one with as many lanes the road's way as it has.
  const lanes = tube ? (tube.find((one) => oneWayOf(one) === oneWayOf(road.lanes)) ?? tube[0]) : layout.lanes;
  if (!lanes.length) return undefined;
  if (section.bearing === undefined) return lanes;
  const line = groundLine(road.line);
  const { dir } = section.at ? nearest(line, worldOf(section.at)) : placeAt(line, 0);
  return opposed(bearingOf(dir), section.bearing) ? turned(lanes) : lanes;
}
/** A drawing whose roads that follow a section have its strips as they are now; one whose section is gone keeps those it had. The same drawing where nothing's changed. */
export function withSections(drawing: MapDrawing, sections: readonly CrossSection[] = []): MapDrawing {
  let changed = false;
  const roads = drawing.roads.map((road) => {
    if (!road.section) return road;
    const section = sections.find(({ id }) => id === road.section);
    const lanes = section && road.line.length > 1 ? sectionLanes(road, section)?.map(cleanLane) : undefined;
    if (section && (!lanes || JSON.stringify(lanes) === JSON.stringify(road.lanes))) return road;
    changed = true;
    if (lanes) return { ...road, lanes };
    return cleanRoad({ ...road, section: undefined });
  });
  return changed ? { ...drawing, roads } : drawing;
}

/** How far round a place its roads are counted, and shown, in metres. */
const heart = 200;
/** Two corners round where most of a drawing's roads end or begin near each other: what's worth coming in close to see, where all of it is too far off for its lanes. */
export function busiest({ roads, areas = [], lines = [], things = [] }: Pick<MapDrawing, ElementList>): Point[] {
  const ends = [...roads.flatMap(({ line }) => [line[0], line[line.length - 1]]), ...areas.map(({ ring }) => ring[0]), ...lines.map(({ line }) => line[0]), ...things.map(({ at }) => at)];
  if (!ends.length) return [];
  const [north, east] = [heart / 111_320, heart / (111_320 * Math.cos((ends[0][0] * Math.PI) / 180))];
  const near = ends.map(([lat, lng]) => ends.filter((one) => Math.hypot((one[0] - lat) / north, (one[1] - lng) / east) < 1));
  const most = near.reduce((a, b) => (b.length > a.length ? b : a));
  const [lat, lng] = [0, 1].map((axis) => most.reduce((sum, one) => sum + one[axis], 0) / most.length);
  return [placeOf([lat - north, lng - east]), placeOf([lat + north, lng + east])];
}

/** How many roads there are as they're built, not as they're drawn: those end to end that share a sort are one. */
function counted(roads: readonly DrawnRoad[]) {
  const ends = new Map<string, number>();
  for (const { line } of roads) for (const end of new Set([line[0], line[line.length - 1]].map(placeKey))) ends.set(end, (ends.get(end) ?? 0) + 1);
  return roads.length - [...ends.values()].reduce((sum, count) => sum + Math.floor(count / 2), 0);
}
const told = (count: number, one: string, more: string) => (count ? [`${count} ${count === 1 ? one : more}`] : []);
/** What a drawing holds, in a few words: "14 veier · 6 ramper · 2 rundkjøringer · 1 bru". */
export function drawingSummary(drawing: MapDrawing | undefined) {
  if (!drawing || !(hasElements(drawing) || drawing.gone?.length)) return "–";
  const { roads, areas = [], lines = [], things = [], gone = [] } = drawing;
  const trees = things.filter(({ kind }) => kind === "tree").length;
  const rings = roads.filter(isRing);
  const ramps = roads.filter((road) => road.ramp && !isRing(road));
  const paths = roads.filter(({ kind }) => kind === "path");
  const others = roads.filter((road) => !rings.includes(road) && !ramps.includes(road) && !paths.includes(road));
  return [
    ...told(counted(others), "vei", "veier"),
    ...told(counted(ramps), "rampe", "ramper"),
    ...told(rings.length, "rundkjøring", "rundkjøringer"),
    ...told(counted(paths), "gang- og sykkelvei", "gang- og sykkelveier"),
    ...told(counted(roads.filter(({ level }) => level > 0)), "bru", "bruer"),
    ...told(counted(roads.filter(({ tunnel }) => tunnel)), "tunnel", "tunneler"),
    ...told(areas.length, "flate", "flater"),
    ...told(lines.filter(({ kind }) => kind === "crossing").length, "gangfelt", "gangfelt"),
    ...told(lines.filter(({ kind }) => kind !== "crossing").length, "linje", "linjer"),
    ...told(trees, "tre", "trær"),
    ...told(things.length - trees, "annet", "andre ting"),
    ...(hasElements(drawing) ? [] : told(gone.length, "gate tas bort", "gater tas bort")),
  ].join(" · ");
}
type Listed = Partial<Record<ElementList, readonly { id: string }[]>>;
const byId = (drawing: Listed | undefined, list: ElementList) => new Map((drawing?.[list] ?? []).map((one) => [one.id, JSON.stringify(one)]));
/** What differs from one drawing to another: the elements added, changed and gone, by id. */
export const changedElements = (before: MapDrawing | undefined, after: MapDrawing | undefined) =>
  new Set(
    elementLists.flatMap((list) => {
      const [was, is] = [byId(before, list), byId(after, list)];
      return [...[...is].flatMap(([id, one]) => (was.get(id) === one ? [] : [id])), ...[...was.keys()].filter((id) => !is.has(id))];
    }),
  );
const nouns: Record<ElementList, [one: string, more: string]> = { roads: ["vei", "veier"], areas: ["flate", "flater"], lines: ["linje", "linjer"], things: ["ting", "ting"] };
/** What a change does to a drawing, in words: "Tegnet: 14 veier.", "3 veier endret, 1 flate lagt til." */
export function drawingChange(before: MapDrawing | undefined, after: MapDrawing | undefined) {
  const [was, is] = [before && cleanDrawing(before), after && cleanDrawing(after)];
  if (!is) return was ? "Karttegningen er fjernet." : "";
  if (!was) return `Tegnet: ${drawingSummary(is)}.`;
  const counts = elementLists.flatMap((list) => {
    const [olds, news] = [byId(was, list), byId(is, list)];
    const count = (ids: string[], what: string) => (ids.length ? [`${ids.length} ${nouns[list][ids.length === 1 ? 0 : 1]} ${what}`] : []);
    return [
      ...count([...news].flatMap(([id, one]) => (olds.has(id) && olds.get(id) !== one ? [id] : [])), "endret"),
      ...count([...news.keys()].filter((id) => !olds.has(id)), "lagt til"),
      ...count([...olds.keys()].filter((id) => !news.has(id)), "fjernet"),
    ];
  });
  const parts = [
    ...counts,
    ...(JSON.stringify(was.gone) !== JSON.stringify(is.gone) ? ["dagens gater som tas bort"] : []),
    ...(JSON.stringify(was.views) !== JSON.stringify(is.views) ? ["utsnitt"] : []),
    ...(was.source !== is.source ? ["kilde"] : []),
  ];
  return parts.length ? `${parts.join(", ")}.` : "";
}

/** The strips such a road usually has: what a new one starts with. */
export function usualLanes(kind: RoadKind, ramp = false): Lane[] {
  const lane = (width: number, dir: "forward" | "backward"): Lane => ({ kind: "car", width, dir });
  const shoulder = (width: number): Lane => ({ kind: "shoulder", width });
  if (kind === "path") return [{ kind: "cycleway", width: 3, dir: "both", shared: true }];
  if (ramp) return [shoulder(0.5), lane(4, "forward"), shoulder(1.5)];
  if (kind === "motorway") return [shoulder(0.75), lane(3.5, "forward"), lane(3.5, "forward"), shoulder(2.75)];
  if (kind === "main") return [shoulder(1), lane(3.5, "backward"), lane(3.5, "forward"), shoulder(1)];
  const walk: Lane = { kind: "walk", width: 2.5 };
  return kind === "street" ? [walk, lane(3, "backward"), lane(3, "forward"), { ...walk }] : [lane(2.75, "backward"), lane(2.75, "forward")];
}

/** Whether it's laid out for traffic alone: shoulders, or a motorway, and no one walking by its kerb. */
export const isFastRoad = (road: Pick<DrawnRoad, "kind" | "lanes" | "line">) =>
  (road.kind === "motorway" || (road.kind === "main" && road.lanes.some(({ kind }) => kind === "shoulder"))) && !isRing(road) && !road.lanes.some(({ kind }) => kind === "walk" || kind === "cycle" || kind === "parking");
export const isPaved = (lane: Lane) => Boolean(kindInfo[lane.kind].carriageway);
