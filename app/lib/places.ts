import type { Point } from "./data";
import { countyShapes, kommuneShapes } from "./place-shapes";

/**
 * Where things are in Norway, on four levels, each inside the one above:
 *
 *   region  Østlandet …  a part of the country (SSB's landsdeler): its counties
 *   county  Akershus …   a fylke
 *   area    Oslo …       a city and the kommuner around it, one place on the map
 *   city    Bærum …      a kommune
 *
 * A point's places come from the outlines of the counties and kommuner it
 * lies in (Kartverket's, simplified: `place-shapes.ts`), never from the
 * names a project carries: a project is listed, filtered and grouped on the
 * map by where it is drawn. The rest is set by hand: where a city's name
 * stands, how a place is framed, which kommuner make up an area, and each
 * region's core.
 *
 * The site's lists (the "Sted" menu, search, `/sted/…` pages) offer cities
 * and counties; areas and regions are for the map's groups alone.
 */

/** South, west, north and east edges in degrees. */
export type Extent = [number, number, number, number];
/** A place the site lists: a county or a city. */
export type Place = {
  name: string;
  kind: "county" | "city";
  /** How it's framed when picked. */
  extent: Extent;
  /** A city's county; none for Oslo, which is its own. */
  county?: string;
};

// Counties since 2024, framed by their outer corners. Oslo is both a county
// and a city, so it is listed once, as a city.
const counties: Record<string, Extent> = {
  Akershus: [59.45, 10.3, 60.55, 11.95],
  Østfold: [58.85, 10.55, 59.8, 11.85],
  Buskerud: [59.4, 7.45, 60.95, 10.65],
  Vestfold: [58.9, 9.75, 59.7, 10.65],
  Telemark: [58.75, 7.1, 60.2, 9.95],
  Agder: [57.95, 6.15, 59.7, 9.3],
  Rogaland: [58.3, 4.85, 59.85, 7.2],
  Vestland: [59.45, 4.5, 62.4, 8.35],
  "Møre og Romsdal": [61.95, 5.0, 63.6, 9.5],
  Trøndelag: [62.25, 8.3, 65.5, 14.35],
  Innlandet: [60.1, 7.3, 62.7, 12.9],
  Nordland: [64.95, 10.55, 69.35, 18.2],
  Troms: [68.35, 15.55, 70.3, 22.9],
  Finnmark: [68.55, 20.6, 71.2, 31.2],
};

/**
 * Cities: the kommune each is (its own name unless given), the centre its
 * name stands at on the map, and the reach of its built-up area in
 * kilometres, framed when it's picked.
 */
const cities: { name: string; at: Point; km: number; county: string; kommune?: string }[] = [
  { name: "Oslo", at: [59.93, 10.75], km: 13, county: "" },
  { name: "Bergen", at: [60.37, 5.33], km: 13, county: "Vestland" },
  { name: "Trondheim", at: [63.41, 10.4], km: 10, county: "Trøndelag" },
  { name: "Stavanger", at: [58.95, 5.72], km: 7, county: "Rogaland" },
  { name: "Sandnes", at: [58.85, 5.74], km: 6, county: "Rogaland" },
  { name: "Kristiansand", at: [58.15, 8.0], km: 8, county: "Agder" },
  { name: "Arendal", at: [58.46, 8.77], km: 6, county: "Agder" },
  { name: "Drammen", at: [59.74, 10.2], km: 7, county: "Buskerud" },
  { name: "Kongsberg", at: [59.67, 9.65], km: 5, county: "Buskerud" },
  { name: "Bærum", at: [59.9, 10.53], km: 7, county: "Akershus" },
  { name: "Asker", at: [59.83, 10.43], km: 6, county: "Akershus" },
  { name: "Lillestrøm", at: [59.96, 11.05], km: 6, county: "Akershus" },
  { name: "Fredrikstad", at: [59.22, 10.94], km: 7, county: "Østfold" },
  { name: "Sarpsborg", at: [59.28, 11.11], km: 6, county: "Østfold" },
  { name: "Moss", at: [59.43, 10.66], km: 5, county: "Østfold" },
  { name: "Halden", at: [59.12, 11.39], km: 5, county: "Østfold" },
  { name: "Tønsberg", at: [59.27, 10.41], km: 5, county: "Vestfold" },
  { name: "Sandefjord", at: [59.13, 10.22], km: 5, county: "Vestfold" },
  { name: "Larvik", at: [59.05, 10.03], km: 5, county: "Vestfold" },
  { name: "Skien", at: [59.21, 9.6], km: 5, county: "Telemark" },
  { name: "Porsgrunn", at: [59.14, 9.66], km: 5, county: "Telemark" },
  { name: "Haugesund", at: [59.41, 5.27], km: 5, county: "Rogaland" },
  { name: "Ålesund", at: [62.47, 6.2], km: 7, county: "Møre og Romsdal" },
  { name: "Molde", at: [62.74, 7.16], km: 5, county: "Møre og Romsdal" },
  { name: "Kristiansund", at: [63.11, 7.73], km: 4, county: "Møre og Romsdal" },
  { name: "Hamar", at: [60.79, 11.07], km: 5, county: "Innlandet" },
  { name: "Lillehammer", at: [61.12, 10.47], km: 5, county: "Innlandet" },
  { name: "Gjøvik", at: [60.8, 10.69], km: 5, county: "Innlandet" },
  { name: "Steinkjer", at: [64.01, 11.5], km: 4, county: "Trøndelag" },
  { name: "Bodø", at: [67.28, 14.4], km: 6, county: "Nordland" },
  { name: "Mo i Rana", at: [66.31, 14.14], km: 5, county: "Nordland", kommune: "Rana" },
  { name: "Narvik", at: [68.44, 17.43], km: 5, county: "Nordland" },
  { name: "Harstad", at: [68.8, 16.54], km: 5, county: "Troms" },
  { name: "Tromsø", at: [69.67, 18.95], km: 8, county: "Troms" },
  { name: "Alta", at: [69.97, 23.27], km: 6, county: "Finnmark" },
  { name: "Hammerfest", at: [70.66, 23.68], km: 4, county: "Finnmark" },
  { name: "Kirkenes", at: [69.73, 30.05], km: 4, county: "Finnmark", kommune: "Sør-Varanger" },
];

/**
 * Areas: a city and the kommuner around it that people count as part of it
 * ("Oslo" of Bærum and Lillestrøm too), named for the city, framed as
 * given. On the map, the city's pill grows into its area's before its
 * county's.
 */
const areas: { name: string; extent: Extent; kommuner: string[] }[] = [
  {
    name: "Oslo",
    extent: [59.62, 10.28, 60.1, 11.15],
    kommuner: ["Oslo", "Bærum", "Asker", "Lillestrøm", "Lørenskog", "Rælingen", "Nittedal", "Nordre Follo", "Nesodden"],
  },
  { name: "Bergen", extent: [60.12, 4.9, 60.6, 5.65], kommuner: ["Bergen", "Askøy", "Øygarden", "Bjørnafjorden", "Alver"] },
  { name: "Trondheim", extent: [63.25, 10.0, 63.55, 10.75], kommuner: ["Trondheim", "Malvik", "Melhus"] },
  { name: "Stavanger", extent: [58.7, 5.5, 59.05, 5.95], kommuner: ["Stavanger", "Sandnes", "Sola", "Randaberg"] },
  { name: "Skien", extent: [59.0, 9.45, 59.3, 9.85], kommuner: ["Skien", "Porsgrunn"] },
  { name: "Fredrikstad", extent: [59.1, 10.8, 59.4, 11.25], kommuner: ["Fredrikstad", "Sarpsborg"] },
];

/**
 * Regions, and the core of each: where most of its projects lie and will,
 * framed when its pill on the map is pressed (Østlandet from Lillehammer
 * to Halden, not out to Lom). Set by hand, so the view stays the same as
 * projects come and go. A county alone in its region shares its core; one
 * with a core of its own is in `countyCores`; the rest are framed by all
 * their projects.
 */
const regions: { name: string; counties: string[]; core: Extent }[] = [
  {
    name: "Østlandet",
    counties: ["Oslo", "Akershus", "Østfold", "Buskerud", "Vestfold", "Telemark", "Innlandet"],
    // Lillehammer to Halden, Skien to Kongsvinger.
    core: [59.0, 9.45, 61.15, 11.45],
  },
  // Mandal to Risør.
  { name: "Sørlandet", counties: ["Agder"], core: [57.95, 7.3, 58.8, 9.25] },
  // Stavanger to Molde.
  { name: "Vestlandet", counties: ["Rogaland", "Vestland", "Møre og Romsdal"], core: [58.7, 4.8, 62.8, 7.5] },
  // Trondheim to Steinkjer.
  { name: "Trøndelag", counties: ["Trøndelag"], core: [63.0, 9.6, 64.1, 11.6] },
  // Bodø to Tromsø.
  { name: "Nord-Norge", counties: ["Nordland", "Troms", "Finnmark"], core: [66.1, 13.2, 70.0, 19.5] },
];
const countyCores: Record<string, Extent> = {
  // Around Mjøsa, out to Kongsvinger.
  Innlandet: [60.1, 9.9, 61.2, 12.2],
};

/** The cities first in the place menus, largest first; the rest follow A–Å. */
export const mainCities = ["Oslo", "Bergen", "Trondheim", "Stavanger"];

/** Every kommune and county with an outline, for `scripts/place-shapes.ts`. */
export const outlined = {
  kommuner: [...new Set([...cities.map((city) => city.kommune ?? city.name), ...areas.flatMap((area) => area.kommuner)])],
  counties: [...Object.keys(counties), "Oslo"],
};

function around([lat, lng]: Point, km: number): Extent {
  const dLat = km / 111;
  const dLng = km / (111 * Math.cos((lat * Math.PI) / 180));
  return [lat - dLat, lng - dLng, lat + dLat, lng + dLng];
}

export const places: Place[] = [
  ...Object.entries(counties).map(([name, extent]): Place => ({ name, kind: "county", extent })),
  ...cities.map(
    ({ name, at, km, county }): Place => ({ name, kind: "city", extent: around(at, km), ...(county && { county }) }),
  ),
];
const byName = new Map(places.map((place) => [place.name, place]));

/**
 * Two places' names A–Å, as `localeCompare(…, "nb")` orders them (none has
 * the "aa" it reads as "å"). By hand: the browser's first comparison in a
 * language takes some 7 ms to get ready for, 40 of a slow phone's, and the
 * place menu's names are ordered as the page hydrates.
 */
export function byPlaceName(a: string, b: string) {
  const x = orderOf(a);
  const y = orderOf(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
/** A name written so that it sorts as it's to: kept, as the map's groups are ordered over and over. */
const orders = new Map<string, string>();
function orderOf(name: string) {
  let order = orders.get(name);
  if (order === undefined) orders.set(name, (order = name.toLowerCase().replace(/[æøå]/g, (letter) => ({ æ: "{", ø: "|", å: "}" })[letter]!)));
  return order;
}
/** A place by name. */
export const findPlace = (name: string) => byName.get(name);

/** Whether a project in `names` (see `placesAt`) is in the place. */
export const inPlace = (names: string[] | undefined, name: string) => names?.includes(name) ?? false;
/** A place's framing. */
export const placeExtent = (name: string): Extent | undefined => byName.get(name)?.extent;

export function extentPoints([south, west, north, east]: Extent): Point[] {
  return [
    [south, west],
    [north, east],
  ];
}

const contains = ([south, west, north, east]: Extent, [lat, lng]: Point) =>
  lat >= south && lat <= north && lng >= west && lng <= east;

// ---------------------------------------------------------------------------
// Outlines

/** An outline's points, lat and lng in turn, and their extent. */
type Outline = { ring: number[]; box: Extent };

/** An outline from `place-shapes.ts`: lat and lng in hundredths of a degree, each pair after the first a step from the one before. */
function decode(shape: string): Outline {
  const ring = shape.split(" ") as unknown[] as number[];
  let lat = 0;
  let lng = 0;
  const box: Extent = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) {
    ring[i] = (lat += +ring[i]) / 100;
    ring[i + 1] = (lng += +ring[i + 1]) / 100;
    if (ring[i] < box[0]) box[0] = ring[i];
    if (ring[i + 1] < box[1]) box[1] = ring[i + 1];
    if (ring[i] > box[2]) box[2] = ring[i];
    if (ring[i + 1] > box[3]) box[3] = ring[i + 1];
  }
  return { ring, box };
}

const kmPerDegree = 111.2;

/** Whether a point lies inside an outline. */
function inside({ ring, box }: Outline, point: Point): boolean {
  if (!contains(box, point)) return false;
  const [lat, lng] = point;
  let within = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const aLat = ring[j];
    const bLat = ring[i];
    if (bLat > lat !== aLat > lat && lng < ((ring[j + 1] - ring[i + 1]) * (lat - bLat)) / (aLat - bLat) + ring[i + 1]) within = !within;
  }
  return within;
}

/** How far a point lies from an outline's edge, in km; at most `limit`, beyond which it's not worked out. */
function edgeDistance({ ring, box }: Outline, [lat, lng]: Point, limit = Infinity): number {
  const kx = kmPerDegree * Math.cos((lat * Math.PI) / 180);
  const outBy = Math.max(
    (box[0] - lat) * kmPerDegree,
    (lat - box[2]) * kmPerDegree,
    (box[1] - lng) * kx,
    (lng - box[3]) * kx,
  );
  if (outBy > limit) return limit;
  let nearest = limit;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    // On a plane around the point.
    const ax = (ring[j + 1] - lng) * kx;
    const ay = (ring[j] - lat) * kmPerDegree;
    const dx = (ring[i + 1] - ring[j + 1]) * kx;
    const dy = (ring[i] - ring[j]) * kmPerDegree;
    const length = dx * dx + dy * dy;
    const t = length ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return nearest;
}

type Outlined = { name: string; outline: Outline };
let outlines: { kommuner: (Outlined & { county: string })[]; counties: Outlined[] } | null = null;
const outlinesOf = () =>
  (outlines ??= {
    kommuner: Object.entries(kommuneShapes).map(([name, { county, shape }]) => ({
      name,
      county,
      outline: decode(shape),
    })),
    counties: Object.entries(countyShapes).map(([name, shape]) => ({ name, outline: decode(shape) })),
  });

/** Whether a point lies in mainland Norway or its islands, or within `km` of them. */
export const inOrNear = (point: Point, km: number) => outlinesOf().counties.some(({ outline }) => inside(outline, point) || edgeDistance(outline, point, km) < km);

/**
 * The one a point lies in; where simplified outlines overlap, the one it's
 * furthest inside. Else, given a `reach` in km, the nearest that close.
 */
function lying<T extends Outlined>(items: T[], point: Point, reach = 0): T | undefined {
  // By their extents first, in place: each project's point against each of
  // some 370 outlines, as the page hydrates.
  const hits: T[] = [];
  const [lat, lng] = point;
  for (const item of items) {
    const { box } = item.outline;
    if (lat >= box[0] && lat <= box[2] && lng >= box[1] && lng <= box[3] && inside(item.outline, point)) hits.push(item);
  }
  const ranked = hits.length ? hits : reach ? items : [];
  if (ranked.length < 2) return ranked[0];
  const distance = (item: T) => edgeDistance(item.outline, point, hits.length ? Infinity : reach);
  const sorted = ranked.map((item) => ({ item, at: distance(item) })).sort((a, b) => (hits.length ? b.at - a.at : a.at - b.at));
  return hits.length || sorted[0].at < reach ? sorted[0].item : undefined;
}

// A point off every county's outline, out at sea or over the border, is in
// the nearest county this close.
const countyReach = 30;

/** The kommune (of those outlined) and county a point lies in. */
export type Located = { kommune?: string; county?: string };
const located = new Map<string, Located>();
const keyOf = (point: Point) => `${point[0]},${point[1]}`;
/** Where a point lies, as another has worked out: the server, of each project's in the list it sends (project-wire.ts). */
export const knowLocated = (point: Point, at: Located) => void located.set(keyOf(point), at);
export function locate(point: Point): Located {
  const key = keyOf(point);
  let found = located.get(key);
  if (!found) {
    const { kommuner, counties } = outlinesOf();
    const kommune = lying(kommuner, point);
    found = kommune
      ? { kommune: kommune.name, county: kommune.county }
      : { county: lying(counties, point, countyReach)?.name };
    if (located.size > 5000) located.clear();
    located.set(key, found);
  }
  return found;
}

const cityOfKommune = new Map(cities.map((city) => [city.kommune ?? city.name, city.name]));

/**
 * The places a point lies in, as the site lists them, smallest first: its
 * city, if it's in one, and its county.
 */
export function placesAt(point: Point): string[] {
  const { kommune, county } = locate(point);
  const city = kommune && cityOfKommune.get(kommune);
  return [...new Set([city, county].filter((name): name is string => !!name))];
}

/**
 * Every place a point lies in or near: those within a couple of km of it
 * too. For a loose check of a drawing against its place, where `placesAt`
 * picks one.
 */
export function placesNear(point: Point): string[] {
  const reach = 3;
  const { kommuner, counties } = outlinesOf();
  const found = new Set(placesAt(point));
  const near = (outline: Outline) => inside(outline, point) || edgeDistance(outline, point, reach) < reach;
  for (const kommune of kommuner)
    if (near(kommune.outline)) {
      const city = cityOfKommune.get(kommune.name);
      if (city) found.add(city);
      found.add(kommune.county);
    }
  for (const county of counties) if (near(county.outline)) found.add(county.name);
  return [...found];
}

// ---------------------------------------------------------------------------
// The view's place

// Areas are compared as drawn on the map (Web Mercator), not on the globe.
const mercatorY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
function area([south, west, north, east]: Extent) {
  return Math.max(0, east - west) * Math.max(0, mercatorY(north) - mercatorY(south)) * (180 / Math.PI);
}
const size = new Map(places.map((place) => [place, area(place.extent)]));

// Below this zoom the view is too wide to name a place it shows.
const placeZoom = 11;

/**
 * The place a map view shows, if one: the smallest place most of the
 * projects in view belong to, so zooming into Bergen shows Bergen and not
 * Vestland; with none holding most of them, the one holding the most. Only
 * close views gain a place. The current one, picked or
 * gained, stays while most projects in view are still in it, so views don't
 * flicker; a wide view keeps it only until it zooms out, so a picked county
 * survives panning its framing but zooming out of it clears it.
 *
 * A view with no projects in it is in the place around its `center`: the
 * current one while it lies there, or else the smallest of `withProjects`.
 */
export function placeInView(
  inView: string[][],
  zoom: number,
  current = "",
  previousZoom = zoom,
  around?: { center: Point; withProjects: ReadonlySet<string> },
): string {
  if (zoom < placeZoom && zoom < previousZoom) return "";
  if (!inView.length) {
    if (!around) return "";
    const here = placesAt(around.center);
    if (current && here.includes(current)) return current;
    if (zoom < placeZoom) return "";
    return here.find((name) => around.withProjects.has(name)) ?? "";
  }
  const counts = new Map<string, number>();
  for (const names of inView) for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  let best: Place | null = null;
  for (const [name, count] of counts) {
    const place = byName.get(name);
    if (!place || count * 2 <= inView.length) continue;
    if (name !== current && zoom < placeZoom) continue;
    if (!best || size.get(place)! < size.get(best)!) best = place;
  }
  if (best) return best.name;
  // No place holds most of them: the one holding the most, each project
  // counted in its smallest place.
  const most = mostPlace(inView);
  return most && (zoom >= placeZoom || most === current) ? most : "";
}

/** The place most projects lie in, each counted in its smallest. */
function mostPlace(inView: string[][]): string {
  const counts = new Map<string, number>();
  for (const names of inView) if (names.length) counts.set(names[0], (counts.get(names[0]) ?? 0) + 1);
  const rank = (name: string) => {
    const main = mainCities.indexOf(name);
    return main < 0 ? mainCities.length : main;
  };
  let most = "";
  for (const [name, count] of counts)
    if (!most || (count - counts.get(most)! || rank(most) - rank(name) || byPlaceName(most, name)) > 0) most = name;
  return most;
}

// ---------------------------------------------------------------------------
// The map's groups

const areaByName = new Map(areas.map((area) => [area.name, area]));
const areaOfKommune = new Map(areas.flatMap((area) => area.kommuner.map((kommune) => [kommune, area.name])));
const regionByName = new Map(regions.map((region) => [region.name, region]));
const regionOfCounty = new Map(regions.flatMap((region) => region.counties.map((county) => [county, region.name])));
/** Areas whose kommuner lie in more than one county (Oslo's): above them is their region. */
let spanning: Set<string> | null = null;
const spansCounties = (area: string) =>
  (spanning ??= new Set(
    areas
      .filter((item) => new Set(item.kommuner.map((kommune) => kommuneShapes[kommune]?.county)).size > 1)
      .map((item) => item.name),
  )).has(area);
/** Said "på Østlandet"; the rest take "i". */
const onPlaces = new Set(["Østlandet", "Sørlandet", "Vestlandet"]);

/**
 * A group's level. Where levels share a name (Oslo the city, its area and
 * its county; Trøndelag the county and the region) the smallest is meant,
 * the rest being the same place grown.
 */
export type MapGroupKind = "city" | "area" | "county" | "part";
export function mapGroupKind(name: string): MapGroupKind {
  const place = byName.get(name);
  if (place) return place.kind;
  return areaByName.has(name) ? "area" : "part";
}

/**
 * The groups a point's project can join on the map, smallest first: its
 * city, its area, its county and its region, those it has. An area
 * spanning counties leads straight to its region. Names repeated up the
 * chain (Oslo's) are given once.
 */
export function mapGroups(point: Point): string[] {
  const { kommune, county } = locate(point);
  const city = kommune && cityOfKommune.get(kommune);
  const area = kommune && areaOfKommune.get(kommune);
  const chain = [city, area, area && spansCounties(area) ? undefined : county, county && regionOfCounty.get(county)];
  return [...new Set(chain.filter((name): name is string => !!name))];
}

/**
 * How pressing a group's pill frames it. A city or its area as a whole
 * (`extent`), with its projects in view; a county or a region by its
 * projects within its `core` (see `regions`), or all of them where it has
 * no core or none lie there.
 */
export function mapGroupFraming(name: string): { extent?: Extent; core?: Extent } {
  const area = areaByName.get(name);
  if (area) return { extent: area.extent };
  const place = byName.get(name);
  if (place?.kind === "city") return { extent: place.extent };
  const core =
    regionByName.get(name)?.core ??
    countyCores[name] ??
    regions.find((region) => region.counties.length === 1 && region.counties[0] === name)?.core;
  return core ? { core } : {};
}

/** Whether a point lies in a box. */
export const extentContains = contains;

/** "i Oslo", "på Østlandet". */
export const inMapGroup = (name: string) => `${onPlaces.has(name) ? "på" : "i"} ${name}`;

/** A city's centre, where its name stands on the map. */
export function placeCenter(name: string): Point | undefined {
  return cities.find((city) => city.name === name)?.at;
}
