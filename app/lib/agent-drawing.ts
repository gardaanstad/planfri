/**
 * Agents' drawings: a project's line or area made from OpenStreetMap and
 * Kartverket rather than drawn by hand, and how far it can be trusted.
 *
 * An agent can't place a line by its coordinates, so its research names
 * what the drawing is made of (the `drawing` key, see `readDrawingSpec`):
 * OSM elements by id, ways by their name, a route along the railway or road
 * network through named places, an address's building or plot. The research
 * script (scripts/research-map.ts) fetches what it names and builds the
 * drawing with the functions here; `assessDrawing` then grades it:
 *
 * - `sure`: made wholly of OSM features (or a building or plot on its
 *   address) that the project's name, number or ends bear out, of the kind
 *   and phase its categories and timeline say, where its place says, and
 *   not lying where a project Planfri has does.
 * - `likely`: about right: traced on a plan or the map, or something about
 *   it to look at.
 * - `rough`: a sketch, or a drawing that fits the map badly.
 *
 * Every grade is published without review: about right and on the map beats
 * exact and waiting. What stops one is only what `drawingProblems` finds,
 * each a thing the agent can put right; the grade is for moderators, who
 * look over what went up, and keeps a sketch from replacing a real drawing.
 *
 * Pure and dependency-free, so specs run it on fixtures; the server
 * repeats the checks it can make without the network (`drawingProblems`).
 */
import type { Category } from "./categories";
import { districtCategory } from "./categories";
import type { Point, Status } from "./data";
import { centroid, lineMidpoint } from "./data";
import { inNorway, insidePolygon } from "./geometry";
import { alignWays, centreOn, trackChains } from "./osm-build";
import {
  coveredShare,
  distance,
  distanceToLine,
  formatLength,
  pathLength,
  samples,
  segmentDistance,
  simplify,
} from "./osm-candidates";

// ---------------------------------------------------------------- the spec

/** A place a drawing passes or ends at: a name ("Ski stasjon", "Lysaker, Bærum") or `[lat, lng]`. */
export type Via = string | Point;
/** What a line runs along. `any`: whatever carries the name. */
export type LineKind = "rail" | "metro" | "tram" | "road" | "cycle" | "power" | "any";
export const lineKinds: LineKind[] = ["rail", "metro", "tram", "road", "cycle", "power", "any"];

export type DrawingSpec =
  /** OSM elements as they are: a relation, or ways (`r123`, `w456`). */
  | { method: "osm"; ids: string[]; from?: Via; to?: Via }
  /** Every way carrying this name (or tunnel or bridge name), of a kind, and as far along as `status` says. */
  | {
      method: "name";
      name: string;
      kind: LineKind;
      status?: WayStatus;
      near?: string;
      from?: Via;
      to?: Via;
    }
  /** Along the network of a kind through places in order, keeping to ways of a name or number. */
  | {
      method: "follow";
      kind: Exclude<LineKind, "any">;
      via: Via[];
      name?: string;
      ref?: string;
    }
  /** Straight between places: a sketch, never more. */
  | { method: "sketch"; via: Via[] }
  /** The building on an address. */
  | { method: "building"; address: string }
  /**
   * A dot: on an address, else at a place by name ("Hernes, Bodø"), or at
   * `[lat, lng]` from a source. Where no outline can be had yet.
   */
  | { method: "dot"; at: Via }
  /** Properties (Kartverket's cadastre) by address or number ("3909-4067/15"), joined. */
  | { method: "plot"; plots: string[] }
  /** Traced on a plan drawing put on the map, or on a map view, in pieces joined in order. */
  | { method: "plan"; pieces: PlanPiece[] }
  /** Features of a public map layer (ArcGIS) the developer or another publishes. */
  | { method: "layer"; url: string; where?: string }
  /** A road project in Statens vegvesen's road database (NVDB's Veganlegg). */
  | { method: "nvdb"; id: number };

/** A spot on a drawing, `[x, y]` in its pixels, and where it is on the map. */
export type PlanControl = { at: [number, number] } & (
  | { place: string }
  | { address: string }
  | { map: string; px: [number, number] }
  | { point: Point }
  | { /** The plan's own grid there, its numbers read off its frame or its crosses: [easting, northing] in "utm33", "ntm10" … */ grid: string; en: [number, number] }
);
/** An ink on a drawing that shows features OpenStreetMap has, to fit the drawing to them. */
export type PlanMatch = { ink: string; osm: "rail" | "road" | "main-road" | "water" | "building"; tolerance?: number };
/** A control point said in the plan's own grid: `{ "at": [812, 455], "ntm10": [94700, 1590800] }`. */
export function gridControl(item: Record<string, unknown>): PlanControl | undefined {
  const key = Object.keys(item).find((one) => /^(utm3[235]|ntm([5-9]|[12]\d|30))$/i.test(one));
  const en = key && item[key];
  if (!key || !Array.isArray(en) || en.length !== 2 || !en.every((one) => typeof one === "number") || !Array.isArray(item.at)) return undefined;
  // The larger is the northing, whichever is said first.
  return { at: item.at as [number, number], grid: key.toUpperCase(), en: [Math.min(...en), Math.max(...en)] };
}
export const planMatchKinds: PlanMatch["osm"][] = ["rail", "road", "main-road", "water", "building"];
type Traced = {
  /** Spots along the line, in order; with `ink`, the line follows that ink between them. */
  line?: [number, number][];
  /** An area's corners, in order. */
  area?: [number, number][];
  /** Spots inside an area drawn filled in `ink`: its outline. */
  fill?: [number, number][];
  ink?: string;
  tolerance?: number;
};
/** A piece of a drawing: traced on a plan drawing (a file or URL, a PDF's page), or on a map view. */
export type PlanPiece =
  | ({
      plan: string;
      page?: number;
      /** The part of the page that is the map, [x0, y0, x1, y1]: the rest (text, other figures) ignored. */
      crop?: [number, number, number, number];
      control?: PlanControl[];
      match?: PlanMatch[];
      transform?: "similarity" | "affine";
    } & Traced)
  | ({ map: string } & Pick<Traced, "line" | "area">);

export type DrawingMethod = DrawingSpec["method"];
/** How far along the ways a `name` drawing takes are: in use, being built, proposed. */
export type WayStatus = "built" | "construction" | "proposed";
export const wayStatuses: WayStatus[] = ["built", "construction", "proposed"];

/** The kind a project's categories draw along, by default. */
export function kindFor(categories: readonly string[]): LineKind {
  if (categories.includes("Jernbane")) return "rail";
  if (categories.includes("T-bane")) return "metro";
  if (categories.includes("Sporvei")) return "tram";
  if (categories.includes("Vei")) return "road";
  if (categories.includes("Sykkel og gange")) return "cycle";
  if (categories.includes("Strømnett")) return "power";
  return "any";
}

const viaOf = (value: unknown): Via | undefined => {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (inNorway(value)) return value;
  return undefined;
};

type Fail = { error: string };
const failed = (value: object): value is Fail => "error" in value;

const specKeys: Record<DrawingMethod, string[]> = {
  osm: ["osm", "from", "to"],
  name: ["name", "kind", "status", "near", "from", "to"],
  follow: ["follow", "via", "name", "ref"],
  sketch: ["sketch"],
  building: ["building"],
  plot: ["plot"],
  dot: ["dot"],
  plan: ["plan", "page", "crop", "control", "match", "transform", "line", "area", "fill", "ink", "tolerance", "map", "pieces"],
  layer: ["layer", "where"],
  nvdb: ["nvdb"],
};
const pieceKeys = ["plan", "page", "crop", "control", "match", "transform", "line", "area", "fill", "ink", "tolerance"];

const spot = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);

/** A piece of a `plan` drawing, checked. */
function readPiece(fields: Record<string, unknown>, at: string): PlanPiece | Fail {
  const spots = (key: "line" | "area" | "fill", least: number): [number, number][] | undefined | Fail => {
    const list = fields[key];
    if (list === undefined) return undefined;
    if (!Array.isArray(list) || list.length < least || !list.every(spot))
      return { error: `${at}"${key}" lists ${least} spots at least, each [x, y] in the picture's pixels` };
    return list as [number, number][];
  };
  const traced = ["line", "area", "fill"].filter((key) => fields[key] !== undefined);
  if (traced.length !== 1) return { error: `${at}one of "line", "area" or "fill" says what to trace` };
  const line = spots("line", 2);
  const area = spots("area", 3);
  const fill = spots("fill", 1);
  for (const value of [line, area, fill]) if (value && !Array.isArray(value)) return value;
  const shape = {
    ...(line && { line: line as [number, number][] }),
    ...(area && { area: area as [number, number][] }),
    ...(fill && { fill: fill as [number, number][] }),
  };
  if (fields.map !== undefined) {
    for (const key of Object.keys(fields))
      if (!["map", "line", "area"].includes(key)) return { error: `${at}a piece on a map view takes "map" and "line" or "area", not "${key}"` };
    if (typeof fields.map !== "string" || !fields.map.trim()) return { error: `${at}"map" is a map view's picture, as \`map\` made it` };
    if (fill) return { error: `${at}"fill" needs a drawing's ink; on a map view, give the area's corners ("area")` };
    return { map: fields.map.trim(), ...shape };
  }
  for (const key of Object.keys(fields))
    if (!pieceKeys.includes(key)) return { error: `${at}a piece of a plan drawing takes ${pieceKeys.map((k) => `"${k}"`).join(", ")}, not "${key}"` };
  if (typeof fields.plan !== "string" || !fields.plan.trim()) return { error: `${at}"plan" is the drawing: its URL or file` };
  if (fields.page !== undefined && !(Number.isInteger(fields.page) && (fields.page as number) >= 1)) return { error: `${at}"page" is a page number, from 1` };
  const crop = fields.crop;
  if (crop !== undefined && !(Array.isArray(crop) && crop.length === 4 && crop.every((v) => typeof v === "number" && v >= 0) && crop[2] > crop[0] && crop[3] > crop[1]))
    return { error: `${at}"crop" is the map's part of the page, [x0, y0, x1, y1] in its pixels` };
  if (fields.transform !== undefined && !["similarity", "affine"].includes(fields.transform as string))
    return { error: `${at}"transform" is "similarity" (the default) or "affine"` };
  let control: PlanControl[] | undefined;
  if (fields.control !== undefined) {
    if (!Array.isArray(fields.control)) return { error: `${at}"control" lists spots on the drawing and where they are` };
    control = [];
    for (const [i, item] of (fields.control as Record<string, unknown>[]).entries()) {
      const where = `${at}control point ${i + 1}: `;
      if (!item || typeof item !== "object" || !spot(item.at)) return { error: `${where}"at" is the spot on the drawing, [x, y] in its pixels` };
      const keys = Object.keys(item).filter((key) => key !== "at");
      if (typeof item.place === "string" && keys.length === 1) control.push({ at: item.at, place: item.place.trim() });
      else if (typeof item.address === "string" && keys.length === 1) control.push({ at: item.at, address: item.address.trim() });
      else if (typeof item.map === "string" && spot(item.px) && keys.length === 2) control.push({ at: item.at, map: item.map.trim(), px: item.px });
      else if (inNorway(item.point) && keys.length === 1) control.push({ at: item.at, point: item.point });
      else if (gridControl(item) && keys.length === 1) control.push(gridControl(item)!);
      else return { error: `${where}pair "at" with one of "place", "address", "map" and "px" (a map view's pixel) or "point" ([lat, lng] from a source), or the plan's own grid there: "ntm10": [94700, 1590800] (east, north)` };
    }
  }
  let match: PlanMatch[] | undefined;
  if (fields.match !== undefined) {
    if (!Array.isArray(fields.match)) return { error: `${at}"match" lists inks and what they show: [{ "ink": "#b49650", "osm": "rail" }]` };
    match = [];
    for (const item of fields.match as Record<string, unknown>[]) {
      if (!item || typeof item.ink !== "string" || !planMatchKinds.includes(item.osm as PlanMatch["osm"]))
        return { error: `${at}each "match" is { "ink": "#rrggbb", "osm": ${planMatchKinds.map((k) => `"${k}"`).join(" | ")} }` };
      match.push({ ink: item.ink, osm: item.osm as PlanMatch["osm"], ...(typeof item.tolerance === "number" && { tolerance: item.tolerance }) });
    }
  }
  if (fields.ink !== undefined && typeof fields.ink !== "string") return { error: `${at}"ink" is a colour, "#e3000f"` };
  if (fill && fields.ink === undefined) return { error: `${at}"fill" fills an ink's patch: give its "ink"` };
  return {
    plan: fields.plan.trim(),
    ...(fields.page !== undefined && { page: fields.page as number }),
    ...(crop !== undefined && { crop: crop as [number, number, number, number] }),
    ...(control && { control }),
    ...(match && { match }),
    ...(fields.transform !== undefined && { transform: fields.transform as "similarity" | "affine" }),
    ...shape,
    ...(typeof fields.ink === "string" && { ink: fields.ink }),
    ...(typeof fields.tolerance === "number" && { tolerance: fields.tolerance }),
  };
}

/**
 * The research's `drawing`, checked: one of
 *
 *   { "osm": "r3200969" }  or  { "osm": ["w1", "w2"], "from": "Lysaker", "to": "Sandvika" }
 *   { "name": "Follobanen", "kind": "rail" }   (kind from the categories when left out)
 *   { "follow": "road", "via": ["Lysaker", "Ramstadsletta"], "ref": "E18" }
 *   { "sketch": ["Sandvika", "Sollihøgda", "Hønefoss"] }
 *   { "building": "Kirkegata 3, 1530 Moss" }  { "plot": "…" }  { "dot": "…" }
 */
export function readDrawingSpec(
  value: unknown,
  categories: readonly string[] = [],
): DrawingSpec | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { error: `"drawing" is an object, such as { "osm": "r123" } or { "follow": "rail", "via": ["A", "B"] }` };
  const fields = value as Record<string, unknown>;
  const method: DrawingMethod | undefined =
    fields.plan !== undefined || fields.map !== undefined || fields.pieces !== undefined
      ? "plan"
      : ((Object.keys(specKeys) as DrawingMethod[]).find(
          (key) => fields[key] !== undefined && key !== "name" && key !== "plan",
        ) ?? (fields.name !== undefined ? "name" : undefined));
  if (!method)
    return { error: `"drawing" names what it's made of: "osm", "name", "follow", "building", "plot", "dot", "plan", "map", "layer", "nvdb" or "sketch"` };
  for (const key of Object.keys(fields))
    if (!specKeys[method].includes(key))
      return { error: `"drawing" with "${method}" takes ${specKeys[method].map((k) => `"${k}"`).join(", ")}, not "${key}"` };
  const end = (key: "from" | "to"): { via?: Via } | Fail => {
    if (fields[key] === undefined) return {};
    const via = viaOf(fields[key]);
    return via ? { via } : { error: `"${key}" is a place's name or [lat, lng] in Norway` };
  };
  const ends = (): { from?: Via; to?: Via } | Fail => {
    const from = end("from");
    const to = end("to");
    if (failed(from)) return from;
    if (failed(to)) return to;
    if (Boolean(from.via) !== Boolean(to.via))
      return { error: `"from" and "to" go together: the stretch between them is kept` };
    return from.via && to.via ? { from: from.via, to: to.via } : {};
  };
  const kind = (given: unknown, fallback: LineKind) => {
    if (given === undefined) return fallback;
    return lineKinds.includes(given as LineKind) ? (given as LineKind) : undefined;
  };
  const vias = (list: unknown, at: string): { via: Via[] } | Fail => {
    if (!Array.isArray(list) || list.length < 2)
      return { error: `"${at}" lists at least two places, in order` };
    const read = list.map(viaOf);
    const bad = read.findIndex((via) => !via);
    if (bad >= 0) return { error: `"${at}" place ${bad + 1} isn't a name or [lat, lng] in Norway` };
    return { via: read as Via[] };
  };
  switch (method) {
    case "osm": {
      const ids = [fields.osm].flat();
      if (!ids.length || !ids.every((id) => typeof id === "string" && /^[wr]\d{1,12}$/.test(id)))
        return { error: `"osm" is an OSM relation or ways: "r123", or ["w1", "w2"]` };
      if (ids.some((id) => (id as string)[0] === "r") && ids.length > 1)
        return { error: `"osm" takes one relation, or ways` };
      const range = ends();
      if (failed(range)) return range;
      return { method, ids: ids as string[], ...range };
    }
    case "name": {
      if (typeof fields.name !== "string" || !fields.name.trim())
        return { error: `"name" is the name the ways carry in OSM` };
      const read = kind(fields.kind, kindFor(categories));
      if (!read) return { error: `"kind" is one of ${lineKinds.join(", ")}` };
      if (fields.near !== undefined && (typeof fields.near !== "string" || !fields.near.trim()))
        return { error: `"near" is a place's name` };
      if (fields.status !== undefined && !wayStatuses.includes(fields.status as WayStatus))
        return { error: `"status" is ${wayStatuses.join(", ")}` };
      const range = ends();
      if (failed(range)) return range;
      return {
        method,
        name: fields.name.trim(),
        kind: read,
        ...(fields.status !== undefined && { status: fields.status as WayStatus }),
        ...(typeof fields.near === "string" && { near: fields.near.trim() }),
        ...range,
      };
    }
    case "follow": {
      const read = kind(fields.follow, "any");
      if (!read || read === "any")
        return { error: `"follow" is the network to keep to: ${lineKinds.filter((k) => k !== "any").join(", ")}` };
      const places = vias(fields.via, "via");
      if (failed(places)) return places;
      for (const key of ["name", "ref"] as const)
        if (fields[key] !== undefined && (typeof fields[key] !== "string" || !String(fields[key]).trim()))
          return { error: `"${key}" is text` };
      return {
        method,
        kind: read,
        via: places.via,
        ...(typeof fields.name === "string" && { name: fields.name.trim() }),
        ...(typeof fields.ref === "string" && { ref: fields.ref.trim() }),
      };
    }
    case "sketch": {
      const places = vias(fields.sketch, "sketch");
      if (failed(places)) return places;
      return { method, via: places.via };
    }
    case "plot": {
      const plots = [fields.plot].flat();
      if (!plots.length || !plots.every((plot) => typeof plot === "string" && plot.trim()))
        return { error: `"plot" is an address ("Kirkegata 3, 1530 Moss") or a property's number ("3909-4067/15"), or a list of them` };
      return { method, plots: (plots as string[]).map((plot) => plot.trim()) };
    }
    case "plan": {
      if (fields.pieces !== undefined) {
        for (const key of Object.keys(fields)) if (key !== "pieces") return { error: `"pieces" stands alone: each piece has its own keys` };
        if (!Array.isArray(fields.pieces) || !fields.pieces.length) return { error: `"pieces" lists the drawing's pieces, in order along the line` };
        const pieces: PlanPiece[] = [];
        for (const [i, item] of (fields.pieces as unknown[]).entries()) {
          if (!item || typeof item !== "object") return { error: `"pieces" item ${i + 1} is an object` };
          const piece = readPiece(item as Record<string, unknown>, `Piece ${i + 1}: `);
          if (failed(piece)) return piece;
          pieces.push(piece);
        }
        if (pieces.length > 1 && pieces.some((piece) => piece.area || ("fill" in piece && piece.fill)))
          return { error: `An area is one piece; "pieces" join lines` };
        return { method, pieces };
      }
      const piece = readPiece(fields, "");
      if (failed(piece)) return piece;
      return { method, pieces: [piece] };
    }
    case "layer": {
      if (typeof fields.layer !== "string" || !/^https:\/\/[^\s]+\/(FeatureServer|MapServer)\/\d+\/?$/.test(fields.layer.trim()))
        return { error: `"layer" is a map layer's address, ".../FeatureServer/0", as \`layers\` lists it` };
      if (fields.where !== undefined && (typeof fields.where !== "string" || !fields.where.trim()))
        return { error: `"where" picks the layer's features: "parsell = 'E16 Skaret-Høgkastet'"` };
      return { method, url: fields.layer.trim().replace(/\/$/, ""), ...(typeof fields.where === "string" && { where: fields.where.trim() }) };
    }
    case "nvdb": {
      const id = Number(fields.nvdb);
      if (!Number.isInteger(id) || id <= 0) return { error: `"nvdb" is a Veganlegg's id in NVDB, as \`layers\` lists it` };
      return { method, id };
    }
    case "dot": {
      const at = viaOf(fields.dot);
      if (!at)
        return { error: `"dot" is an address ("Kirkegata 3, 1530 Moss"), a place's name ("Hernes, Bodø") or [lat, lng] in Norway` };
      return { method, at };
    }
    default: {
      const address = fields[method];
      if (typeof address !== "string" || !address.trim())
        return { error: `"${method}" is a street address, "Kirkegata 3, 1530 Moss"` };
      return { method, address: address.trim() };
    }
  }
}

// ------------------------------------------------------------- OSM's parts

export type OsmTags = Record<string, string>;
export type OsmWay = { id: number; nodes: number[]; points: Point[]; tags: OsmTags };
export type OsmMember = { type: "node" | "way" | "relation"; ref: number; role: string };
export type OsmRelation = { id: number; tags: OsmTags; members: OsmMember[] };

export type WayKind = Exclude<LineKind, "any"> | "other";
export type Lifecycle = "built" | "construction" | "proposed" | "disused" | "abandoned";
/** What a way is: what it carries, how far along it is, and how major (3 main lines, 0 paths). */
export type WayClass = { kind: WayKind; lifecycle: Lifecycle; type: string; rank: number };

const lifecycles: Record<string, Lifecycle> = {
  construction: "construction",
  proposed: "proposed",
  planned: "proposed",
  disused: "disused",
  abandoned: "abandoned",
  razed: "abandoned",
  dismantled: "abandoned",
  removed: "abandoned",
};
const roadRanks: Record<string, number> = {
  motorway: 3,
  trunk: 3,
  primary: 3,
  secondary: 3,
  tertiary: 2,
  motorway_link: 2,
  trunk_link: 2,
  primary_link: 2,
  secondary_link: 2,
  tertiary_link: 2,
  unclassified: 1,
  residential: 1,
  living_street: 1,
  busway: 2,
  bus_guideway: 2,
  service: 0,
  track: 0,
};
const pathTypes = new Set(["cycleway", "footway", "path", "pedestrian", "bridleway", "steps"]);

/** What a way carries and whether it's built, from its tags; null for what isn't a line. */
export function classifyWay(tags: OsmTags, wanted?: LineKind): WayClass | null {
  if (tags.area === "yes") return null;
  // A road on an old railway's bed is tagged as both: the road, when a road's wanted.
  const road = wanted === "road" || wanted === "cycle";
  for (const key of road ? ["highway", "railway", "power"] : ["railway", "highway", "power"]) {
    let value = tags[key];
    let lifecycle: Lifecycle = "built";
    if (value && lifecycles[value]) {
      lifecycle = lifecycles[value];
      value = tags[value] ?? tags[`${value}:${key}`] ?? (key === "railway" ? "rail" : "");
    } else if (!value) {
      const prefix = Object.keys(lifecycles).find((name) => tags[`${name}:${key}`]);
      if (!prefix) continue;
      lifecycle = lifecycles[prefix];
      value = tags[`${prefix}:${key}`];
    }
    if (value === "yes" && key === "railway") value = "rail";
    if (key === "railway") {
      const service = tags.service ?? tags[`${lifecycle}:service`];
      if (service === "crossover") return null;
      const rank = service ? 1 : tags.usage === "industrial" || tags.usage === "military" ? 2 : 3;
      if (["rail", "narrow_gauge", "preserved"].includes(value))
        return { kind: "rail", lifecycle, type: value, rank };
      if (value === "subway") return { kind: "metro", lifecycle, type: value, rank };
      if (value === "tram" || value === "light_rail")
        return { kind: "tram", lifecycle, type: value, rank };
      continue;
    }
    if (key === "highway") {
      if (roadRanks[value] !== undefined)
        return { kind: "road", lifecycle, type: value, rank: roadRanks[value] };
      if (pathTypes.has(value)) return { kind: "cycle", lifecycle, type: value, rank: value === "cycleway" ? 2 : 1 };
      continue;
    }
    if (["line", "minor_line", "cable"].includes(value))
      return { kind: "power", lifecycle, type: value, rank: value === "line" ? 3 : 2 };
  }
  return null;
}

/** Whether a way is as far along as `status` asks (a disused or removed one counts as built). */
export const wayHasStatus = (way: WayClass | null, status?: WayStatus) =>
  !status ||
  (way !== null &&
    (status === "built"
      ? !["construction", "proposed"].includes(way.lifecycle)
      : way.lifecycle === status));

/** The kinds of way a line kind runs on. */
const kindsOf: Record<LineKind, WayKind[]> = {
  rail: ["rail"],
  metro: ["metro"],
  tram: ["tram"],
  road: ["road"],
  cycle: ["cycle", "road"],
  power: ["power"],
  any: ["rail", "metro", "tram", "road", "cycle", "power", "other"],
};
export const wayFits = (kind: LineKind, way: WayClass | null) =>
  Boolean(way && kindsOf[kind].includes(way.kind));

const nameKeys = [
  "name",
  "official_name",
  "alt_name",
  "old_name",
  "short_name",
  "loc_name",
  "name:no",
  "name:nb",
  "name:nn",
  "tunnel:name",
  "bridge:name",
  "construction:name",
  "proposed:name",
];
/** Every name an element goes by, as tagged (`alt_name` may list several). */
export function namesOf(tags: OsmTags): string[] {
  const names = new Set<string>();
  for (const key of nameKeys)
    for (const name of (tags[key] ?? "").split(";"))
      if (name.trim()) names.add(name.trim());
  return [...names];
}
/** A name as it compares: lower case, dashes as spaces, single spaces. */
export const foldName = (text: string) =>
  text
    .toLocaleLowerCase("nb")
    .replace(/[–—‐-]/g, " ")
    .replace(/[.,()«»"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
/** Road numbers as they compare: "E 18", "EV18", "E18" → "e18"; "Rv. 4", "RV4" → "rv4". */
export function foldRef(ref: string) {
  return ref
    .split(";")
    .map((part) =>
      part
        .toLocaleLowerCase("nb")
        .replace(/[\s.]/g, "")
        .replace(/^ev(\d)/, "e$1")
        .replace(/^(riksvei|riksveg)/, "rv")
        .replace(/^(fylkesvei|fylkesveg)/, "fv"),
    )
    .filter(Boolean);
}
const refsOf = (tags: OsmTags) =>
  [...new Set([tags.ref, tags["construction:ref"], tags["proposed:ref"], tags.int_ref]
    .filter((ref): ref is string => Boolean(ref))
    .flatMap(foldRef))];

/** Whether a way carries `name` (any of its names) or `ref`. */
export function wayMatches(tags: OsmTags, { name, ref }: { name?: string; ref?: string }) {
  if (name && namesOf(tags).some((other) => foldName(other) === foldName(name))) return true;
  if (ref) {
    const wanted = foldRef(ref);
    return refsOf(tags).some((other) => wanted.includes(other));
  }
  return false;
}

/** Words for the same kind of thing, each as one of them. */
const kindWords = new Map(
  Object.entries({
    kraftverk: ["kraftverk", "kraftverket", "kraftstasjon", "kraftstasjonen", "pumpekraftverk", "pumpekraftstasjon", "vannkraftverk"],
    lufthavn: ["lufthavn", "lufthamn", "flyplass", "flyplassen"],
    bru: ["bru", "brua", "bro", "broen", "bron"],
  }).flatMap(([one, words]) => words.map((word) => [word, one] as const)),
);
const sameKinds = (folded: string) => folded.split(" ").map((word) => kindWords.get(word) ?? word);

/**
 * A thing's name as titles may write it: its kind by any word for it
 * («Nore I kraftstasjon», «Nore I kraftverk»), each of two that share it
 * («Nea & Tya kraftverk»), and the first of several by the name it had
 * alone («Solbergfoss I kraftverk»). None when its name is only its kind.
 */
function alsoCalled(folded: string) {
  const words = sameKinds(folded);
  const kind = words.at(-1)!;
  if (words.length < 2 || ![...kindWords.values()].includes(kind)) return [];
  return words
    .slice(0, -1)
    .join(" ")
    .split(/ (?:&|\+|og) /)
    .flatMap((name) => [name, name.replace(/ i$/, "")])
    .filter((name) => name.length >= 3)
    .map((name) => `${name} ${kind}`);
}

/** Whether `text` (a title, a programme) names this way: one of its names or numbers stands in it. */
export function namedIn(tags: OsmTags, text: string) {
  // Road numbers written apart ("E 18") read as one word.
  const words = ` ${foldName(text).replace(/\b([a-zæøå]{1,2}) (\d)/g, "$1$2")} `;
  const kinds = ` ${sameKinds(words.trim()).join(" ")} `;
  return (
    namesOf(tags).some((name) => {
      const folded = foldName(name);
      return (folded.length >= 3 && words.includes(` ${folded} `)) || alsoCalled(folded).some((other) => kinds.includes(` ${other} `));
    }) || refsOf(tags).some((ref) => ref.length >= 2 && words.includes(` ${ref} `))
  );
}

// ------------------------------------------------------------ map layers

/** Between a title's ends: a dash, spaced or not ("Thallekrysset–Snippen"); a hyphen only spaced, as names hold it ("Nord-Norge"). */
const titleDash = /\s*[–—]\s*|\s+-\s+/;

/** Whether two names are one, but for a letter added, dropped or changed ("Kleverud", "Kleiverud"). */
function nearlySame(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y;
}

/** Whether a layer's names bear the project out: one of them in its title, or the title's two ends among them. */
export function layerNamed(values: string[], title: string) {
  const names = values.map(foldName).filter((value) => value.length >= 3);
  const words = ` ${foldName(title)} `;
  if (names.some((name) => words.includes(` ${name} `) || name.includes(foldName(title)))) return true;
  const ends = title.split(titleDash).map(foldName).filter(Boolean);
  if (ends.length < 2) return false;
  const last = (end: string) => end.split(" ").at(-1)!;
  return names.some((name) => name.includes(last(ends[0]))) && names.some((name) => name.includes(last(ends.at(-1)!)));
}

/**
 * ArcGIS Online organisations whose layers are the developer's own, by the
 * suffix their users' names carry ("…_nyeveieras"): a layer of theirs that
 * names the project draws it as surely as OpenStreetMap would.
 */
export const trustedOwners: Record<string, string> = {
  nyeveieras: "Nye Veier",
  kart_vegves: "Statens vegvesen",
  banenor: "Bane NOR",
};
/** The developer behind an ArcGIS item's owner, when trusted. */
export function ownerOrg(owner?: string) {
  if (!owner) return undefined;
  const parts = owner.split("_");
  return trustedOwners[parts.slice(-2).join("_")] ?? trustedOwners[parts.at(-1)!];
}

// -------------------------------------------------------------- drawings

/** A stretch of the drawing and what it lies on. */
export type DrawingPart = {
  kind: WayKind | "area" | "building" | "plot" | "address" | "sketch" | "plan" | "map" | "layer";
  lifecycle?: Lifecycle;
  names: string[];
  refs: string[];
  /** Metres of the line on it (lines), or square metres (areas). */
  size: number;
  ids: string[];
  /** It carries the name or number asked for, or one the title names. */
  named: boolean;
};

/** A place a drawing was asked to pass or end at, and where it was found. */
export type FoundPlace = { asked: string; found: string; point: Point; detail?: string };

export type Drawing = {
  shape: "line" | "area" | "dot";
  /** `[lat, lng]`; an area's outline without its closing point. */
  points: Point[];
  method: DrawingMethod;
  parts: DrawingPart[];
  /** Metres of the line on no way: jumps between pieces. */
  gap: number;
  /** Metres of the ways given that the line leaves out (branches, sidings, pieces apart). */
  leftOut: number;
  places: FoundPlace[];
  /** Said about it, for the agent and the moderator. */
  notes: string[];
  /** A plan drawing's worst misfit on the map, in metres: how far its control points or grid disagree. */
  misfit?: number;
};

/** Metres per degree of latitude. */
const metres = 111_195;

/** An outline's area in square metres. */
export function ringArea(ring: Point[]) {
  if (ring.length < 3) return 0;
  const lat0 = ring[0][0];
  const kx = Math.cos((lat0 * Math.PI) / 180) * metres;
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [aLat, aLng] = ring[i];
    const [bLat, bLng] = ring[(i + 1) % ring.length];
    sum += aLng * kx * (bLat * metres) - bLng * kx * (aLat * metres);
  }
  return Math.abs(sum) / 2;
}

/** Whether an outline crosses itself. */
export function selfIntersects(ring: Point[]) {
  const n = ring.length;
  if (n < 4) return false;
  const cross = (a: Point, b: Point, c: Point) =>
    (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
  const meets = (a: Point, b: Point, c: Point, d: Point) => {
    const d1 = cross(c, d, a);
    const d2 = cross(c, d, b);
    const d3 = cross(a, b, c);
    const d4 = cross(a, b, d);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  };
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (meets(a, b, ring[j], ring[(j + 1) % n])) return true;
    }
  }
  return false;
}

/**
 * Closed outlines from ways: each closed way as it is, the others joined
 * end to end where they share an end node (a multipolygon's outer ring in
 * pieces). Each without its closing point, largest first.
 */
export function ringsOf(ways: Pick<OsmWay, "nodes" | "points">[]): Point[][] {
  const rings: Point[][] = [];
  const open: { nodes: number[]; points: Point[] }[] = [];
  for (const way of ways) {
    if (way.points.length < 2 || way.nodes.length !== way.points.length) continue;
    if (way.nodes[0] === way.nodes.at(-1) && way.points.length > 3)
      rings.push(way.points.slice(0, -1));
    else open.push({ nodes: [...way.nodes], points: [...way.points] });
  }
  while (open.length) {
    const current = open.shift()!;
    let grown = true;
    while (grown && current.nodes[0] !== current.nodes.at(-1)) {
      grown = false;
      for (let i = 0; i < open.length; i++) {
        const other = open[i];
        const end = current.nodes.at(-1);
        let nodes: number[] | null = null;
        let points: Point[] | null = null;
        if (other.nodes[0] === end) [nodes, points] = [other.nodes, other.points];
        else if (other.nodes.at(-1) === end)
          [nodes, points] = [other.nodes.toReversed(), other.points.toReversed()];
        if (!nodes || !points) continue;
        current.nodes.push(...nodes.slice(1));
        current.points.push(...points.slice(1));
        open.splice(i, 1);
        grown = true;
        break;
      }
    }
    if (current.nodes[0] === current.nodes.at(-1) && current.points.length > 3)
      rings.push(current.points.slice(0, -1));
  }
  return rings.sort((a, b) => ringArea(b) - ringArea(a));
}

/** An outline with at most `max` corners, its shape kept within a metre or two. */
export function simplifyRing(ring: Point[], max = 300) {
  let tolerance = 0.5;
  let out = ring;
  while (out.length > max || tolerance === 0.5) {
    out = simplify([...ring, ring[0]], tolerance).slice(0, -1);
    if (out.length < 3) return ring.slice(0, max);
    tolerance *= 1.6;
    if (tolerance > 200) break;
  }
  return out.map(round);
}

const round = ([lat, lng]: Point): Point => [
  Math.round(lat * 1e6) / 1e6,
  Math.round(lng * 1e6) / 1e6,
];

/** How far along a line a point lies, in metres, and how far off it. */
function along(line: Point[], point: Point) {
  let best = { at: 0, off: Infinity, index: 0, t: 0 };
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const length = distance(a, b);
    const off = segmentDistance(point, a, b);
    if (off < best.off) {
      // The spot on the segment, by the same flat projection.
      const scale = Math.cos((point[0] * Math.PI) / 180);
      const dx = (b[1] - a[1]) * scale;
      const dy = b[0] - a[0];
      const t = dx || dy
        ? Math.max(0, Math.min(1, (((point[1] - a[1]) * scale) * dx + (point[0] - a[0]) * dy) / (dx * dx + dy * dy)))
        : 0;
      best = { at: walked + length * t, off, index: i, t };
    }
    walked += length;
  }
  return best;
}

/** The stretch of `line` between the spots nearest `from` and `to`, in the line's own direction. */
export function trimLine(line: Point[], from: Point, to: Point) {
  const a = along(line, from);
  const b = along(line, to);
  const [first, last] = a.at <= b.at ? [a, b] : [b, a];
  const spot = ({ index, t }: typeof a): Point => [
    line[index - 1][0] + (line[index][0] - line[index - 1][0]) * t,
    line[index - 1][1] + (line[index][1] - line[index - 1][1]) * t,
  ];
  const out: Point[] = [spot(first), ...line.slice(first.index, last.index), spot(last)];
  // From `from` to `to`, whichever way the line runs.
  if (a.at > b.at) out.reverse();
  return { line: out.map(round), offFrom: a.off, offTo: b.off };
}

/** Lengths of the ways that lie along the line, by each way. */
function wayShares(line: Point[], ways: OsmWay[], reach = 60) {
  return ways.map((way) => {
    const length = pathLength(way.points);
    const share = length > 0 ? coveredShare(way.points, [line], reach) : 0;
    return { way, length, on: length * share };
  });
}

/** Metres of the line farther than `reach` from every way: where it jumps a gap. */
export function gapLength(line: Point[], ways: Point[][], reach = 120) {
  if (line.length < 2) return 0;
  const step = 25;
  const points = samples(line, step);
  let gap = 0;
  for (let i = 1; i < points.length; i++) {
    const middle: Point = [(points[i - 1][0] + points[i][0]) / 2, (points[i - 1][1] + points[i][1]) / 2];
    if (!ways.some((way) => distanceToLine(middle, way) <= reach))
      gap += distance(points[i - 1], points[i]);
  }
  return gap;
}

function partsOf(
  ways: { way: OsmWay; on: number }[],
  named: (tags: OsmTags) => boolean,
): DrawingPart[] {
  const parts = new Map<string, DrawingPart>();
  for (const { way, on } of ways) {
    if (on <= 0) continue;
    const kind = classifyWay(way.tags);
    const names = namesOf(way.tags).slice(0, 2);
    const refs = refsOf(way.tags);
    const isNamed = named(way.tags);
    const key = [kind?.kind ?? "other", kind?.lifecycle ?? "built", names[0] ?? "", refs[0] ?? "", isNamed].join("|");
    const part = parts.get(key) ?? {
      kind: kind?.kind ?? "other",
      lifecycle: kind?.lifecycle ?? "built",
      names,
      refs,
      size: 0,
      ids: [],
      named: isNamed,
    };
    part.size += on;
    part.ids.push(`w${way.id}`);
    parts.set(key, part);
  }
  return [...parts.values()].sort((a, b) => b.size - a.size);
}

/**
 * A line through ways as one alignment (see `alignWays`), trimmed to the
 * stretch between `from` and `to` when given.
 */
export function lineFromWays(
  ways: OsmWay[],
  {
    method,
    from,
    to,
    named,
    places = [],
  }: {
    method: DrawingMethod;
    from?: Point;
    to?: Point;
    /** Whether a way carries the name asked for, or one the title names. */
    named: (tags: OsmTags) => boolean;
    places?: FoundPlace[];
  },
): Drawing | { error: string } {
  const lines = ways.filter((way) => classifyWay(way.tags) && way.points.length > 1);
  if (!lines.length) return { error: "None of them is a railway, road, path or power line" };
  let line = alignWays(lines, 400);
  if (line.length < 2) return { error: "The ways make no line" };
  const notes: string[] = [];
  let trimmed = false;
  if (from && to) {
    const cut = trimLine(line, from, to);
    for (const [end, off] of [[places[0], cut.offFrom], [places[1], cut.offTo]] as const)
      if (off > 2000)
        return { error: `«${end?.asked ?? "the end"}» lies ${formatLength(off)} from the line; is it the right place?` };
      else if (off > 500)
        notes.push(`«${end?.asked}» ligger ${formatLength(off)} fra linjen`);
    line = cut.line;
    trimmed = true;
  }
  const shares = wayShares(line, lines);
  const total = shares.reduce((sum, { length }) => sum + length, 0);
  const on = shares.reduce((sum, item) => sum + item.on, 0);
  const left = trimmed ? 0 : Math.max(0, total - on);
  return {
    shape: "line",
    points: line,
    method,
    parts: partsOf(shares, named),
    gap: gapLength(line, lines.map((way) => way.points)),
    leftOut: left,
    places,
    notes,
  };
}

/** An area from closed ways or a relation's outer ways: its largest outline. */
export function areaFromWays(
  ways: OsmWay[],
  {
    method,
    id,
    tags,
    named,
    kind = "area",
  }: {
    method: DrawingMethod;
    id: string;
    tags: OsmTags;
    named: boolean;
    kind?: DrawingPart["kind"];
  },
): Drawing | { error: string } {
  const rings = ringsOf(ways);
  if (!rings.length) return { error: `${id} has no closed outline` };
  const sizes = rings.map(ringArea);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const notes: string[] = [];
  if (rings.length > 1)
    notes.push(
      `Har ${rings.length} deler; den største er tatt med (${Math.round((sizes[0] / total) * 100)} % av arealet)`,
    );
  return {
    shape: "area",
    points: simplifyRing(rings[0]),
    method,
    parts: [
      {
        kind,
        names: namesOf(tags).slice(0, 2),
        refs: [],
        size: sizes[0],
        ids: [id],
        named,
      },
      // The parts left out, so the share kept shows.
      ...(rings.length > 1
        ? [{ kind, names: [], refs: [], size: total - sizes[0], ids: [], named: false }]
        : []),
    ],
    gap: 0,
    leftOut: 0,
    places: [],
    notes,
  };
}

/** How much a way costs to travel per metre, by how well it fits what's asked. */
function wayCost(
  tags: OsmTags,
  kind: LineKind,
  {
    name,
    ref,
    prefer,
  }: { name?: string; ref?: string; prefer: Lifecycle[] },
): number {
  const way = classifyWay(tags, kind);
  if (!way || !wayFits(kind, way)) return Infinity;
  let cost = 1;
  if (way.kind === "road") cost *= [4, 2, 1.25, 1][way.rank] * (kind === "cycle" ? 2 : 1);
  else if (way.kind === "cycle") cost *= way.rank >= 2 ? 1 : 1.3;
  else cost *= way.rank >= 3 ? 1 : way.rank === 2 ? 1.5 : 4;
  // Removed track is gone, so a route takes it only where nothing else runs.
  if (!prefer.includes(way.lifecycle))
    cost *= way.lifecycle === "abandoned" ? 20 : way.lifecycle === "disused" ? 6 : 1.6;
  if ((name || ref) && wayMatches(tags, { name, ref })) cost *= 0.3;
  return cost;
}

/** The phases' lifecycles a route keeps to first, by where the project is. */
export function preferredLifecycles(phase: Status | "shelved" | undefined): Lifecycle[] {
  if (phase === "completed") return ["built"];
  if (phase === "construction") return ["construction", "built"];
  if (phase === "proposed" || phase === "planned" || phase === "shelved")
    return ["proposed", "construction", "built"];
  return ["built", "construction"];
}

/** How far a place may lie from the network it's routed on, in metres. */
const snapReach: Record<LineKind, number> = {
  rail: 1500,
  metro: 800,
  tram: 600,
  road: 800,
  cycle: 400,
  power: 1000,
  any: 1000,
};

/**
 * A route along the network: through `stops` in order, along ways of the
 * kind, costed so it keeps to ways of the name or number asked for, and to
 * ways as far along as the project is. Carriageways and tracks beside the
 * route that carry its names or numbers pull it to their middle.
 */
export function routeAlong(
  ways: OsmWay[],
  stops: FoundPlace[],
  {
    kind,
    name,
    ref,
    prefer,
    named,
  }: {
    kind: LineKind;
    name?: string;
    ref?: string;
    prefer: Lifecycle[];
    named: (tags: OsmTags) => boolean;
  },
): Drawing | { error: string } {
  const at = new Map<number, Point>();
  const edges = new Map<number, { to: number; cost: number; length: number; way: number }[]>();
  // Nodes on ways as far along as the project, which stops snap to first.
  const current = new Set<number>();
  ways.forEach((way, index) => {
    const cost = wayCost(way.tags, kind, { name, ref, prefer });
    if (!Number.isFinite(cost) || way.nodes.length !== way.points.length) return;
    const lifecycle = classifyWay(way.tags, kind)?.lifecycle;
    const isCurrent = lifecycle !== undefined && prefer.includes(lifecycle);
    for (let i = 0; i < way.nodes.length; i++) {
      at.set(way.nodes[i], way.points[i]);
      if (isCurrent) current.add(way.nodes[i]);
      if (!i) continue;
      const length = distance(way.points[i - 1], way.points[i]);
      const a = way.nodes[i - 1];
      const b = way.nodes[i];
      (edges.get(a) ?? edges.set(a, []).get(a)!).push({ to: b, cost: length * cost, length, way: index });
      (edges.get(b) ?? edges.set(b, []).get(b)!).push({ to: a, cost: length * cost, length, way: index });
    }
  });
  if (!edges.size) return { error: `No ${kind === "any" ? "" : `${kind} `}ways there in OSM` };
  // Each stop at the network's nearest node, of a way that fits: one as far
  // along as the project when in reach, so a station beside an old stub of
  // removed track starts on the line in use.
  const reach = snapReach[kind];
  const snapped: number[] = [];
  const notes: string[] = [];
  const nearest = (point: Point, nodes: Iterable<number>) => {
    let node = -1;
    let away = Infinity;
    for (const candidate of nodes) {
      const d = distance(point, at.get(candidate)!);
      if (d < away) {
        node = candidate;
        away = d;
      }
    }
    return { node, away };
  };
  for (const stop of stops) {
    const inUse = nearest(stop.point, current);
    const { node: best, away: bestDistance } = inUse.away <= reach ? inUse : nearest(stop.point, edges.keys());
    if (best < 0 || bestDistance > reach)
      return {
        error: `«${stop.asked}» (${stop.found}) is ${formatLength(bestDistance)} from the nearest ${kind} way; name a place on the line`,
      };
    if (bestDistance > reach / 3)
      notes.push(`«${stop.asked}» ligger ${formatLength(bestDistance)} fra nærmeste ${kind}-linje`);
    snapped.push(best);
  }
  const route: number[] = [snapped[0]];
  const usedLength = new Map<number, number>();
  for (let leg = 1; leg < snapped.length; leg++) {
    const start = snapped[leg - 1];
    const goal = snapped[leg];
    if (start === goal) continue;
    const cost = new Map<number, number>([[start, 0]]);
    const previous = new Map<number, { node: number; edge: { length: number; way: number } }>();
    const heap = new MinHeap();
    heap.push(start, 0);
    const done = new Set<number>();
    while (heap.size) {
      const [node, spent] = heap.pop();
      if (done.has(node)) continue;
      done.add(node);
      if (node === goal) break;
      for (const edge of edges.get(node) ?? []) {
        const next = spent + edge.cost;
        if (next < (cost.get(edge.to) ?? Infinity)) {
          cost.set(edge.to, next);
          previous.set(edge.to, { node, edge });
          heap.push(edge.to, next);
        }
      }
    }
    if (!done.has(goal))
      return {
        error: `No ${kind} route from «${stops[leg - 1].asked}» to «${stops[leg].asked}» along OSM's ways; are they on the same line?`,
      };
    const legNodes: number[] = [];
    for (let node = goal; node !== start; ) {
      const step = previous.get(node)!;
      legNodes.push(node);
      usedLength.set(step.edge.way, (usedLength.get(step.edge.way) ?? 0) + step.edge.length);
      node = step.node;
    }
    route.push(...legNodes.reverse());
  }
  let line = route.map((node) => at.get(node)!);
  if (line.length < 2) return { error: "The places are one spot on the network" };
  const used = [...usedLength].map(([index, on]) => ({ way: ways[index], on }));
  // To the middle of the carriageways or tracks of the same names or numbers.
  const keys = new Set(used.flatMap(({ way }) => [...namesOf(way.tags).map(foldName), ...refsOf(way.tags)]));
  const usedIds = new Set(used.map(({ way }) => way.id));
  const beside = ways.filter((way) => {
    if (usedIds.has(way.id)) return true;
    const fits = classifyWay(way.tags, kind);
    return (
      wayFits(kind, fits) &&
      [...namesOf(way.tags).map(foldName), ...refsOf(way.tags)].some((key) => keys.has(key))
    );
  });
  line = centreOn(line, trackChains(beside));
  let tolerance = 3;
  let simplified = simplify(line, tolerance);
  while (simplified.length > 400) simplified = simplify(line, (tolerance *= 1.5));
  return {
    shape: "line",
    points: simplified.map(round),
    method: "follow",
    parts: partsOf(used, (tags) => ((name || ref) ? wayMatches(tags, { name, ref }) : false) || named(tags)),
    gap: 0,
    leftOut: 0,
    places: stops,
    notes,
  };
}

/** A sketch: straight between the places, for a moderator to draw properly. */
export function sketchLine(stops: FoundPlace[]): Drawing {
  const points = stops.map((stop) => round(stop.point));
  return {
    shape: "line",
    points,
    method: "sketch",
    parts: [{ kind: "sketch", names: [], refs: [], size: pathLength(points), ids: [], named: false }],
    gap: pathLength(points),
    leftOut: 0,
    places: stops,
    notes: ["Rett strek mellom stedene: en skisse"],
  };
}

/** A binary min-heap of nodes by cost. */
class MinHeap {
  private nodes: number[] = [];
  private costs: number[] = [];
  get size() {
    return this.nodes.length;
  }
  push(node: number, cost: number) {
    let i = this.nodes.length;
    this.nodes.push(node);
    this.costs.push(cost);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.costs[parent] <= cost) break;
      this.nodes[i] = this.nodes[parent];
      this.costs[i] = this.costs[parent];
      i = parent;
    }
    this.nodes[i] = node;
    this.costs[i] = cost;
  }
  pop(): [number, number] {
    const top: [number, number] = [this.nodes[0], this.costs[0]];
    const node = this.nodes.pop()!;
    const cost = this.costs.pop()!;
    if (this.nodes.length) {
      let i = 0;
      for (;;) {
        let child = i * 2 + 1;
        if (child >= this.nodes.length) break;
        if (child + 1 < this.nodes.length && this.costs[child + 1] < this.costs[child]) child++;
        if (this.costs[child] >= cost) break;
        this.nodes[i] = this.nodes[child];
        this.costs[i] = this.costs[child];
        i = child;
      }
      this.nodes[i] = node;
      this.costs[i] = cost;
    }
    return top;
  }
}

// ------------------------------------------------------------ assessment

export type Grade = "sure" | "likely" | "rough";
export const gradeOrder: Grade[] = ["sure", "likely", "rough"];
const worse = (a: Grade, b: Grade) => (gradeOrder.indexOf(a) >= gradeOrder.indexOf(b) ? a : b);

/** Something that keeps a drawing from being sure (or even likely), in Norwegian for the moderator. */
export type DrawingIssue = { cap: Exclude<Grade, "sure">; text: string };

/** What the assessment knows of the project. */
export type DrawingFacts = {
  title: string;
  partOf?: string;
  categories: readonly string[];
  /** `city` as the research gives it: a city, or a county. */
  city: string;
  phase?: Status | "shelved";
  /** Projects on Planfri it lies along that the agent has looked at: others than it. */
  distinct?: readonly string[];
};

/** A project on Planfri, for overlaps. */
export type ExistingProject = {
  id: string;
  title: string;
  categories: readonly string[];
  geometry: Point[];
  geometryType: "line" | "area";
};

/** The municipality and county of spots along the drawing (Kartverket), when known. */
export type Region = { municipality: string; county: string };

export type Overlap = {
  id: string;
  title: string;
  /** How much of the one lies along the other, whichever it is most of. */
  share: number;
  /**
   * How much of each lies along the other, whichever it is least of: high
   * when they're the same stretch or site, low for a tunnel on a long line.
   */
  both: number;
};

/** From how much of both lying together two drawings may be one project, sent twice. */
const sameSpot = 0.5;
/** The projects a new one may be a copy of: along the same stretch or site, and not said to be others. */
export const mayBeSame = (overlaps: readonly Overlap[], distinct: readonly string[] = []) =>
  overlaps.filter((overlap) => overlap.both >= sameSpot && !distinct.includes(overlap.id));

export type DrawingAssessment = {
  grade: Grade;
  issues: DrawingIssue[];
  overlaps: Overlap[];
  /** "22,4 km", "4 200 m²". */
  size: string;
};

const cities = ["Oslo", "Bergen", "Trondheim", "Stavanger"];

/** Categories that are drawn as lines, and those drawn as areas; the rest go either way. */
const lineCategories: Category[] = ["Vei", "Jernbane", "T-bane", "Sporvei", "Sykkel og gange", "Strømnett"];
const areaCategories: Category[] = [
  districtCategory,
  "Bolig",
  "Næring",
  "Byrom og park",
  "Skole",
  "Helse",
  "Kultur og idrett",
  "Forvaltning",
  "Kraftproduksjon",
  "Fjernvarme",
];

/** Which projects count as the same kind, for overlaps: sharing a subcategory, or both plain. */
function sameFamily(a: readonly string[], b: readonly string[]) {
  const subs = (list: readonly string[]) =>
    list.filter((category) => !["Samferdsel", "Byutvikling", "Annet"].includes(category));
  const [sa, sb] = [subs(a), subs(b)];
  if (!sa.length || !sb.length) return true;
  return sa.some((category) => sb.includes(category));
}

/** The projects on Planfri that a drawing lies over, most first. */
export function overlapsOf(
  shape: Drawing["shape"],
  points: Point[],
  categories: readonly string[],
  existing: ExistingProject[],
  except?: string,
): Overlap[] {
  const found: Overlap[] = [];
  if (!points.length) return found;
  const box = bounds(points);
  for (const other of existing) {
    if (other.id === except || !other.geometry.length || !sameFamily(categories, other.categories)) continue;
    const near = bounds(other.geometry);
    const pad = 0.01;
    if (near.south > box.north + pad || near.north < box.south - pad || near.west > box.east + pad * 2 || near.east < box.west - pad * 2)
      continue;
    let [share, both] = [0, 0];
    if (shape === "line" && other.geometryType === "line" && other.geometry.length > 1) {
      // Either way round: a stretch of a longer project, or one holding a shorter.
      const mine = coveredShare(points, [other.geometry], 150);
      const theirs = coveredShare(other.geometry, [points], 150);
      share = Math.max(mine, theirs * Math.min(1, pathLength(other.geometry) / Math.max(1, pathLength(points))));
      both = Math.min(mine, theirs);
    } else if (shape !== "line" && other.geometryType === "area") {
      const mine = shape === "dot" ? points[0] : centroid(points);
      const theirs = other.geometry.length === 1 ? other.geometry[0] : centroid(other.geometry);
      if (other.geometry.length === 1 || shape === "dot")
        share = both = distance(mine, theirs) < 60 ? 1 : 0;
      else if (insidePolygon(mine, other.geometry) || insidePolygon(theirs, points)) {
        const [a, b] = [ringArea(points), ringArea(other.geometry)];
        share = 1;
        both = Math.min(a, b) / Math.max(a, b, 1);
      }
    } else if (shape === "line" && other.geometryType === "area" && other.geometry.length > 2) {
      const sampled = samples(points, Math.max(20, pathLength(points) / 40));
      share = sampled.filter((p) => insidePolygon(p, other.geometry)).length / sampled.length;
      // A district holding a street is no copy of it.
      if (other.categories.includes(districtCategory)) share = 0;
    }
    if (share >= 0.3) found.push({ id: other.id, title: other.title, share, both });
  }
  return found.sort((a, b) => b.share - a.share);
}

function bounds(points: Point[]) {
  let [south, west, north, east] = [90, 180, -90, -180];
  for (const [lat, lng] of points) {
    south = Math.min(south, lat);
    north = Math.max(north, lat);
    west = Math.min(west, lng);
    east = Math.max(east, lng);
  }
  return { south, west, north, east };
}

/** The spots whose place is checked: a line's ends and middle, an area's middle. */
export function regionSpots(drawing: Pick<Drawing, "shape" | "points">): Point[] {
  const { points } = drawing;
  if (!points.length) return [];
  if (drawing.shape === "line") return [points[0], lineMidpoint(points), points.at(-1)!];
  return [drawing.shape === "dot" ? points[0] : centroid(points)];
}

/** "22,4 km", or an area's "4 200 m²" / "1,3 km²". */
export function drawingSize(drawing: Pick<Drawing, "shape" | "points">) {
  if (drawing.shape === "line") return formatLength(pathLength(drawing.points));
  if (drawing.shape === "dot") return "punkt";
  const area = ringArea(drawing.points);
  return area >= 1_000_000
    ? `${(area / 1_000_000).toLocaleString("nb-NO", { maximumFractionDigits: 1 })} km²`
    : `${(Math.round(area / 10) * 10).toLocaleString("nb-NO")} m²`;
}

const percent = (share: number) => `${Math.round(share * 100)} %`;
const lifecycleNames: Record<Lifecycle, string> = {
  built: "i bruk",
  construction: "under bygging",
  proposed: "foreslått",
  disused: "nedlagt",
  abandoned: "fjernet",
};
const kindNames: Record<DrawingPart["kind"], string> = {
  rail: "jernbane",
  metro: "T-bane",
  tram: "trikk/bybane",
  road: "vei",
  cycle: "sykkel- og gangvei",
  power: "kraftlinje",
  other: "annet",
  area: "område",
  building: "bygning",
  plot: "eiendom",
  address: "adresse",
  sketch: "skisse",
  plan: "plantegning",
  map: "tegnet på kartet",
  layer: "kartlag",
};

/**
 * How far a drawing can be trusted (see the module's comment), with what
 * keeps it from sure. `regions` are where its spots lie (Kartverket's
 * municipalities), when the script could look them up.
 */
export function assessDrawing(
  drawing: Drawing,
  facts: DrawingFacts,
  existing: ExistingProject[],
  regions?: Region[],
  except?: string,
): DrawingAssessment {
  const issues: DrawingIssue[] = [];
  const cap = (grade: Exclude<Grade, "sure">, text: string) => issues.push({ cap: grade, text });
  const { shape, points, parts } = drawing;
  const size = drawingSize(drawing);

  // Shape and size.
  if (!points.some((point) => inNorway(point))) cap("rough", "Tegningen ligger utenfor Norge");
  else if (!points.every((point) => inNorway(point))) cap("likely", "Tegningen går ut av Norge");
  if (shape === "line") {
    const length = pathLength(points);
    if (points.length < 2 || length < 20) cap("rough", "Linjen er for kort til å være en trasé");
    else if (length < 100) cap("likely", `Linjen er bare ${size}`);
    if (length > 1_200_000) cap("rough", `Linjen er ${size}: for lang`);
    if (drawing.gap > Math.max(1000, length * 0.1))
      cap("rough", `${formatLength(drawing.gap)} av linjen går ikke langs noe i OpenStreetMap`);
    else if (drawing.gap > 150)
      cap("likely", `Linjen hopper over ${formatLength(drawing.gap)} uten vei eller spor under seg`);
    const given = drawing.leftOut + parts.reduce((sum, part) => sum + part.size, 0);
    if (drawing.leftOut > given * 0.25 && drawing.leftOut > 300)
      cap("likely", `Linjen lar ${formatLength(drawing.leftOut)} av de valgte veiene ligge (grener eller biter for seg); sjekk at riktig del er tatt med`);
  } else if (shape === "area") {
    const area = ringArea(points);
    if (points.length < 3 || area < 20) cap("rough", "Området er for lite til å være et område");
    else if (area < 50) cap("likely", `Området er bare ${size}`);
    if (area > 300_000_000) cap("likely", `Området er ${size}: svært stort`);
    if (selfIntersects(points)) cap("rough", "Omrisset krysser seg selv");
    const whole = parts.reduce((sum, part) => sum + part.size, 0);
    if (parts[0] && parts[0].size < whole * 0.85)
      cap("likely", "Bare en del av området er tatt med; resten består av andre deler");
  }

  // How it was made.
  if (drawing.method === "sketch") cap("rough", "En skisse mellom stedene, ikke langs vei eller spor");
  if (drawing.method === "plan") {
    const onPlan = parts.some((part) => part.kind === "plan");
    if (drawing.misfit !== undefined && drawing.misfit > 250)
      cap("rough", `Plantegningen passer dårlig på kartet (avvik opptil ${formatLength(drawing.misfit)})`);
    else
      cap(
        "likely",
        onPlan
          ? "Tegnet etter en plantegning lagt på kartet, ikke fra OpenStreetMap"
          : "Tegnet på kartet etter kildene, ikke fra OpenStreetMap",
      );
  }
  if ((drawing.method === "layer" || drawing.method === "nvdb") && !parts.some((part) => part.named))
    cap("likely", "Kartlaget bærer ikke prosjektets navn: sjekk at det er riktig objekt");

  // What it runs on, against what the project is.
  const lineParts = parts.filter(
    (part) => !["sketch", "plan", "map", "layer"].includes(part.kind) && part.lifecycle !== undefined && shape === "line",
  );
  const onWays = lineParts.reduce((sum, part) => sum + part.size, 0);
  if (shape === "line" && onWays > 0) {
    const kind = kindFor(facts.categories);
    if (kind !== "any") {
      const fitting = lineParts
        .filter((part) => kindsOf[kind].includes(part.kind as WayKind))
        .reduce((sum, part) => sum + part.size, 0);
      if (fitting < onWays * 0.9)
        cap("likely", `Bare ${percent(fitting / onWays)} går langs ${kindNames[kind as WayKind]}, som kategorien sier`);
    }
    const share = (keep: (part: DrawingPart) => boolean) =>
      lineParts.filter(keep).reduce((sum, part) => sum + part.size, 0) / onWays;
    if (facts.phase === "completed") {
      const done = share((part) => part.lifecycle !== "construction" && part.lifecycle !== "proposed");
      if (done < 0.8)
        cap("likely", `OpenStreetMap har ${percent(1 - done)} som ikke ferdig, men prosjektet er ferdigstilt`);
    } else if (facts.phase === "construction") {
      const real = share((part) => part.lifecycle === "construction" || part.lifecycle === "built");
      if (real < 0.9) cap("likely", `OpenStreetMap har ${percent(1 - real)} bare som foreslått, men prosjektet er under bygging`);
    }
    // Borne out by its name or number, or by routing between the ends its title names.
    const named = share((part) => part.named);
    const endsNamed = drawing.method === "follow" && titleEnds(facts.title, drawing.places);
    if (named < 0.6 && !endsNamed)
      cap(
        "likely",
        named > 0
          ? `Bare ${percent(named)} går langs veier med prosjektets navn eller nummer`
          : "Ingen del bærer prosjektets navn eller nummer i OpenStreetMap",
      );
  }
  if (shape === "area" && drawing.method === "osm" && !parts[0]?.named)
    cap("likely", "Området i OpenStreetMap har ikke prosjektets navn");
  if (drawing.method === "plot" && parts.length > 1 && parts[0].size < parts.reduce((sum, part) => sum + part.size, 0) * 0.85)
    cap("likely", "Eiendommene henger ikke sammen; bare den største er tatt med");

  // Drawn as the project's kind is.
  const categories = facts.categories as readonly Category[];
  if (shape === "line" && !categories.some((c) => lineCategories.includes(c)) && categories.some((c) => areaCategories.includes(c)))
    cap("likely", "Kategorien tegnes vanligvis som et område, ikke en linje");
  if (shape === "area" && categories.some((c) => lineCategories.includes(c)) && !categories.some((c) => areaCategories.includes(c)))
    cap("likely", "Kategorien tegnes vanligvis som en trasé, ikke et område");

  // Where its place says.
  const spots = regionSpots(drawing);
  if (facts.city && spots.length) {
    const inside = regions?.length
      ? regions.some((region) =>
          cities.includes(facts.city)
            ? region.municipality === facts.city
            : region.county === facts.city,
        )
      : true;
    if (!inside)
      cap(
        "likely",
        `Tegningen ligger i ${[...new Set(regions!.map((region) => cities.includes(facts.city) ? region.municipality : region.county))].join(" og ")}, ikke ${facts.city}`,
      );
  }

  // Not a project Planfri has; one there already is itself, whatever it lies along.
  const overlaps = overlapsOf(shape, points, facts.categories, existing, except);
  for (const overlap of except ? [] : mayBeSame(overlaps, facts.distinct).slice(0, 2))
    cap("likely", `Ligger over «${overlap.title}» (${overlap.id}), ${percent(overlap.share)}`);

  const grade = issues.reduce<Grade>((grade, issue) => worse(grade, issue.cap), "sure");
  return { grade, issues, overlaps, size };
}

/** Whether the first and last places are the ends the title names ("Lysaker – Ramstadsletta"). */
export function titleEnds(title: string, places: FoundPlace[]) {
  if (places.length < 2) return false;
  const ends = title.split(titleDash).map(foldName).filter(Boolean);
  if (ends.length < 2) return false;
  const [first, last] = [ends[0], ends.at(-1)!];
  const names = (place: FoundPlace) =>
    [place.asked, place.found].map((name) => foldName(name.split(",")[0]));
  const fits = (place: FoundPlace, end: string) =>
    names(place).some((name) => {
      if (!name) return false;
      const word = end.split(" ").at(-1)!;
      return end.endsWith(name) || name.startsWith(word) || nearlySame(name.split(" ")[0], word);
    });
  const a = places[0];
  const b = places.at(-1)!;
  return (fits(a, first) && fits(b, last)) || (fits(a, last) && fits(b, first));
}

/** How the drawing was made, in a line for the moderator: "Fra OpenStreetMap: Follobanen (jernbane, i bruk), 22,4 km". */
export function drawingSummary(drawing: Drawing, size = drawingSize(drawing)) {
  const main = drawing.parts.filter((part) => part.size > 0 && part.kind !== "sketch").slice(0, 3);
  const described = main
    .map((part) => {
      const name = part.names[0] ?? part.refs[0]?.toUpperCase();
      const what = [kindNames[part.kind], part.lifecycle && part.lifecycle !== "built" ? lifecycleNames[part.lifecycle] : ""]
        .filter(Boolean)
        .join(", ");
      return name ? `${name} (${what})` : what;
    })
    .filter((text, index, all) => all.indexOf(text) === index)
    .join(", ");
  switch (drawing.method) {
    case "osm":
    case "name":
      return `Fra OpenStreetMap: ${described || "elementene"}, ${size}`;
    case "follow": {
      const names = drawing.places.map((place) => place.found);
      const via = names.length > 2 ? ` via ${names.slice(1, -1).join(", ")}` : "";
      return `Langs OpenStreetMap fra ${names[0]}${via} til ${names.at(-1)}: ${described}, ${size}`;
    }
    case "sketch":
      return `Skisse mellom ${drawing.places.map((place) => place.found).join(", ")}, ${size}`;
    case "building":
      return `Bygningen på ${drawing.places[0]?.found ?? "adressen"} i OpenStreetMap, ${size}`;
    case "plot":
      return drawing.places.length > 1
        ? `Eiendommene ${drawing.places.map((place) => place.found).join(", ")} (Kartverket), ${size}`
        : `Eiendommen ${drawing.places[0]?.found ?? "på adressen"} (Kartverket), ${size}`;
    case "plan":
      return `${drawing.notes[0] ?? "Tegnet etter en plantegning"}, ${size}`;
    case "layer":
      return `Fra kartlaget ${drawing.parts[0]?.names.join(", ") || "(uten navn)"}, ${size}`;
    case "nvdb":
      return `Fra NVDB (Veganlegg ${drawing.parts[0]?.ids[0] ?? ""}): ${drawing.parts[0]?.names[0] ?? ""}, ${size}`;
    case "dot":
      return `Punkt på ${drawing.places[0]?.found ?? "stedet"}`;
  }
}

// ------------------------------------------------------- the server's part

/**
 * What keeps an agent's drawing from being published, found without the
 * network: a shape that can't be drawn, nowhere near Norway or the place
 * the project says, or (a new project) where one Planfri has lies, unless
 * the agent has looked at that one and says it's another (`distinct`).
 * Each is something to put right. Empty when it may stand; how exact it is
 * isn't asked.
 */
export function drawingProblems(
  project: {
    id?: string;
    title: string;
    categories: readonly string[];
    city: string;
    geometry: Point[];
    geometryType: "line" | "area";
  },
  existing: ExistingProject[],
  placesOf: (point: Point) => string[],
  { change = false, distinct }: { change?: boolean; distinct?: readonly string[] } = {},
): string[] {
  const problems: string[] = [];
  const { geometry, geometryType } = project;
  const shape = geometryType === "area" && geometry.length === 1 ? "dot" : geometryType;
  if (!geometry.length) return ["Prosjektet har ingen tegning"];
  // A cable abroad, or a bridge to Sweden, only begins here.
  if (!geometry.some((point) => inNorway(point))) problems.push("Tegningen ligger utenfor Norge");
  if (shape === "line" && (geometry.length < 2 || pathLength(geometry) < 20))
    problems.push("Linjen er for kort");
  if (shape === "area" && (geometry.length < 3 || ringArea(geometry) < 20 || selfIntersects(geometry)))
    problems.push("Området er ikke et gyldig omriss");
  // Anywhere along it will do: a long line is listed in one place of several. At sea it's in none.
  const spots =
    shape === "line" && geometry.length > 1
      ? samples(geometry, Math.max(100, pathLength(geometry) / 40))
      : regionSpots({ shape, points: geometry });
  const places = new Set(spots.flatMap(placesOf));
  if (project.city && places.size && !places.has(project.city))
    problems.push(`Tegningen ligger ikke i ${project.city}, men i ${[...places].join(", ")}`);
  if (!change)
    for (const overlap of mayBeSame(overlapsOf(shape, geometry, project.categories, existing, project.id), distinct))
      problems.push(`Ligger der «${overlap.title}» (${overlap.id}) gjør: er det samme prosjekt?`);
  return problems;
}
