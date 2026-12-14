import type { Point } from "./data";

/** South, west, north and east edges in degrees. */
export type Extent = [number, number, number, number];
export type Place = {
  name: string;
  kind: "county" | "city";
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

// Cities by centre and the reach of their built-up area in kilometres.
const cities: [string, Point, number, string][] = [
  ["Oslo", [59.93, 10.75], 13, ""],
  ["Bergen", [60.37, 5.33], 13, "Vestland"],
  ["Trondheim", [63.41, 10.4], 10, "Trøndelag"],
  ["Stavanger", [58.95, 5.72], 7, "Rogaland"],
  ["Sandnes", [58.85, 5.74], 6, "Rogaland"],
  ["Kristiansand", [58.15, 8.0], 8, "Agder"],
  ["Arendal", [58.46, 8.77], 6, "Agder"],
  ["Drammen", [59.74, 10.2], 7, "Buskerud"],
  ["Kongsberg", [59.67, 9.65], 5, "Buskerud"],
  ["Bærum", [59.9, 10.53], 7, "Akershus"],
  ["Asker", [59.83, 10.43], 6, "Akershus"],
  ["Lillestrøm", [59.96, 11.05], 6, "Akershus"],
  ["Fredrikstad", [59.22, 10.94], 7, "Østfold"],
  ["Sarpsborg", [59.28, 11.11], 6, "Østfold"],
  ["Moss", [59.43, 10.66], 5, "Østfold"],
  ["Halden", [59.12, 11.39], 5, "Østfold"],
  ["Tønsberg", [59.27, 10.41], 5, "Vestfold"],
  ["Sandefjord", [59.13, 10.22], 5, "Vestfold"],
  ["Larvik", [59.05, 10.03], 5, "Vestfold"],
  ["Skien", [59.21, 9.6], 5, "Telemark"],
  ["Porsgrunn", [59.14, 9.66], 5, "Telemark"],
  ["Haugesund", [59.41, 5.27], 5, "Rogaland"],
  ["Ålesund", [62.47, 6.2], 7, "Møre og Romsdal"],
  ["Molde", [62.74, 7.16], 5, "Møre og Romsdal"],
  ["Kristiansund", [63.11, 7.73], 4, "Møre og Romsdal"],
  ["Hamar", [60.79, 11.07], 5, "Innlandet"],
  ["Lillehammer", [61.12, 10.47], 5, "Innlandet"],
  ["Gjøvik", [60.8, 10.69], 5, "Innlandet"],
  ["Steinkjer", [64.01, 11.5], 4, "Trøndelag"],
  ["Bodø", [67.28, 14.4], 6, "Nordland"],
  ["Mo i Rana", [66.31, 14.14], 5, "Nordland"],
  ["Narvik", [68.44, 17.43], 5, "Nordland"],
  ["Harstad", [68.8, 16.54], 5, "Troms"],
  ["Tromsø", [69.67, 18.95], 8, "Troms"],
  ["Alta", [69.97, 23.27], 6, "Finnmark"],
  ["Hammerfest", [70.66, 23.68], 4, "Finnmark"],
  ["Kirkenes", [69.73, 30.05], 4, "Finnmark"],
];

/** The cities first in the place menus, largest first; the rest follow A–Å. */
export const mainCities = ["Oslo", "Bergen", "Trondheim", "Stavanger"];

function around([lat, lng]: Point, km: number): Extent {
  const dLat = km / 111;
  const dLng = km / (111 * Math.cos((lat * Math.PI) / 180));
  return [lat - dLat, lng - dLng, lat + dLat, lng + dLng];
}

export const places: Place[] = [
  ...Object.entries(counties).map(
    ([name, extent]): Place => ({ name, kind: "county", extent }),
  ),
  ...cities.map(
    ([name, center, km, county]): Place => ({
      name,
      kind: "city",
      extent: around(center, km),
      ...(county && { county }),
    }),
  ),
];
const byName = new Map(places.map((place) => [place.name, place]));
/** A place by name. */
export const findPlace = (name: string) => byName.get(name);

/** Whether a project in `names` (see `projectPlaces`) is in the place. */
export const inPlace = (names: string[] | undefined, name: string) =>
  names?.includes(name) ?? false;
/** A place's framing. */
export const placeExtent = (name: string): Extent | undefined =>
  byName.get(name)?.extent;

export function extentPoints([south, west, north, east]: Extent): Point[] {
  return [
    [south, west],
    [north, east],
  ];
}

const contains = ([south, west, north, east]: Extent, [lat, lng]: Point) =>
  lat >= south && lat <= north && lng >= west && lng <= east;

/** Whether a point lies within the named place. */
export function placeContains(name: string, point: Point) {
  const place = byName.get(name);
  return !!place && contains(place.extent, point);
}

// Areas are compared as drawn on the map (Web Mercator), not on the globe.
const mercatorY = (lat: number) =>
  Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
function area([south, west, north, east]: Extent) {
  return Math.max(0, east - west) * Math.max(0, mercatorY(north) - mercatorY(south)) * (180 / Math.PI);
}
const size = new Map(places.map((place) => [place, area(place.extent)]));

/**
 * The places a project belongs to: the city it names and that city's county,
 * or a county it names. Other names fall back to where the project lies: a
 * city around it, and the smallest county framing it.
 */
export function projectPlaces(city: string, center: Point): string[] {
  const named = findPlace(city);
  if (named) return named.county ? [named.name, named.county] : [named.name];
  const near = places.find(
    (place) => place.kind === "city" && contains(place.extent, center),
  );
  if (near) return near.county ? [near.name, near.county] : [near.name];
  const county = places
    .filter((place) => place.kind === "county" && contains(place.extent, center))
    .sort((a, b) => size.get(a)! - size.get(b)!)[0];
  return county ? [county.name] : [];
}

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
    if (current && placeContains(current, around.center)) return current;
    if (zoom < placeZoom) return "";
    let best: Place | null = null;
    for (const place of places)
      if (
        around.withProjects.has(place.name) &&
        contains(place.extent, around.center) &&
        (!best || size.get(place)! < size.get(best)!)
      )
        best = place;
    return best?.name ?? "";
  }
  const counts = new Map<string, number>();
  for (const names of inView)
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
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
  for (const names of inView)
    if (names.length) counts.set(names[0], (counts.get(names[0]) ?? 0) + 1);
  const rank = (name: string) => {
    const main = mainCities.indexOf(name);
    return main < 0 ? mainCities.length : main;
  };
  return (
    [...counts.keys()].sort(
      (a, b) =>
        counts.get(b)! - counts.get(a)! ||
        rank(a) - rank(b) ||
        a.localeCompare(b, "nb"),
    )[0] ?? ""
  );
}

// The map's groups, from small to large: a city, the area around one or a
// few cities that belong together (named for the first, as people say
// "Oslo" of Bærum and Lillestrøm too), a county, a part of the country. Where
// groups of projects meet on the map, they merge into the smallest of these
// holding them all, named for it and holding every project in it.
type Area = { name: string; extent: Extent; cities: string[]; within: string };
const areas: Area[] = [
  {
    name: "Oslo",
    extent: [59.62, 10.28, 60.1, 11.15],
    cities: ["Oslo", "Bærum", "Asker", "Lillestrøm"],
    within: "Østlandet",
  },
  { name: "Bergen", extent: [60.12, 4.9, 60.6, 5.65], cities: ["Bergen"], within: "Vestland" },
  {
    name: "Trondheim",
    extent: [63.25, 10.0, 63.55, 10.75],
    cities: ["Trondheim"],
    within: "Trøndelag",
  },
  { name: "Stavanger", extent: [58.7, 5.5, 59.05, 5.95], cities: ["Stavanger", "Sandnes"], within: "Rogaland" },
  { name: "Skien", extent: [59.0, 9.45, 59.3, 9.85], cities: ["Skien", "Porsgrunn"], within: "Telemark" },
  {
    name: "Fredrikstad",
    extent: [59.1, 10.8, 59.4, 11.25],
    cities: ["Fredrikstad", "Sarpsborg"],
    within: "Østfold",
  },
];
const parts: Record<string, string[]> = {
  Østlandet: ["Oslo", "Akershus", "Østfold", "Buskerud", "Vestfold", "Telemark", "Innlandet"],
  Sørlandet: ["Agder"],
  Vestlandet: ["Rogaland", "Vestland", "Møre og Romsdal"],
  Trøndelag: ["Trøndelag"],
  "Nord-Norge": ["Nordland", "Troms", "Finnmark"],
};
const partOf = new Map(
  Object.entries(parts).flatMap(([part, counties]) => counties.map((county) => [county, part])),
);
const areaByName = new Map(areas.map((area) => [area.name, area]));
/** Said "på Østlandet"; the rest take "i". */
const onPlaces = new Set(["Østlandet", "Sørlandet", "Vestlandet"]);

export type MapGroupKind = "city" | "area" | "county" | "part";
export function mapGroupKind(name: string): MapGroupKind {
  const place = byName.get(name);
  if (place) return place.kind;
  return areaByName.has(name) ? "area" : "part";
}

/**
 * The groups a project can join on the map, smallest first: its city, its
 * area, its county and its part of the country, those it has.
 */
export function mapGroups(city: string, center: Point): string[] {
  const named = projectCity(city, center);
  // Named for a city it lies well outside of (a tunnel out to the islands):
  // its county's, not the city's, whose pill stands in the city.
  const reach = named && areas.find((area) => area.cities.includes(named))?.extent;
  const own =
    named && (contains(byName.get(named)!.extent, center) || (reach && contains(reach, center)))
      ? named
      : undefined;
  if (named && !own) {
    const county = byName.get(named)?.county;
    return [county, partOf.get(county ?? named)].filter((name): name is string => !!name);
  }
  // A city's projects are in its area, if it has one; others in the area
  // they lie in.
  const area = own
    ? areas.find((area) => area.cities.includes(own))
    : areas.find((area) => contains(area.extent, center));
  const county = own
    ? (byName.get(own)?.county ?? own)
    : projectPlaces(city, center).find((name) => byName.get(name)?.kind === "county");
  // An area spanning counties (Oslo's) leads straight to its part.
  const spans = area && parts[area.within];
  const chain = [own, area?.name, spans ? undefined : county, partOf.get(county ?? "")];
  return [...new Set(chain.filter((name): name is string => !!name))];
}

/** A map group's framing. */
export function mapGroupExtent(name: string): Extent | undefined {
  const area = areaByName.get(name);
  if (area) return area.extent;
  const own = byName.get(name)?.extent;
  if (own) return own;
  const extents = (parts[name] ?? []).map((county) => byName.get(county)?.extent).filter((e) => !!e);
  if (!extents.length) return undefined;
  return [
    Math.min(...extents.map((e) => e[0])),
    Math.min(...extents.map((e) => e[1])),
    Math.max(...extents.map((e) => e[2])),
    Math.max(...extents.map((e) => e[3])),
  ];
}

/** "i Oslo", "på Østlandet". */
export const inMapGroup = (name: string) => `${onPlaces.has(name) ? "på" : "i"} ${name}`;

/**
 * The city a project belongs to (see `projectPlaces`) or lies in, if one: on the map,
 * below the zoom where projects group, a city's projects gather in one
 * marker carrying its name.
 */
export function projectCity(city: string, center: Point): string | undefined {
  const name = projectPlaces(city, center)[0];
  if (name && byName.get(name)?.kind === "city") return name;
  // One named for its county or a stretch is the city's if it lies there.
  return places
    .filter((place) => place.kind === "city" && contains(place.extent, center))
    .sort((a, b) => size.get(a)! - size.get(b)!)[0]?.name;
}

/** A place's centre. */
export function placeCenter(name: string): Point | undefined {
  const extent = byName.get(name)?.extent;
  return extent && [(extent[0] + extent[2]) / 2, (extent[1] + extent[3]) / 2];
}

/**
 * Every place a point may lie in, by the places' generous extents: the
 * cities around it, their counties and the counties framing it. For a loose
 * check of a drawing against its place, where `projectPlaces` picks one.
 */
export function placesAt(point: Point): string[] {
  const found = new Set<string>();
  for (const place of places)
    if (contains(place.extent, point)) {
      found.add(place.name);
      if (place.county) found.add(place.county);
    }
  return [...found];
}
