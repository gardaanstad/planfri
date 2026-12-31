/**
 * The research script's maps (see `scripts/research.ts`): what an agent's
 * `drawing` names, fetched and built into a line or an area
 * (app/lib/agent-drawing.ts), graded, and drawn on Kartverket's map as a
 * preview the agent looks at before sending; and `osm`, the search for
 * what to draw from.
 *
 * Sources, all open: OpenStreetMap through Overpass (several servers, the
 * next asked when one is slow or fails, as the public ones are often busy)
 * and its own API for elements by id; Kartverket's place names, addresses,
 * municipalities, properties and map tiles (Geonorge); Nominatim for
 * names Overpass's exact match misses; Planfri's own projects from its
 * open GeoJSON. Answers are kept in the system's temp folder, so checking
 * again is quick.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import sharp, { type OverlayOptions } from "sharp";
import {
  areaFromWays,
  assessDrawing,
  classifyWay,
  type Drawing,
  type DrawingAssessment,
  type DrawingFacts,
  type DrawingSpec,
  type ExistingProject,
  type FoundPlace,
  foldName,
  kindFor,
  lineFromWays,
  type LineKind,
  layerNamed,
  namedIn,
  namesOf,
  ownerOrg,
  type OsmRelation,
  type OsmTags,
  type OsmWay,
  preferredLifecycles,
  type Region,
  regionSpots,
  ringArea,
  ringsOf,
  routeAlong,
  simplifyRing,
  sketchLine,
  type Via,
  wayFits,
  wayHasStatus,
  wayMatches,
  type WayStatus,
} from "../app/lib/agent-drawing";
import type { Point } from "../app/lib/data";
import { insidePolygon } from "../app/lib/geometry";
import { alignWays } from "../app/lib/osm-build";
import { coveredShare, distanceToLine, formatLength, pathLength, samples } from "../app/lib/osm-candidates";
import { places as placeList } from "../app/lib/places";

export const cacheDir = join(tmpdir(), "planfri-research");
const userAgent = "Planfri/1.0 (research harness; https://www.planfri.no)";
const day = 86_400_000;

// ------------------------------------------------------------------ cache

function cached<T>(name: string, maxAge: number): T | undefined {
  const path = join(cacheDir, "cache", `${name}.json`);
  try {
    if (Date.now() - statSync(path).mtimeMs > maxAge) return undefined;
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return undefined;
  }
}
function keep<T>(name: string, value: T): T {
  mkdirSync(join(cacheDir, "cache"), { recursive: true });
  writeFileSync(join(cacheDir, "cache", `${name}.json`), JSON.stringify(value));
  return value;
}
const hash = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 16);

async function getJson<T>(url: string, init: RequestInit = {}, timeout = 30_000): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "User-Agent": userAgent, Accept: "application/json", ...init.headers },
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return (await response.json()) as T;
}

/** A gate letting `limit` tasks through at once, the rest waiting their turn. */
function gate(limit: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running < limit) running++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      // The slot goes straight to the next in line.
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
/** Kept polite: OpenStreetMap's API and Kartverket's lookups, a few at once. */
const osmApi = gate(4);
const kartverket = gate(8);

// --------------------------------------------------------------- Overpass

const overpassServers = [
  process.env.OSM_OVERPASS_URL,
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
].filter((url): url is string => Boolean(url));

type OverpassElement =
  | {
      type: "way";
      id: number;
      nodes?: number[];
      geometry?: { lat: number; lon: number }[];
      tags?: OsmTags;
      bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
    }
  | {
      type: "relation";
      id: number;
      tags?: OsmTags;
      members?: { type: "node" | "way" | "relation"; ref: number; role: string }[];
      bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
    }
  | { type: "node"; id: number; lat: number; lon: number; tags?: OsmTags };

/** How long a server has to answer before the next is asked too. */
const overpassHedge = 4_000;

/** When each server last answered and last failed, across runs. */
type OverpassHealth = Record<string, { ok?: number; failed?: number }>;
const healthName = "servers-overpass";

/** The servers, the one that answered last first, any failing these ten minutes last. */
function overpassOrder(): string[] {
  const health = cached<OverpassHealth>(healthName, day) ?? {};
  const failing = (server: string) => {
    const { ok = 0, failed = 0 } = health[server] ?? {};
    return failed > ok && failed > Date.now() - 10 * 60_000;
  };
  return overpassServers.toSorted(
    (a, b) => Number(failing(a)) - Number(failing(b)) || (health[b]?.ok ?? 0) - (health[a]?.ok ?? 0),
  );
}

function noteOverpass(server: string, outcome: "ok" | "failed") {
  const health = cached<OverpassHealth>(healthName, day) ?? {};
  keep(healthName, { ...health, [server]: { ...health[server], [outcome]: Date.now() } });
}

/** One server's answer to a query, or why it's no answer. */
async function askOverpass(server: string, query: string, stop: AbortSignal): Promise<OverpassElement[]> {
  const response = await fetch(server, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": userAgent },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.any([stop, AbortSignal.timeout(150_000)]),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (!text.startsWith("{")) throw new Error(/osm3s_osm_base|No such file/i.test(text) ? "no database" : "not JSON (busy or broken)");
  const body = JSON.parse(text) as { elements?: OverpassElement[]; remark?: string };
  if (!Array.isArray(body.elements) || /error|timed out|out of memory/i.test(body.remark ?? ""))
    throw new Error(body.remark || "no elements");
  // An empty answer from a server without data is no answer.
  if (!body.elements.length && /osm3s_osm_base|No such file/i.test(text)) throw new Error("no database");
  return body.elements;
}

/**
 * The first answer from the servers, asked one after another: the next
 * when one fails or hasn't answered in a few seconds, the rest called off
 * once one answers. One turned away at once (its queue full) is asked once
 * more a little later, while another is still on it. Null when all failed,
 * each failure in `failures`.
 */
function hedgedOverpass(query: string, failures: string[]): Promise<OverpassElement[] | null> {
  const servers = overpassOrder();
  const stop = new AbortController();
  return new Promise((resolve) => {
    let next = 0;
    // Asks under way and asks again waiting their turn.
    let pending = 0;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const retries: ReturnType<typeof setTimeout>[] = [];
    const finish = (elements: OverpassElement[] | null) => {
      done = true;
      clearTimeout(timer);
      for (const retry of retries) clearTimeout(retry);
      stop.abort();
      resolve(elements);
    };
    const ask = (server: string, again: boolean) => {
      const started = Date.now();
      askOverpass(server, query, stop.signal).then(
        (elements) => {
          noteOverpass(server, "ok");
          if (!done) finish(elements);
        },
        (error: Error) => {
          if (done) return;
          noteOverpass(server, "failed");
          failures.push(`${new URL(server).host}: ${error.message}`);
          if (next < servers.length) launch();
          if (!again && pending > 1 && Date.now() - started < 2_000 && error.message !== "no database")
            retries.push(setTimeout(() => ask(server, true), 5_000));
          else if (!--pending) finish(null);
        },
      );
    };
    const launch = () => {
      clearTimeout(timer);
      if (done || next >= servers.length) return;
      pending++;
      ask(servers[next++], false);
      if (next < servers.length) timer = setTimeout(launch, overpassHedge);
    };
    launch();
  });
}

/**
 * An Overpass query's elements: the servers hedged (see `hedgedOverpass`),
 * three times round with a pause, as the public ones are often at
 * capacity. Kept for `maxAge`.
 */
export async function overpass(query: string, maxAge = 3 * day): Promise<OverpassElement[]> {
  const name = `overpass-${hash(query)}`;
  const hit = cached<OverpassElement[]>(name, maxAge);
  if (hit) return hit;
  const failures: string[] = [];
  // Waiting longer each time: many agents at once can find every server
  // busy for a while.
  for (const pause of [5_000, 20_000, 0]) {
    const elements = await hedgedOverpass(query, failures);
    if (elements) return keep(name, elements);
    if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
  }
  throw new Error(`OpenStreetMap's Overpass servers didn't answer (${failures.slice(-3).join("; ")}); try again in a minute`);
}

const wayOf = (element: Extract<OverpassElement, { type: "way" }>): OsmWay | null =>
  element.nodes && element.geometry && element.nodes.length === element.geometry.length
    ? {
        id: element.id,
        nodes: element.nodes,
        points: element.geometry.map((p): Point => [p.lat, p.lon]),
        tags: element.tags ?? {},
      }
    : null;

/** Ways from Overpass elements, those with their nodes and points. */
const waysIn = (elements: OverpassElement[]) =>
  elements.flatMap((element) => (element.type === "way" ? [wayOf(element)].filter((way): way is OsmWay => !!way) : []));

// ------------------------------------------------------------- OSM's API

type ApiElement =
  | { type: "node"; id: number; lat: number; lon: number; tags?: OsmTags }
  | { type: "way"; id: number; nodes: number[]; tags?: OsmTags }
  | { type: "relation"; id: number; members: OsmRelation["members"]; tags?: OsmTags };

/**
 * An element in full from OpenStreetMap's own API: a way, or a relation
 * with its member ways (one level down: a route's member routes too).
 */
export async function osmElement(id: string): Promise<{ tags: OsmTags; ways: OsmWay[]; relation?: OsmRelation; roles: Map<number, string> }> {
  const name = `osm-${id}`;
  const hit = cached<{ tags: OsmTags; ways: OsmWay[]; relation?: OsmRelation; roles: [number, string][] }>(name, 3 * day);
  if (hit) return { ...hit, roles: new Map(hit.roles) };
  const type = id[0] === "r" ? "relation" : "way";
  const full = async (path: string) =>
    (await getJson<{ elements: ApiElement[] }>(`https://api.openstreetmap.org/api/0.6/${path}/full.json`, {}, 60_000)).elements;
  let elements: ApiElement[];
  try {
    elements = await full(`${type}/${id.slice(1)}`);
  } catch (error) {
    throw new Error(`OpenStreetMap has no ${type} ${id.slice(1)} (${(error as Error).message})`);
  }
  const top = elements.find((element) => element.type === type && element.id === Number(id.slice(1)));
  if (!top) throw new Error(`OpenStreetMap has no ${type} ${id.slice(1)}`);
  // A route of routes (a road's sections by county): its members' ways too.
  if (top.type === "relation") {
    const children = top.members.filter((member) => member.type === "relation").slice(0, 30);
    const found = await Promise.all(
      children.map((child) => osmApi(() => full(`relation/${child.ref}`)).catch((): ApiElement[] => [])),
    );
    for (const more of found) elements.push(...more);
  }
  const nodes = new Map<number, Point>();
  for (const element of elements) if (element.type === "node") nodes.set(element.id, [element.lat, element.lon]);
  const roles = new Map<number, string>();
  for (const element of elements)
    if (element.type === "relation")
      for (const member of element.members) if (member.type === "way") roles.set(member.ref, member.role);
  const ways = elements.flatMap((element): OsmWay[] => {
    if (element.type !== "way") return [];
    const points = element.nodes.map((node) => nodes.get(node));
    if (points.some((point) => !point)) return [];
    return [{ id: element.id, nodes: element.nodes, points: points as Point[], tags: element.tags ?? {} }];
  });
  const result = {
    tags: top.tags ?? {},
    ways,
    ...(top.type === "relation" && { relation: { id: top.id, tags: top.tags ?? {}, members: top.members } }),
  };
  keep(name, { ...result, roles: [...roles] });
  return { ...result, roles };
}

// -------------------------------------------------------------- Kartverket

type NameHit = {
  skrivemåte: string;
  navneobjekttype: string;
  kommuner?: { kommunenavn: string }[];
  fylker?: { fylkesnavn: string }[];
  representasjonspunkt: { nord: number; øst: number };
};

/** Kinds of names, best first, for a place a line passes. */
const stationTypes = ["Stasjon", "Holdeplass", "Jernbanestasjon", "T-banestasjon", "Stoppested", "Trikkestopp"];
const townTypes = ["By", "Tettsted", "Bydel", "Tettbebyggelse", "Tettstedsdel", "Grend", "Kommune", "Annen administrativ inndeling", "Bygdelag (bygd)"];
const crossingTypes = ["Vegkryss", "Kryss", "Bru", "Tunnel", "Ferjekai", "Ferjested"];

/** A name's other spellings, bokmål and nynorsk: sykehus/sjukehus, vei/veg, -veien/-vegen, kirke/kyrkje. */
export function otherSpellings(name: string): string[] {
  const pairs: [RegExp, string][] = [
    [/sykehus/i, "sjukehus"],
    [/sjukehus/i, "sykehus"],
    [/veien\b/i, "vegen"],
    [/vegen\b/i, "veien"],
    [/vei\b/i, "veg"],
    [/veg\b/i, "vei"],
    [/kirke\b/i, "kyrkje"],
    [/kyrkje\b/i, "kirke"],
  ];
  return pairs.filter(([from]) => from.test(name)).map(([from, to]) => name.replace(from, to));
}

/**
 * A place by its name (Kartverket's place names; "Name, Municipality" to
 * pick one), the best of its kind for the line: a station for railways, a
 * town or junction for roads. Several far apart, with nothing to choose
 * between them, is an error naming them.
 */
export async function findPlace(
  via: Via,
  { kind, city }: { kind: LineKind; city?: string },
): Promise<FoundPlace | { error: string }> {
  if (Array.isArray(via)) return { asked: via.join(", "), found: `${via[0].toFixed(5)}, ${via[1].toFixed(5)}`, point: via };
  const [name, ...rest] = via.split(",").map((part) => part.trim());
  const within = rest.join(", ");
  const key = `place-${hash(`${via}|${kind}|${city}`)}`;
  const hit = cached<FoundPlace | { error: string }>(key, 30 * day);
  if (hit) return hit;
  const railLike = ["rail", "metro", "tram"].includes(kind);
  // Bokmål and nynorsk spellings of the same name: Sandviken sykehus is Kartverket's "Sandviken sjukehus".
  const spellings = [...new Set([name, ...otherSpellings(name)])];
  const queries = [...spellings];
  if (railLike && !/stasjon$|holdeplass$/i.test(name)) queries.push(`${name} stasjon`);
  const hits: NameHit[] = [];
  // A lookup that failed isn't kept as "no such place".
  let unreachable = false;
  const answers = await Promise.all(
    queries.map(async (sok) => {
      const url = new URL("https://ws.geonorge.no/stedsnavn/v1/navn");
      url.search = new URLSearchParams({ sok, treffPerSide: "30", utkoordsys: "4258" }).toString();
      try {
        return (await getJson<{ navn?: NameHit[] }>(url.href)).navn ?? [];
      } catch {
        unreachable = true;
        return [];
      }
    }),
  );
  for (const answer of answers) hits.push(...answer);
  const wanted = spellings.map(foldName);
  const typeRank = (type: string) => {
    const order = railLike ? [...stationTypes, ...townTypes, ...crossingTypes] : kind === "road" ? [...townTypes, ...crossingTypes, ...stationTypes] : [...townTypes, ...stationTypes, ...crossingTypes];
    const at = order.indexOf(type);
    return at < 0 ? order.length + 5 : at;
  };
  const region = (hit: NameHit) => [
    ...(hit.kommuner ?? []).map((k) => k.kommunenavn),
    ...(hit.fylker ?? []).map((f) => f.fylkesnavn),
  ];
  const scored = hits
    .map((hit) => {
      const folded = foldName(hit.skrivemåte);
      const exact = wanted.some((w) => folded === w || folded === `${w} stasjon` || folded.replace(/ stasjon$/, "") === w);
      const regions = region(hit);
      const inside = within ? regions.some((r) => foldName(r) === foldName(within)) : false;
      const local = city ? regions.includes(city) : false;
      return {
        hit,
        score: (exact ? 0 : 100) + typeRank(hit.navneobjekttype) - (inside ? 200 : 0) - (local ? 20 : 0),
        inside,
        exact,
      };
    })
    .filter((item) => item.exact && (!within || item.inside))
    .sort((a, b) => a.score - b.score);
  const describe = (item: (typeof scored)[number]) =>
    `${item.hit.skrivemåte} (${item.hit.navneobjekttype}, ${item.hit.kommuner?.[0]?.kommunenavn ?? item.hit.fylker?.[0]?.fylkesnavn ?? "?"})`;
  const pointOf = (item: (typeof scored)[number]): Point => [item.hit.representasjonspunkt.nord, item.hit.representasjonspunkt.øst];
  if (scored.length) {
    const [best, next] = scored;
    // Two equally good far apart: the agent names the municipality.
    if (next && next.score === best.score && distanceKm(pointOf(best), pointOf(next)) > 15)
      return keep(key, {
        error: `«${via}» is several places: ${scored.slice(0, 4).map(describe).join("; ")}. Write "${name}, <municipality>"`,
      });
    return keep(key, {
      asked: via,
      found: best.hit.skrivemåte,
      point: pointOf(best),
      detail: `${best.hit.navneobjekttype}, ${best.hit.kommuner?.[0]?.kommunenavn ?? best.hit.fylker?.[0]?.fylkesnavn ?? ""}`,
    });
  }
  // Not a name Kartverket keeps: OpenStreetMap's, by Nominatim.
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.search = new URLSearchParams({ q: within ? `${name}, ${within}` : name, format: "jsonv2", countrycodes: "no", limit: "3" }).toString();
    const found = await getJson<{ lat: string; lon: string; name: string; type: string; display_name: string }[]>(url.href);
    if (found[0])
      return keep(key, {
        asked: via,
        found: found[0].name || name,
        point: [Number(found[0].lat), Number(found[0].lon)],
        detail: `${found[0].type}, ${found[0].display_name.split(",").slice(1, 3).join(",").trim()}`,
      });
  } catch {
    unreachable = true;
  }
  if (unreachable)
    return { error: `Couldn't look up «${via}»: Kartverket's names or OpenStreetMap didn't answer; try again` };
  return keep(key, { error: `No place «${via}» in Kartverket's names or OpenStreetMap; name a station, town or junction, or give [lat, lng]` });
}

function distanceKm(a: Point, b: Point) {
  return pathLength([a, b]) / 1000;
}

/**
 * An address's spot, `[lat, lng]`, from Kartverket's addresses (Geonorge's
 * open API), or what's wrong: none found, or several.
 */
export async function locateAddress(address: string): Promise<{ name: string; point: Point } | string> {
  const url = new URL("https://ws.geonorge.no/adresser/v1/sok");
  url.searchParams.set("sok", address);
  url.searchParams.set("treffPerSide", "5");
  url.searchParams.set("utkoordsys", "4258");
  let body: {
    adresser?: {
      adressetekst: string;
      postnummer: string;
      poststed: string;
      representasjonspunkt: { lat: number; lon: number };
    }[];
  };
  try {
    body = await getJson(url.href);
  } catch (error) {
    return `Couldn't reach Kartverket's addresses: ${(error as Error).message}`;
  }
  const hits = body.adresser ?? [];
  const named = (hit: (typeof hits)[number]) => `${hit.adressetekst}, ${hit.postnummer} ${hit.poststed}`;
  if (!hits.length)
    return `No address "${address}" in Kartverket's register; check it, or leave it out (one not built may have none yet)`;
  if (hits.length > 1)
    return `"${address}" is several addresses (${hits.slice(0, 3).map(named).join("; ")}); add the postcode or place`;
  const [hit] = hits;
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  return {
    name: named(hit),
    point: [round(hit.representasjonspunkt.lat), round(hit.representasjonspunkt.lon)],
  };
}

/** The municipality and county a spot lies in (Kartverket). */
export async function regionAt([lat, lng]: Point): Promise<Region | null> {
  const key = `region-${lat.toFixed(4)},${lng.toFixed(4)}`;
  const hit = cached<Region>(key, 90 * day);
  if (hit) return hit;
  try {
    const url = `https://ws.geonorge.no/kommuneinfo/v1/punkt?nord=${lat}&ost=${lng}&koordsys=4258`;
    const body = await kartverket(() => getJson<{ kommunenavn?: string; fylkesnavn?: string }>(url));
    if (!body.kommunenavn) return null;
    return keep(key, { municipality: body.kommunenavn, county: body.fylkesnavn ?? "" });
  } catch {
    return null;
  }
}

/** The property (Kartverket's cadastre) a spot stands on, its outline. */
async function plotAt([lat, lng]: Point): Promise<{ ring: Point[]; id: string } | null> {
  const url = `https://ws.geonorge.no/eiendom/v1/punkt/omrader?nord=${lat}&ost=${lng}&koordsys=4258&radius=1&utkoordsys=4258`;
  const body = await getJson<{
    features?: { geometry?: { type: string; coordinates: number[][][] }; properties?: Record<string, unknown> }[];
  }>(url);
  const feature = body.features?.find((item) => item.geometry?.type === "Polygon");
  if (!feature?.geometry) return null;
  const outer = feature.geometry.coordinates[0].map(([lng, lat]): Point => [lat, lng]);
  const props = feature.properties ?? {};
  const id = ["kommunenummer", "gardsnummer", "bruksnummer"].map((key) => props[key]).filter(Boolean).join("/");
  return { ring: outer.slice(0, -1), id: id || "eiendom" };
}

// ---------------------------------------------------------------- Planfri

/** The projects on Planfri, drawn, from its open GeoJSON. */
export async function planfriProjects(site: string): Promise<ExistingProject[]> {
  const key = `planfri-${hash(site)}`;
  const hit = cached<ExistingProject[]>(key, 10 * 60_000);
  if (hit) return hit;
  try {
    const body = await getJson<{
      features: {
        geometry: { type: string; coordinates: number[] | number[][] | number[][][] } | null;
        properties: { id: string; title: string; categories: string[] };
      }[];
    }>(`${site}/api/data/prosjekter.geojson`);
    const projects = body.features.flatMap((feature): ExistingProject[] => {
      const geometry = feature.geometry;
      if (!geometry) return [];
      const flip = ([lng, lat]: number[]): Point => [lat, lng];
      const base = { id: feature.properties.id, title: feature.properties.title, categories: feature.properties.categories ?? [] };
      if (geometry.type === "LineString")
        return [{ ...base, geometryType: "line", geometry: (geometry.coordinates as number[][]).map(flip) }];
      if (geometry.type === "Polygon")
        return [{ ...base, geometryType: "area", geometry: (geometry.coordinates as number[][][])[0].slice(0, -1).map(flip) }];
      if (geometry.type === "Point")
        return [{ ...base, geometryType: "area", geometry: [flip(geometry.coordinates as number[])] }];
      return [];
    });
    return keep(key, projects);
  } catch {
    return [];
  }
}

// ----------------------------------------------------------- the drawing

/** A box around places, in degrees, padded by `km`. */
export function boxAround(points: Point[], km: number) {
  const lats = points.map((p) => p[0]);
  const lngs = points.map((p) => p[1]);
  const dLat = km / 111;
  const dLng = km / (111 * Math.cos((Math.max(...lats) * Math.PI) / 180));
  return [Math.min(...lats) - dLat, Math.min(...lngs) - dLng, Math.max(...lats) + dLat, Math.max(...lngs) + dLng]
    .map((value) => value.toFixed(5))
    .join(",");
}

/** A place's frame from the map's places (a county or city), for `near`. */
async function frameOf(name: string): Promise<string | { error: string }> {
  const place = placeList.find((item) => foldName(item.name) === foldName(name));
  if (place) return place.extent.join(",");
  const found = await findPlace(name, { kind: "any" });
  if ("error" in found) return found;
  return boxAround([found.point], 20);
}

/** Overpass filters for a line kind's ways, each with `(bbox)` to fill in. */
function kindFilters(kind: LineKind, small: boolean): string[] {
  const life = "construction|proposed|disused|abandoned";
  switch (kind) {
    case "rail":
      return [`way["railway"~"^(rail|narrow_gauge|preserved|${life})$"]`, `way["construction:railway"]`, `way["proposed:railway"]`];
    case "metro":
      return [`way["railway"~"^(subway|${life})$"]`, `way["construction:railway"="subway"]`, `way["proposed:railway"="subway"]`];
    case "tram":
      return [`way["railway"~"^(tram|light_rail|${life})$"]`, `way["construction:railway"~"^(tram|light_rail)$"]`, `way["proposed:railway"~"^(tram|light_rail)$"]`];
    case "road": {
      const classes = small
        ? "motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|unclassified|residential|busway|construction|proposed"
        : "motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|construction|proposed";
      return [`way["highway"~"^(${classes})$"]`, `way["construction:highway"]`, `way["proposed:highway"]`];
    }
    case "cycle":
      return [`way["highway"~"^(cycleway|footway|path|pedestrian|residential|unclassified|tertiary|living_street|service|construction|proposed)$"]`];
    case "power":
      return [`way["power"~"^(line|minor_line|cable|construction|proposed)$"]`, `way["construction:power"]`, `way["proposed:power"]`];
    case "any":
      return [`way["railway"]`, `way["highway"]`, `way["power"]`];
  }
}

const quote = (text: string) => text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const nameTagKeys = ["name", "official_name", "alt_name", "old_name", "short_name", "tunnel:name", "bridge:name", "construction:name", "proposed:name", "name:no", "name:nb"];

/** The ways carrying a name, in Norway or near a place, as far along as `status` says. */
async function waysNamed(
  name: string,
  kind: LineKind,
  near?: string,
  status?: WayStatus,
): Promise<OsmWay[] | { error: string }> {
  let scope = "(area.no)";
  let head = `area["ISO3166-1"="NO"][admin_level=2]->.no;`;
  if (near) {
    const frame = await frameOf(near);
    if (typeof frame !== "string") return frame;
    scope = `(${frame})`;
    head = "";
  }
  const variants = [...new Set([name, name[0].toLocaleUpperCase("nb") + name.slice(1)])];
  const statements = variants.flatMap((value) => nameTagKeys.map((key) => `way["${key}"="${quote(value)}"]${scope};`));
  const elements = await overpass(`[out:json][timeout:120];${head}(${statements.join("")});out body geom;`);
  const ways = waysIn(elements).filter((way) => {
    const fits = classifyWay(way.tags, kind);
    return wayFits(kind, fits) && wayHasStatus(fits, status);
  });
  if (!ways.length)
    return { error: `No ${kind === "any" ? "" : `${kind} `}ways named «${name}»${status ? ` (${status})` : ""} in OpenStreetMap${near ? ` near ${near}` : ""}; search with \`osm\`` };
  return ways;
}

/** The network of a kind around places, for routing. */
async function networkAround(kind: LineKind, points: Point[]): Promise<OsmWay[]> {
  const lats = points.map((p) => p[0]);
  const lngs = points.map((p) => p[1]);
  const span = distanceKm([Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]);
  const pad = Math.max(3, span * 0.15);
  const box = boxAround(points, pad);
  const small = span < 25;
  const filters = kindFilters(kind, small).map((filter) => `${filter}(${box});`).join("");
  return waysIn(await overpass(`[out:json][timeout:150];(${filters});out body geom;`));
}

/** The building at a spot: the one holding it, or the nearest within 25 m. */
async function buildingAt(point: Point): Promise<{ id: string; tags: OsmTags; ways: OsmWay[] } | null> {
  const [lat, lng] = point;
  const elements = await overpass(
    `[out:json][timeout:60];(way(around:40,${lat},${lng})["building"];rel(around:40,${lat},${lng})["building"];);out body geom;`,
    7 * day,
  );
  type Candidate = { id: string; tags: OsmTags; ways: OsmWay[]; ring: Point[] };
  const found = await Promise.all(
    elements.map(async (element): Promise<Candidate | null> => {
      if (element.type === "way") {
        const way = wayOf(element);
        const ring = way && ringsOf([way])[0];
        return way && ring ? { id: `w${way.id}`, tags: way.tags, ways: [way], ring } : null;
      }
      if (element.type !== "relation") return null;
      const full = await osmElement(`r${element.id}`);
      const outer = full.ways.filter((way) => (full.roles.get(way.id) ?? "outer") !== "inner");
      const ring = ringsOf(outer)[0];
      return ring ? { id: `r${element.id}`, tags: full.tags, ways: outer, ring } : null;
    }),
  );
  const candidates = found.filter((item): item is Candidate => !!item);
  const holding = candidates.filter((item) => insidePolygon(point, item.ring)).sort((a, b) => ringArea(a.ring) - ringArea(b.ring));
  if (holding[0]) return holding[0];
  return null;
}

export type Resolved = {
  drawing: Drawing;
  assessment: DrawingAssessment;
  regions: Region[];
  existing: ExistingProject[];
  /** How a plan drawing was put on the map, line by line, for the agent. */
  report?: string[];
  /** A plan drawing laid over the map with the result, for the agent to look at. */
  overlay?: string;
};

/** Who `named` counts as bearing the project out: its title's or programme's names and numbers. */
const namedBy = (facts: DrawingFacts) => (tags: OsmTags) =>
  namedIn(tags, facts.title) || (facts.partOf ? namedIn(tags, facts.partOf) : false);

/**
 * A drawing built from what its spec names, graded against the project's
 * facts and Planfri's projects (`site`'s), with `except` its own id when
 * it's a change.
 */
export async function resolveDrawing(
  spec: DrawingSpec,
  facts: DrawingFacts,
  { site, except, folder = process.cwd() }: { site: string; except?: string; folder?: string },
): Promise<Resolved | { error: string }> {
  const existing = planfriProjects(site);
  const named = namedBy(facts);
  const kind = spec.method === "follow" || spec.method === "name" ? spec.kind : kindFor(facts.categories);
  const place = (via: Via) => findPlace(via, { kind, city: facts.city });
  let drawing: Drawing | { error: string };
  let report: string[] | undefined;
  let overlay: string | undefined;
  try {
    switch (spec.method) {
      case "plan": {
        // Loaded here, as it loads this module.
        const { resolvePlanDrawing } = await import("./research-plan");
        const built = await resolvePlanDrawing(spec.pieces, { city: facts.city, kind, title: facts.title || "drawing" }, folder);
        if ("error" in built) return built;
        ({ drawing, report, overlay } = built);
        break;
      }
      case "plot":
        drawing = await plotsDrawing(spec.plots);
        break;
      case "layer":
        drawing = await layerDrawing(spec.url, spec.where, facts);
        break;
      case "nvdb":
        drawing = await nvdbDrawing(spec.id, facts);
        break;
      case "osm": {
        // The elements asked for while the ends are looked up.
        const relationAsked = spec.ids[0][0] === "r";
        const asked = relationAsked
          ? osmElement(spec.ids[0])
          : overpass(`[out:json][timeout:90];way(id:${spec.ids.map((id) => id.slice(1)).join(",")});out body geom;`);
        asked.catch(() => {});
        const ends = spec.from && spec.to ? await Promise.all([place(spec.from), place(spec.to)]) : [];
        for (const end of ends) if ("error" in end) return end;
        const found = ends as FoundPlace[];
        if (relationAsked) {
          const { tags, ways, relation, roles } = await (asked as ReturnType<typeof osmElement>);
          const type = relation?.tags.type;
          const areaLike = type === "multipolygon" || type === "boundary" || (type !== "route" && type !== "route_master" && !ways.some((way) => classifyWay(way.tags)));
          if (areaLike) {
            const outer = ways.filter((way) => (roles.get(way.id) ?? "outer") !== "inner");
            drawing = areaFromWays(outer, { method: "osm", id: spec.ids[0], tags, named: named(tags), kind: tags.building ? "building" : "area" });
          } else {
            // A route's own ways, not its stops and platforms.
            const lines = ways.filter((way) => !/stop|platform/.test(roles.get(way.id) ?? ""));
            drawing = lineFromWays(lines, {
              method: "osm",
              from: found[0]?.point,
              to: found[1]?.point,
              places: found,
              named: (wayTags) => named(wayTags) || named(tags),
            });
          }
        } else {
          const ways = waysIn(await (asked as ReturnType<typeof overpass>));
          if (!ways.length) return { error: `OpenStreetMap has none of ${spec.ids.join(", ")}` };
          const closed = ways.every((way) => way.nodes[0] === way.nodes.at(-1)) && !ways.some((way) => classifyWay(way.tags));
          drawing = closed
            ? areaFromWays(ways, {
                method: "osm",
                id: spec.ids.join("+"),
                tags: ways[0].tags,
                named: ways.some((way) => named(way.tags)),
                kind: ways[0].tags.building ? "building" : "area",
              })
            : lineFromWays(ways, { method: "osm", from: found[0]?.point, to: found[1]?.point, places: found, named });
        }
        break;
      }
      case "name": {
        // The ways asked for while the ends are looked up.
        const asked = waysNamed(spec.name, spec.kind, spec.near, spec.status);
        asked.catch(() => {});
        const ends = spec.from && spec.to ? await Promise.all([place(spec.from), place(spec.to)]) : [];
        for (const end of ends) if ("error" in end) return end;
        const found = ends as FoundPlace[];
        const ways = await asked;
        if ("error" in ways) return ways;
        drawing = lineFromWays(ways, {
          method: "name",
          from: found[0]?.point,
          to: found[1]?.point,
          places: found,
          named: (tags) => wayMatches(tags, { name: spec.name }) || named(tags),
        });
        break;
      }
      case "follow": {
        const stops = await Promise.all(spec.via.map(place));
        for (const stop of stops) if ("error" in stop) return stop;
        const found = stops as FoundPlace[];
        const network = await networkAround(spec.kind, found.map((stop) => stop.point));
        drawing = routeAlong(network, found, {
          kind: spec.kind,
          name: spec.name,
          ref: spec.ref,
          prefer: preferredLifecycles(facts.phase),
          named,
        });
        break;
      }
      case "sketch": {
        const stops = await Promise.all(spec.via.map(place));
        for (const stop of stops) if ("error" in stop) return stop;
        drawing = sketchLine(stops as FoundPlace[]);
        break;
      }
      case "dot": {
        // An address if it is one, else a place by name, or [lat, lng].
        const located = typeof spec.at === "string" ? await locateAddress(spec.at) : undefined;
        const at: FoundPlace | { error: string } =
          located && typeof located !== "string"
            ? { asked: spec.at as string, found: located.name, point: located.point }
            : await findPlace(spec.at, { kind: "any", city: facts.city });
        if ("error" in at)
          return { error: typeof located === "string" ? `${located}; nor a place by that name: ${at.error}` : at.error };
        drawing = {
          shape: "dot",
          points: [at.point],
          method: "dot",
          parts: [{ kind: "address", names: [at.found], refs: [], size: 0, ids: [], named: true }],
          gap: 0,
          leftOut: 0,
          places: [at],
          notes: [],
        };
        break;
      }
      default: {
        const located = await locateAddress(spec.address);
        if (typeof located === "string") return { error: located };
        const at: FoundPlace = { asked: spec.address, found: located.name, point: located.point };
        const building = await buildingAt(located.point);
        if (!building)
          return { error: `No building outline at ${located.name} in OpenStreetMap; use "plot" (the property) or "dot"` };
        drawing = { ...areaFromWays(building.ways, { method: "building", id: building.id, tags: building.tags, named: true, kind: "building" }) } as Drawing;
        if (!("error" in drawing)) drawing.places = [at];
      }
    }
  } catch (error) {
    return { error: (error as Error).message };
  }
  if ("error" in drawing) return drawing;
  const regions = (await Promise.all(regionSpots(drawing).map(regionAt))).filter((r): r is Region => !!r);
  const projects = await existing;
  return {
    drawing,
    assessment: assessDrawing(drawing, facts, projects, regions, except),
    regions,
    existing: projects,
    ...(report && { report }),
    ...(overlay && { overlay }),
  };
}

// ------------------------------------------------------------- properties

/** A property's outline by its number: "3909-4067/15" (municipality-gnr/bnr), or "4067/15, Larvik". */
async function plotByNumber(text: string): Promise<{ ring: Point[]; id: string } | { error: string } | null> {
  const match = /^(?:(\d{4})\s*[-–/ ]\s*)?(\d{1,5})\s*\/\s*(\d{1,5})(?:\s*\/\s*(\d{1,4}))?(?:\s*,\s*(.+))?$/.exec(text.trim());
  if (!match) return null;
  const [, number, gnr, bnr, fnr, municipality] = match;
  let kommune = number;
  if (!kommune) {
    if (!municipality) return { error: `"${text}": give the municipality, "${gnr}/${bnr}, Larvik" or "3909-${gnr}/${bnr}"` };
    const url = `https://ws.geonorge.no/kommuneinfo/v1/sok?knavn=${encodeURIComponent(municipality)}`;
    const found = await kartverket(() => getJson<{ kommuner?: { kommunenummer: string; kommunenavnNorsk: string }[] }>(url)).catch(() => null);
    const hit = found?.kommuner?.find((k) => foldName(k.kommunenavnNorsk) === foldName(municipality)) ?? found?.kommuner?.[0];
    if (!hit) return { error: `No municipality «${municipality}» in Kartverket's register` };
    kommune = hit.kommunenummer;
  }
  const url = new URL("https://ws.geonorge.no/eiendom/v1/geokoding");
  url.search = new URLSearchParams({
    kommunenummer: kommune,
    gardsnummer: gnr,
    bruksnummer: bnr,
    ...(fnr && { festenummer: fnr }),
    omrade: "true",
    utkoordsys: "4258",
  }).toString();
  const body = await kartverket(() =>
    getJson<{ features?: { geometry?: { type: string; coordinates: number[][][] | number[][][][] } }[] }>(url.href),
  ).catch(() => null);
  const rings = (body?.features ?? []).flatMap((feature) => {
    const geometry = feature.geometry;
    if (!geometry) return [];
    const polygons = geometry.type === "MultiPolygon" ? (geometry.coordinates as number[][][][]) : [geometry.coordinates as number[][][]];
    return polygons.map((polygon) => polygon[0].map(([lng, lat]): Point => [lat, lng]).slice(0, -1));
  });
  if (!rings.length) return { error: `Kartverket has no property ${kommune}-${gnr}/${bnr}${fnr ? `/${fnr}` : ""}` };
  // A property in several pieces (teiger): its largest.
  rings.sort((a, b) => ringArea(b) - ringArea(a));
  return { ring: rings[0], id: `${kommune}-${gnr}/${bnr}${fnr ? `/${fnr}` : ""}` };
}

/**
 * Properties joined into one outline: each by its address or number, laid
 * side by side on a fine grid and traced round. Properties that don't
 * touch leave all but the largest patch out, which the grade says.
 */
async function plotsDrawing(plots: string[]): Promise<Drawing | { error: string }> {
  const found: { ring: Point[]; id: string; place: FoundPlace }[] = [];
  for (const plot of plots) {
    const numbered = await plotByNumber(plot);
    if (numbered && "error" in numbered) return numbered;
    if (numbered) {
      found.push({ ...numbered, place: { asked: plot, found: numbered.id, point: centroidOf(numbered.ring) } });
      continue;
    }
    const located = await locateAddress(plot);
    if (typeof located === "string") return { error: located };
    const at = await plotAt(located.point);
    if (!at) return { error: `Kartverket has no property at ${located.name}; use "building" or "dot"` };
    found.push({ ...at, place: { asked: plot, found: `${at.id} (${located.name})`, point: located.point } });
  }
  // Two addresses on one property count it once.
  for (let i = found.length - 1; i > 0; i--)
    if (found.findIndex((plot) => plot.id === found[i].id) < i) found.splice(i, 1);
  const sizes = found.map((plot) => ringArea(plot.ring));
  let outline = found[0].ring;
  let kept = sizes[0];
  if (found.length > 1) {
    const { joinRings } = await import("./research-plan");
    const joined = joinRings(found.map((plot) => plot.ring));
    outline = joined.ring;
    kept = ringArea(outline);
  }
  const total = sizes.reduce((sum, size) => sum + size, 0);
  return {
    shape: "area",
    points: simplifyRing(outline),
    method: "plot",
    parts: [
      { kind: "plot", names: found.map((plot) => plot.id), refs: [], size: Math.min(kept, total), ids: [], named: true },
      ...(kept < total * 0.85 ? [{ kind: "plot" as const, names: [], refs: [], size: total - kept, ids: [], named: false }] : []),
    ],
    gap: 0,
    leftOut: 0,
    places: found.map((plot) => plot.place),
    notes: [found.length > 1 ? `Eiendommene ${found.map((plot) => plot.id).join(", ")} slått sammen` : `Eiendommen ${found[0].id}, ikke bygningen`],
  };
}

// --------------------------------------------------------------- layers

type LayerFeature = { attributes: Record<string, unknown>; geometry: { type: string; coordinates: unknown } | null };

/** Who publishes a hosted ArcGIS layer: its item's owner, when ArcGIS Online knows it. */
type LayerItem = { owner?: string; title?: string; modified?: number };
async function layerOwner(url: string): Promise<LayerItem> {
  const service = url.replace(/\/\d+$/, "");
  const info = await getJson<{ serviceItemId?: string }>(`${service}?f=json`).catch((): { serviceItemId?: string } => ({}));
  if (!info.serviceItemId) return {};
  return getJson<LayerItem>(`https://www.arcgis.com/sharing/rest/content/items/${info.serviceItemId}?f=json`).catch((): LayerItem => ({}));
}

/** Points as a Track for `alignWays`: shared spots as shared nodes. */
function tracksOf(lines: Point[][]) {
  const ids = new Map<string, number>();
  const node = ([lat, lng]: Point) => {
    const key = `${lat.toFixed(6)},${lng.toFixed(6)}`;
    if (!ids.has(key)) ids.set(key, ids.size + 1);
    return ids.get(key)!;
  };
  return lines.map((points, i): OsmWay => ({ id: i + 1, points, nodes: points.map(node), tags: {} }));
}

/** A public map layer's features (ArcGIS REST), those `where` picks: lines joined, or the largest area. */
async function layerDrawing(url: string, where: string | undefined, facts: DrawingFacts): Promise<Drawing | { error: string }> {
  const query = new URLSearchParams({ where: where ?? "1=1", outFields: "*", outSR: "4326", f: "geojson", resultRecordCount: "200" });
  type Body = { features?: { properties?: Record<string, unknown>; geometry: LayerFeature["geometry"] }[]; error?: { message: string } };
  let body: Body;
  try {
    body = await getJson<Body>(`${url}/query?${query}`, {}, 60_000);
  } catch (error) {
    return { error: `The layer didn't answer: ${(error as Error).message}` };
  }
  if (body.error) return { error: `The layer answered: ${body.error.message}` };
  const [meta, owner] = await Promise.all([
    getJson<{ name?: string }>(`${url}?f=json`).catch((): { name?: string } => ({})),
    layerOwner(url),
  ]);
  const features = body.features ?? [];
  if (!features.length) return { error: `No features in ${url}${where ? ` where ${where}` : ""}` };
  if (features.length >= 200) return { error: `More than 200 features: pick the project's with "where"` };
  // Its names: the features' own, the layer's and its map's (a trusted layer titled for the project names all it holds).
  const values = [
    ...features.flatMap((f) => Object.values(f.properties ?? {}).filter((v): v is string => typeof v === "string")),
    ...[meta.name, owner.title].filter((v): v is string => Boolean(v)),
  ];
  const org = ownerOrg(owner.owner);
  const named = Boolean(org) && layerNamed(values, facts.title);
  const flip = (coords: number[][]) => coords.map(([lng, lat]): Point => [lat, lng]);
  const lines: Point[][] = [];
  const rings: Point[][] = [];
  for (const { geometry } of features) {
    if (!geometry) continue;
    const c = geometry.coordinates as never;
    if (geometry.type === "LineString") lines.push(flip(c));
    else if (geometry.type === "MultiLineString") for (const line of c as number[][][]) lines.push(flip(line));
    else if (geometry.type === "Polygon") rings.push(flip((c as number[][][])[0]).slice(0, -1));
    else if (geometry.type === "MultiPolygon") for (const polygon of c as number[][][][]) rings.push(flip(polygon[0]).slice(0, -1));
  }
  const names = [meta.name, owner.title].filter((v): v is string => Boolean(v)).slice(0, 1);
  const who = org ?? owner.owner ?? new URL(url).host;
  const note = `Kartlaget «${names[0] ?? url}» (${who}${owner.modified ? `, endret ${new Date(owner.modified).toISOString().slice(0, 10)}` : ""}), ${features.length} objekt${features.length > 1 ? "er" : ""}`;
  if (lines.length) {
    const line = alignWays(tracksOf(lines), 400);
    if (line.length < 2) return { error: "The layer's lines make no line" };
    return {
      shape: "line",
      points: line,
      method: "layer",
      parts: [{ kind: "layer", names: [`${names[0] ?? "kartlag"} (${who})`], refs: [], size: pathLength(line), ids: [url], named }],
      gap: 0,
      leftOut: Math.max(0, lines.reduce((sum, l) => sum + pathLength(l), 0) - pathLength(line) * 1.05),
      places: [],
      notes: [note],
    };
  }
  if (!rings.length) return { error: "The layer has no lines or areas there (points can't be drawn)" };
  rings.sort((a, b) => ringArea(b) - ringArea(a));
  const total = rings.reduce((sum, ring) => sum + ringArea(ring), 0);
  return {
    shape: "area",
    points: simplifyRing(rings[0]),
    method: "layer",
    parts: [
      { kind: "layer", names: [`${names[0] ?? "kartlag"} (${who})`], refs: [], size: ringArea(rings[0]), ids: [url], named },
      ...(rings.length > 1 ? [{ kind: "layer" as const, names: [], refs: [], size: total - ringArea(rings[0]), ids: [], named: false }] : []),
    ],
    gap: 0,
    leftOut: 0,
    places: [],
    notes: [note, ...(rings.length > 1 ? [`Har ${rings.length} deler; den største er tatt med`] : [])],
  };
}

// ------------------------------------------------------------------ NVDB

export const nvdbApi = "https://nvdbapiles.atlas.vegvesen.no";
type NvdbObject = {
  id: number;
  egenskaper?: { navn: string; verdi?: unknown }[];
  geometri?: { wkt?: string };
  lokasjon?: { lengde?: number };
};
const nvdbProps = (object: NvdbObject) =>
  Object.fromEntries((object.egenskaper ?? []).filter((e) => e.verdi !== undefined).map((e) => [e.navn, e.verdi])) as Record<string, unknown>;

/** WKT's lines or rings, as `[lat, lng]` (NVDB gives latitude first in EPSG:4326). */
export function wktParts(wkt: string): { lines: Point[][]; rings: Point[][] } {
  const body = wkt.replace(/^\w+(\s+Z)?\s*/i, "");
  const groups = [...body.matchAll(/\(([^()]+)\)/g)].map((m) =>
    m[1].split(",").map((pair) => pair.trim().split(/\s+/).slice(0, 2).map(Number) as Point),
  );
  return /^\s*(MULTI)?POLYGON/i.test(wkt) ? { lines: [], rings: groups.map((ring) => ring.slice(0, -1)) } : { lines: groups, rings: [] };
}

/** Statens vegvesen's road projects (Veganlegg, type 30), kept a day: name, status and geometry. */
export async function nvdbProjects(): Promise<{ id: number; name: string; status: string; kind: string; wkt: string }[]> {
  const key = "nvdb-veganlegg";
  const hit = cached<{ id: number; name: string; status: string; kind: string; wkt: string }[]>(key, day);
  if (hit) return hit;
  const all: { id: number; name: string; status: string; kind: string; wkt: string }[] = [];
  let url: string | undefined = `${nvdbApi}/vegobjekter/api/v4/vegobjekter/30?inkluder=egenskaper,geometri&srid=4326&antall=1000`;
  while (url) {
    const body: { objekter?: NvdbObject[]; metadata?: { neste?: { href?: string } } } = await getJson(url, { headers: { "X-Client": "planfri-research" } }, 90_000);
    for (const object of body.objekter ?? []) {
      const props = nvdbProps(object);
      all.push({ id: object.id, name: String(props.Navn ?? ""), status: String(props.Status ?? ""), kind: String(props["Type prosjekt"] ?? ""), wkt: object.geometri?.wkt ?? "" });
    }
    const next = body.objekter?.length ? body.metadata?.neste?.href : undefined;
    url = next ? (next.includes("srid") ? next : `${next}&srid=4326`) : undefined;
  }
  return keep(key, all);
}

async function nvdbDrawing(id: number, facts: DrawingFacts): Promise<Drawing | { error: string }> {
  const object = (await nvdbProjects()).find((item) => item.id === id);
  if (!object) return { error: `NVDB has no Veganlegg ${id}; find it with \`layers <words>\`` };
  const { lines, rings } = wktParts(object.wkt);
  const named = layerNamed([object.name], facts.title) || namedIn({ name: object.name }, facts.title);
  const part = { kind: "layer" as const, names: [object.name], refs: [], ids: [String(id)], named };
  const note = `NVDB Veganlegg ${id}: «${object.name}» (${object.status || "uten status"}${object.kind ? `, ${object.kind.toLowerCase()}` : ""})`;
  if (rings.length) {
    rings.sort((a, b) => ringArea(b) - ringArea(a));
    return { shape: "area", points: simplifyRing(rings[0]), method: "nvdb", parts: [{ ...part, size: ringArea(rings[0]) }], gap: 0, leftOut: 0, places: [], notes: [note] };
  }
  const line = alignWays(tracksOf(lines), 400);
  if (line.length < 2) return { error: `NVDB's Veganlegg ${id} has no geometry to draw` };
  return { shape: "line", points: line, method: "nvdb", parts: [{ ...part, size: pathLength(line) }], gap: 0, leftOut: 0, places: [], notes: [note] };
}

/**
 * Map layers a project's developer (or another) publishes, by words: ArcGIS
 * Online's public feature layers and web maps, and Statens vegvesen's road
 * projects in NVDB, each with the `drawing` that takes it.
 */
export async function searchLayers(words: string): Promise<string> {
  const q = `${words} (type:"Feature Service" OR type:"Map Service" OR type:"Web Map")`;
  const [arcgis, nvdb] = await Promise.all([
    getJson<{ results?: { id: string; type: string; title: string; owner: string; url?: string; modified?: number; snippet?: string }[] }>(
      `https://www.arcgis.com/sharing/rest/search?${new URLSearchParams({ f: "json", num: "12", q })}`,
    ).catch(() => ({ results: [] })),
    nvdbProjects().catch(() => []),
  ]);
  const out: string[] = [];
  const wanted = foldName(words).split(" ").filter((word) => word.length >= 3);
  const nvdbHits = nvdb
    .filter((item) => {
      const name = foldName(item.name);
      return wanted.length && wanted.every((word) => name.includes(word));
    })
    .slice(0, 8);
  if (nvdbHits.length) {
    out.push("NVDB (Statens vegvesen's road projects):");
    for (const item of nvdbHits) {
      const { lines, rings } = wktParts(item.wkt);
      const what = rings.length ? `area ${Math.round(ringArea(rings[0])).toLocaleString("nb-NO")} m²` : `line ${formatLength(lines.reduce((sum, l) => sum + pathLength(l), 0))}`;
      out.push(`  ${item.id}  ${item.name} · ${item.status || "?"}${item.kind ? ` · ${item.kind}` : ""} · ${what}`);
      out.push(`     "drawing": { "nvdb": ${item.id} }`);
    }
  }
  const items = arcgis.results ?? [];
  if (items.length) out.push("ArcGIS Online (public layers and maps):");
  for (const item of items) {
    const org = ownerOrg(item.owner);
    const date = item.modified ? new Date(item.modified).toISOString().slice(0, 10) : "?";
    out.push(`  ${item.title} · ${item.type} · ${org ? `${org} (${item.owner})` : item.owner} · ${date}`);
    let layers: { url: string; name: string; type?: string }[] = [];
    if (item.type === "Web Map") {
      const data = await getJson<{ operationalLayers?: { title?: string; url?: string; layers?: { title?: string; url?: string }[] }[] }>(
        `https://www.arcgis.com/sharing/rest/content/items/${item.id}/data?f=json`,
      ).catch(() => ({}) as { operationalLayers?: [] });
      layers = (data.operationalLayers ?? [])
        .flatMap((layer) => [layer, ...(layer.layers ?? [])])
        .filter((layer): layer is { title: string; url: string } => Boolean(layer.url && /\/(FeatureServer|MapServer)\/\d+$/.test(layer.url)))
        .map((layer) => ({ url: layer.url, name: layer.title }));
    } else if (item.url) {
      const service = await getJson<{ layers?: { id: number; name: string; geometryType?: string }[] }>(`${item.url}?f=json`).catch(() => ({}) as { layers?: [] });
      layers = (service.layers ?? []).map((layer) => ({ url: `${item.url!.replace(/\/$/, "")}/${layer.id}`, name: layer.name, type: layer.geometryType?.replace("esriGeometry", "").toLowerCase() }));
    }
    for (const layer of layers.slice(0, 6)) {
      out.push(`     ${layer.name}${layer.type ? ` (${layer.type})` : ""}: "drawing": { "layer": "${layer.url}" }`);
    }
    if (layers.length > 6) out.push(`     … ${layers.length - 6} more layers`);
  }
  if (!out.length) return `No public map layers or NVDB road projects for «${words}»; try other words (the developer's name for it, a place)`;
  out.push(`A layer of many features: pick the project's with "where", as the layer's fields name it ("parsell = 'E16 Skaret-Høgkastet'"); see them with \`layers --fields <layer url>\`.`);
  return out.join("\n");
}

/** A layer's fields and its first features' values, to write a `where` with. */
export async function layerFields(url: string): Promise<string> {
  const [meta, body] = await Promise.all([
    getJson<{ name?: string; geometryType?: string; fields?: { name: string; type: string }[] }>(`${url}?f=json`),
    getJson<{ features?: { attributes: Record<string, unknown> }[] }>(
      `${url}/query?${new URLSearchParams({ where: "1=1", outFields: "*", returnGeometry: "false", f: "json", resultRecordCount: "40" })}`,
    ).catch(() => ({ features: [] })),
  ]);
  const out = [`${meta.name ?? url} (${meta.geometryType?.replace("esriGeometry", "") ?? "?"})`];
  const fields = (meta.fields ?? []).filter((field) => !/^(OBJECTID|FID|Shape|GlobalID|SHAPE)/i.test(field.name));
  out.push(`Fields: ${fields.map((field) => field.name).join(", ")}`);
  for (const feature of body.features ?? []) {
    const shown = Object.entries(feature.attributes).filter(([name, value]) => value !== null && value !== "" && fields.some((field) => field.name === name));
    out.push(`  ${shown.map(([name, value]) => `${name}=${String(value).slice(0, 50)}`).join(" · ")}`);
  }
  return out.join("\n");
}

// --------------------------------------------------------------- preview

const fontDir = join(import.meta.dir, "..", "assets", "fonts");
const tileUrl = (z: number, x: number, y: number) =>
  `https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/${z}/${y}/${x}.png`;

const world = ([lat, lng]: Point): [number, number] => {
  const sin = Math.sin((lat * Math.PI) / 180);
  return [(lng + 180) / 360, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
};

async function tile(z: number, x: number, y: number): Promise<Buffer | null> {
  const path = join(cacheDir, "tiles", `${z}-${x}-${y}.png`);
  try {
    if (Date.now() - statSync(path).mtimeMs < 30 * day) return readFileSync(path);
  } catch {}
  try {
    const response = await fetch(tileUrl(z, x, y), { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    mkdirSync(join(cacheDir, "tiles"), { recursive: true });
    writeFileSync(path, bytes);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * A window on the map: tiles of `zoom`, scaled by `scale` (at most 1, so
 * nothing is blown up), `left` and `top` in the scaled map's pixels.
 */
export type Frame = { zoom: number; scale: number; left: number; top: number; width: number; height: number };

/**
 * The zoom and window that show `points` within `width` × `height`, padded,
 * clear of `top` pixels (a header) above them.
 */
export function frameFor(points: Point[], width: number, height: number, maxZoom = 17, minSpan = 0.000012, top = 0): Frame {
  const xy = points.map(world);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of xy) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const spanX = Math.max(x1 - x0, minSpan * 0.5);
  const spanY = Math.max(y1 - y0, minSpan * 0.5);
  const fit = Math.log2(Math.min((width * 0.82) / (spanX * 256), ((height - top) * 0.8) / (spanY * 256)));
  // A zoom between two of the tiles' is the next one's, shrunk, while its
  // labels stay readable; else the one below, as it is.
  let zoom = Math.max(4, Math.min(maxZoom, Math.ceil(fit)));
  let scale = Math.min(1, 2 ** (fit - zoom));
  if (scale < 0.62) {
    zoom = Math.max(4, zoom - 1);
    scale = 1;
  }
  const size = 256 * 2 ** zoom * scale;
  const cx = ((x0 + x1) / 2) * size;
  const cy = ((y0 + y1) / 2) * size;
  return { zoom, scale, left: Math.round(cx - width / 2), top: Math.round(cy - (height + top) / 2), width, height };
}

/** A point's pixel in a frame. */
export function pixelIn(frame: Frame, point: Point): [number, number] {
  const size = 256 * 2 ** frame.zoom * frame.scale;
  const [x, y] = world(point);
  return [x * size - frame.left, y * size - frame.top];
}

/** The base map for a frame, as PNG. */
export async function baseMap(frame: Frame): Promise<Buffer> {
  if (frame.scale < 1) {
    // The tiles' own zoom, the window as large, then shrunk to the frame.
    const full = {
      ...frame,
      scale: 1,
      left: Math.round(frame.left / frame.scale),
      top: Math.round(frame.top / frame.scale),
      width: Math.round(frame.width / frame.scale),
      height: Math.round(frame.height / frame.scale),
    };
    return sharp(await baseMap(full)).resize(frame.width, frame.height, { fit: "fill" }).png().toBuffer();
  }
  const { zoom, left, top, width, height } = frame;
  const [tx0, ty0] = [Math.floor(left / 256), Math.floor(top / 256)];
  const [tx1, ty1] = [Math.floor((left + width - 1) / 256), Math.floor((top + height - 1) / 256)];
  const count = 2 ** zoom;
  const jobs: Promise<{ input: Buffer; left: number; top: number } | null>[] = [];
  for (let tx = tx0; tx <= tx1; tx++)
    for (let ty = ty0; ty <= ty1; ty++) {
      if (ty < 0 || ty >= count) continue;
      jobs.push(
        tile(zoom, ((tx % count) + count) % count, ty).then((input) =>
          input ? { input, left: (tx - tx0) * 256, top: (ty - ty0) * 256 } : null,
        ),
      );
    }
  const tiles = (await Promise.all(jobs)).filter((item): item is NonNullable<typeof item> => !!item);
  const stitched = await sharp({
    create: { width: (tx1 - tx0 + 1) * 256, height: (ty1 - ty0 + 1) * 256, channels: 4, background: "#eef0ee" },
  })
    .composite(tiles)
    .png()
    .toBuffer();
  return sharp(stitched)
    .extract({ left: left - tx0 * 256, top: top - ty0 * 256, width, height })
    .png()
    .toBuffer();
}

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const accent = "#e8175d";

/** The overlay for a frame: Planfri's projects in grey, the drawing over them, its places named. */
function overlay(
  frame: Frame,
  drawing: Pick<Drawing, "shape" | "points" | "places">,
  others: ExistingProject[],
  { ends = true, labels = true }: { ends?: boolean; labels?: boolean } = {},
) {
  const px = (point: Point) => pixelIn(frame, point);
  const path = (points: Point[], close = false) =>
    points.map((point, i) => `${i ? "L" : "M"}${px(point).map((v) => v.toFixed(1)).join(",")}`).join("") + (close ? "Z" : "");
  const parts: string[] = [];
  for (const other of others) {
    if (other.geometry.length === 1) {
      const [x, y] = px(other.geometry[0]);
      parts.push(`<circle cx="${x}" cy="${y}" r="5" fill="#4b5563" stroke="#fff" stroke-width="1.5"/>`);
    } else if (other.geometryType === "area")
      parts.push(`<path d="${path(other.geometry, true)}" fill="#4b5563" fill-opacity="0.12" stroke="#4b5563" stroke-width="2" stroke-dasharray="6 4"/>`);
    else parts.push(`<path d="${path(other.geometry)}" fill="none" stroke="#4b5563" stroke-width="3" stroke-dasharray="7 5" stroke-linecap="round"/>`);
  }
  const { points, shape } = drawing;
  if (shape === "dot") {
    const [x, y] = px(points[0]);
    parts.push(`<circle cx="${x}" cy="${y}" r="9" fill="${accent}" stroke="#fff" stroke-width="3"/>`);
  } else if (shape === "area") {
    parts.push(`<path d="${path(points, true)}" fill="${accent}" fill-opacity="0.22" stroke="#fff" stroke-width="7" stroke-linejoin="round"/>`);
    parts.push(`<path d="${path(points, true)}" fill="none" stroke="${accent}" stroke-width="3.5" stroke-linejoin="round"/>`);
  } else {
    parts.push(`<path d="${path(points)}" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`);
    parts.push(`<path d="${path(points)}" fill="none" stroke="${accent}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`);
    if (ends)
      for (const [label, point] of [["A", points[0]], ["B", points.at(-1)!]] as const) {
        const [x, y] = px(point);
        parts.push(`<circle cx="${x}" cy="${y}" r="10" fill="${accent}" stroke="#fff" stroke-width="2.5"/>`);
        parts.push(`<text x="${x}" y="${y + 4.5}" font-family="IBM Plex Sans" font-weight="600" font-size="13" fill="#fff" text-anchor="middle">${label}</text>`);
      }
  }
  if (labels) {
    // Labels that don't cover each other: the drawing's places first, then
    // the projects beside it, nearest first.
    const taken: [number, number, number, number][] = [];
    const place = (x: number, y: number, value: string, size: number, color: string) => {
      const width = value.length * size * 0.56;
      const box: [number, number, number, number] = [x - 2, y - size, x + width + 2, y + 4];
      if (box[2] > frame.width - 4) {
        box[0] -= width + 16;
        box[2] -= width + 16;
        x -= width + 16;
      }
      if (box[0] < 0 || box[1] < 40 || box[3] > frame.height) return;
      if (taken.some((other) => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1])) return;
      taken.push(box);
      parts.push(text(x, y, value, size, color));
    };
    for (const stop of drawing.places) {
      const [x, y] = px(stop.point);
      parts.push(`<circle cx="${x}" cy="${y}" r="4.5" fill="#111827" stroke="#fff" stroke-width="2"/>`);
      place(x + 8, y + 16, stop.asked, 13, "#111827");
    }
    let named = 0;
    for (const other of others) {
      if (named >= 6 || !other.geometry.length) break;
      const at = other.geometry.length > 2 && other.geometryType === "area" ? centroidOf(other.geometry) : other.geometry[Math.floor(other.geometry.length / 2)];
      const [x, y] = px(at);
      if (x < 0 || y < 0 || x > frame.width || y > frame.height) continue;
      const before = taken.length;
      place(x + 6, y - 6, `Planfri: ${other.title.length > 40 ? `${other.title.slice(0, 38)}…` : other.title}`, 12, "#374151");
      if (taken.length > before) named++;
    }
  }
  return parts.join("");
}

const centroidOf = (points: Point[]): Point => [
  points.reduce((sum, p) => sum + p[0], 0) / points.length,
  points.reduce((sum, p) => sum + p[1], 0) / points.length,
];

/** How far a project lies from the drawing, in metres. */
function apart(other: ExistingProject, drawing: Pick<Drawing, "points" | "shape">) {
  const line = drawing.shape === "dot" ? [drawing.points[0], drawing.points[0]] : drawing.points;
  let best = Infinity;
  const step = Math.max(1, Math.floor(other.geometry.length / 40));
  for (let i = 0; i < other.geometry.length; i += step)
    best = Math.min(best, distanceToLine(other.geometry[i], line, drawing.shape === "area"));
  return best;
}

/** Text with a white halo. */
export function text(x: number, y: number, value: string, size: number, color: string, weight = 600) {
  const body = escape(value);
  return `<text x="${x}" y="${y}" font-family="IBM Plex Sans" font-weight="${weight}" font-size="${size}" fill="${color}" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke">${body}</text>`;
}

export function svgPng(svg: string) {
  return new Resvg(svg, {
    font: {
      fontFiles: [join(fontDir, "IBMPlexSans-Regular.ttf"), join(fontDir, "IBMPlexSans-SemiBold.ttf")],
      loadSystemFonts: false,
      defaultFontFamily: "IBM Plex Sans",
    },
  })
    .render()
    .asPng();
}

/**
 * The preview an agent looks at before sending: the drawing on Kartverket's
 * grey map with Planfri's projects around it, its places named, and for a
 * long line its two ends up close. Returns the PNG's path.
 */
export async function renderPreview(
  resolved: Pick<Resolved, "drawing" | "assessment" | "existing">,
  title: string,
): Promise<string> {
  const { drawing, assessment, existing } = resolved;
  const width = 1000;
  const height = 680;
  const all = [...drawing.points, ...drawing.places.map((place) => place.point)];
  // A dot with the streets and places around it, to see it's in the right part of town.
  const frame = frameFor(all, width, height, drawing.shape === "dot" ? 14 : 17, 0.000012, 38);
  const inView = existing
    .filter((other) =>
      other.geometry.some((point) => {
        const [x, y] = pixelIn(frame, point);
        return x >= 0 && y >= 0 && x <= width && y <= height;
      }),
    )
    .map((other) => ({ other, apart: apart(other, drawing) }))
    .sort((a, b) => a.apart - b.apart)
    .map(({ other }) => other);
  const layers: OverlayOptions[] = [];
  // The base map's tiles fetched while the rest is drawn, the insets' too.
  const base = baseMap(frame);
  base.catch(() => {});
  const head = [
    `<rect x="0" y="0" width="${width}" height="38" fill="#ffffff" fill-opacity="0.92"/>`,
    text(14, 25, `${title} · ${drawingSizeText(drawing)} · ${assessment.grade}`, 16, "#111827"),
    text(width - 14, 25, `zoom ${(frame.zoom + Math.log2(frame.scale)).toFixed(1)}`, 12, "#6b7280", 400).replace("<text ", '<text text-anchor="end" '),
  ].join("");
  layers.push({
    input: svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${overlay(frame, drawing, inView)}${head}</svg>`),
    left: 0,
    top: 0,
  });
  // A long line's ends, up close, where a wrong station or junction shows.
  if (drawing.shape === "line" && frame.zoom <= 13 && pathLength(drawing.points) > 3000) {
    const insetWidth = 300;
    const insetHeight = 210;
    // In the two corners the line crosses least, A's the nearer of them.
    const corners = [
      { left: 12, top: height - insetHeight - 12 },
      { left: width - insetWidth - 12, top: height - insetHeight - 12 },
      { left: 12, top: 50 },
      { left: width - insetWidth - 12, top: 50 },
    ].map((corner) => ({
      ...corner,
      covers: samples(drawing.points, Math.max(50, pathLength(drawing.points) / 200)).filter((point) => {
        const [x, y] = pixelIn(frame, point);
        return x >= corner.left - 10 && x <= corner.left + insetWidth + 10 && y >= corner.top - 10 && y <= corner.top + insetHeight + 10;
      }).length,
    }));
    const [first, second] = corners.toSorted((a, b) => a.covers - b.covers);
    const nearA = (corner: typeof first) => {
      const [x, y] = pixelIn(frame, drawing.points[0]);
      return Math.hypot(corner.left + insetWidth / 2 - x, corner.top + insetHeight / 2 - y);
    };
    const [forA, forB] = nearA(first) <= nearA(second) ? [first, second] : [second, first];
    const insets = await Promise.all(
      ([[0, "A"], [drawing.points.length - 1, "B"]] as const).map(async ([index, label]): Promise<OverlayOptions> => {
        const end = drawing.points[index];
        const near = drawing.points.filter((point) => pathLength([point, end]) < 900);
        const insetFrame = frameFor(near.length > 1 ? near : [end], insetWidth, insetHeight, 16, 0.000012);
        const insetBase = await baseMap(insetFrame);
        const shown = existing.filter((other) => other.geometry.some((point) => pathLength([point, end]) < 3000));
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${insetWidth}" height="${insetHeight}">${overlay(insetFrame, drawing, shown, { labels: false })}<rect x="1" y="1" width="${insetWidth - 2}" height="${insetHeight - 2}" fill="none" stroke="#111827" stroke-width="2"/>${text(10, insetHeight - 10, `${label}: zoom ${(insetFrame.zoom + Math.log2(insetFrame.scale)).toFixed(1)}`, 12, "#111827")}</svg>`;
        const inset = await sharp(insetBase).composite([{ input: svgPng(svg), left: 0, top: 0 }]).png().toBuffer();
        const corner = label === "A" ? forA : forB;
        return { input: inset, left: corner.left, top: corner.top };
      }),
    );
    layers.push(...insets);
  }
  const image = await sharp(await base).composite(layers).png().toBuffer();
  mkdirSync(join(cacheDir, "previews"), { recursive: true });
  const file = join(
    cacheDir,
    "previews",
    `${foldName(title).replace(/[^a-z0-9æøå]+/g, "-").slice(0, 50) || "drawing"}-${hash(JSON.stringify(drawing.points)).slice(0, 6)}.png`,
  );
  writeFileSync(file, image);
  return file;
}

function drawingSizeText(drawing: Pick<Drawing, "shape" | "points">) {
  if (drawing.shape === "line") return formatLength(pathLength(drawing.points));
  if (drawing.shape === "dot") return "dot";
  const area = ringArea(drawing.points);
  return area >= 1e6 ? `${(area / 1e6).toFixed(1)} km²` : `${Math.round(area)} m²`;
}

// ----------------------------------------------------------------- search

/**
 * What OpenStreetMap has by a name, for a drawing to name: relations,
 * lines (ways sharing a name, by kind and phase), and areas, each with the
 * `drawing` that takes it, and the Planfri project already over it.
 */
export async function searchOsm(
  words: string,
  { near, site }: { near?: string; site: string },
): Promise<string> {
  const value = words.trim();
  const variants = [...new Set([value, value[0].toLocaleUpperCase("nb") + value.slice(1)])];
  let head = `area["ISO3166-1"="NO"][admin_level=2]->.no;`;
  let scope = "(area.no)";
  let fuzzy = "";
  if (near) {
    const frame = await frameOf(near);
    if (typeof frame !== "string") return frame.error;
    head = "";
    scope = `(${frame})`;
    // Near a place, any name holding the words.
    fuzzy = ["name", "tunnel:name", "bridge:name", "official_name", "old_name"]
      .flatMap((key) => [`way["${key}"~"${quote(value)}",i]${scope};`, `rel["${key}"~"${quote(value)}",i]${scope};`])
      .join("");
  }
  const exact = variants
    .flatMap((variant) => nameTagKeys.flatMap((key) => [`way["${key}"="${quote(variant)}"]${scope};`, `rel["${key}"="${quote(variant)}"]${scope};`]))
    .join("");
  const [elements, projects, nominatim] = await Promise.all([
    overpass(`[out:json][timeout:120];${head}(${exact}${fuzzy});out body geom 3000;`),
    planfriProjects(site),
    getJson<{ osm_type: string; osm_id: number; category: string; type: string; name: string; display_name: string }[]>(
      `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q: value, format: "jsonv2", countrycodes: "no", limit: "6" })}`,
    ).catch(() => []),
  ]);
  // Lines naming municipalities wait for them, all looked up at once.
  const lines: (string | Promise<string>)[] = [];
  const relations = elements.filter((element) => element.type === "relation");
  const ways = waysIn(elements);
  const regions = new Map<string, Promise<string>>();
  const region = (point: Point) => {
    const key = `${point[0].toFixed(4)},${point[1].toFixed(4)}`;
    if (!regions.has(key)) regions.set(key, regionAt(point).then((found) => (found ? found.municipality : "?")));
    return regions.get(key)!;
  };
  if (relations.length) {
    lines.push("Relations:");
    for (const relation of relations.slice(0, 8)) {
      const tags = relation.tags ?? {};
      const what = [tags.type, tags.route ?? tags.building ?? tags.landuse ?? tags.amenity].filter(Boolean).join("=");
      const bounds = relation.bounds;
      const where = bounds ? Promise.all([region([bounds.minlat, bounds.minlon]), region([bounds.maxlat, bounds.maxlon])]) : null;
      lines.push(
        Promise.resolve(where).then((ends) => `  r${relation.id}  ${namesOf(tags)[0] ?? "(no name)"} (${what}) ${ends ? ends.join(" – ") : ""}`),
      );
      lines.push(`     "drawing": { "osm": "r${relation.id}" }`);
    }
  }
  // Ways by name, kind and phase: a line each.
  const groups = new Map<string, OsmWay[]>();
  const areas: OsmWay[] = [];
  for (const way of ways) {
    const kind = classifyWay(way.tags);
    const closed = way.nodes[0] === way.nodes.at(-1) && !kind;
    if (closed) {
      areas.push(way);
      continue;
    }
    const name = namesOf(way.tags).find((other) => foldName(other).includes(foldName(value))) ?? namesOf(way.tags)[0] ?? "";
    const key = `${name}|${kind?.kind ?? "other"}|${kind?.lifecycle ?? ""}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(way);
  }
  if (groups.size) {
    lines.push("Lines (ways sharing a name):");
    const sorted = [...groups].sort(
      (a, b) => b[1].reduce((sum, way) => sum + pathLength(way.points), 0) - a[1].reduce((sum, way) => sum + pathLength(way.points), 0),
    );
    for (const [key, members] of sorted.slice(0, 8)) {
      const [name, kind, lifecycle] = key.split("|");
      const length = members.reduce((sum, way) => sum + pathLength(way.points), 0);
      const all = members.flatMap((way) => way.points);
      const [south, north] = [all.reduce((a, b) => (b[0] < a[0] ? b : a)), all.reduce((a, b) => (b[0] > a[0] ? b : a))];
      // A Planfri project lying along these ways, of their kind.
      const tracks = members.map((way) => way.points);
      const over = projects.find(
        (project) =>
          project.geometryType === "line" &&
          project.geometry.length > 1 &&
          [kind, "any"].includes(kindFor(project.categories)) &&
          coveredShare(project.geometry, tracks, 150) >= 0.4,
      );
      lines.push(
        Promise.all([region(south), region(north)]).then(
          ([from, to]) =>
            `  ${name || "(no name)"} · ${kind}${lifecycle && lifecycle !== "built" ? `, ${lifecycle}` : ""} · ${members.length} ways, ${formatLength(length)} of track · ${from} – ${to}${over ? ` · Planfri has «${over.title}» (${over.id}) along it` : ""}`,
        ),
      );
      // Several phases under one name: the drawing keeps to this one's.
      const phases = new Set([...groups.keys()].filter((other) => other.startsWith(`${name}|${kind}|`)));
      const status = phases.size > 1 ? (["construction", "proposed"].includes(lifecycle) ? lifecycle : "built") : undefined;
      if (name && kind !== "other")
        lines.push(
          `     "drawing": { "name": "${name}", "kind": "${kind}"${status ? `, "status": "${status}"` : ""}${near ? `, "near": "${near}"` : ""} }`,
        );
      else lines.push(`     "drawing": { "osm": [${members.slice(0, 12).map((way) => `"w${way.id}"`).join(", ")}${members.length > 12 ? ", …" : ""}] }`);
    }
  }
  // Areas and buildings by name, not the roads and tracks Nominatim also knows.
  const nominatimAreas = nominatim.filter(
    (hit) => hit.osm_type !== "node" && !["highway", "railway", "route", "waterway", "power"].includes(hit.category),
  );
  if (areas.length || nominatimAreas.length) {
    lines.push("Areas and features:");
    const seen = new Set<string>();
    for (const way of areas.slice(0, 6)) {
      seen.add(`w${way.id}`);
      const ring = ringsOf([way])[0] ?? [];
      const what = way.tags.building ? `building=${way.tags.building}` : Object.entries(way.tags).find(([k]) => ["landuse", "amenity", "leisure", "place", "construction", "man_made", "aeroway"].includes(k))?.join("=") ?? "";
      lines.push(
        region(ring[0] ?? way.points[0]).then(
          (where) => `  w${way.id}  ${namesOf(way.tags)[0] ?? "(no name)"} (${what}) · ${Math.round(ringArea(ring)).toLocaleString("nb-NO")} m² · ${where}`,
        ),
      );
      lines.push(`     "drawing": { "osm": "w${way.id}" }`);
    }
    for (const hit of nominatimAreas.slice(0, 5)) {
      const id = `${hit.osm_type[0]}${hit.osm_id}`;
      if (seen.has(id) || (id[0] !== "w" && id[0] !== "r")) continue;
      lines.push(`  ${id}  ${hit.name} (${hit.category}=${hit.type}) · ${hit.display_name.split(",").slice(1, 4).join(",").trim()}`);
      lines.push(`     "drawing": { "osm": "${id}" }`);
    }
  }
  // Road numbers aren't names in OSM: a road is routed along by its number.
  if (/^(e|ev|rv|fv|riksvei|fylkesvei)\.?\s?\d+$/i.test(value))
    lines.push(
      `«${value}» reads as a road number: route along it between the stretch's ends, { "follow": "road", "via": ["<from>", "<to>"], "ref": "${value}" }`,
    );
  if (!lines.length)
    return `Nothing named «${value}» in OpenStreetMap${near ? ` near ${near}` : ""}. Try another name (the line's, a tunnel's), --near <place> for names holding the words, or route with "follow".`;
  return (await Promise.all(lines)).join("\n");
}
