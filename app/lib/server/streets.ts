import "server-only";
import { and, inArray, like, lt } from "drizzle-orm";
import { getDb } from "../db/client";
import { externalCache } from "../db/schema";
import { keepsTag } from "../osm-lanes";
import { inOrNear } from "../places";
import { type StreetContent, type StreetWay, blockBounds, blockOf, drawnHighways, shareOut, streetTileZoom } from "../street-tiles";
import { overpassServers } from "./overpass";
import { filedTile } from "./street-packs";

// Bump when what a tile keeps changes, so old ones are read again; the one
// before it is served till then, where what it lacks is only finer detail.
const cacheKey = (tile: string, version = 5) => `streets:v${version}:${streetTileZoom}/${tile}`;
/** A tile read this long ago is read again, its old copy served meanwhile. */
const freshFor = 14 * 24 * 3600_000;

/** How long a server has to answer, and how long before the next is asked too. */
const patience = 30_000;
const head = 5_000;
/** A server that failed is asked last for this long; when all have, no one is asked for `pause`. */
const sulk = 5 * 60_000;
const pause = 30_000;
/** Blocks waiting their turn: past these, a tile isn't there yet. */
const queueLength = 12;
/** Blocks one visitor may have on their way at once, so no one takes them all; the page asks for four tiles at a time. */
const each = 4;
/** Tiles no one has asked for since they were read this long ago go. */
const keptFor = 90 * 24 * 3600_000;
/** How long a page waits for a tile before it's told to ask again; the read goes on. */
const answerWithin = 45_000;

type OverpassElement = {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  lat?: number;
  lon?: number;
};

async function ask(server: string, query: string, signal: AbortSignal): Promise<OverpassElement[]> {
  const response = await fetch(server, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "Planfri/1.0 (infrastructure project map)",
    },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(patience)]),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Overpass ${response.status}`);
  // A busy server can answer 200 with an error remark instead of data.
  const body = (await response.json()) as { elements?: OverpassElement[]; remark?: string };
  if (!Array.isArray(body.elements) || body.remark?.includes("error")) throw new Error(body.remark || "Overpass returned no elements");
  return body.elements;
}

/** When each server last failed. */
const failedAt = new Map<string, number>();
let allFailedAt = -Infinity;

/**
 * The first answer to a query: from the servers in turn, those that failed
 * lately last, each given a head start on the next, which is asked at once
 * where the one before it fails.
 */
async function overpass(query: string): Promise<OverpassElement[]> {
  const now = Date.now();
  const sulking = (server: string) => (now - (failedAt.get(server) ?? -Infinity) < sulk ? 1 : 0);
  const servers = [...overpassServers].sort((a, b) => sulking(a) - sulking(b));
  const done = new AbortController();
  let next = 0;
  let open = 0;
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      clearTimeout(timer);
      const server = servers[next++];
      if (!server) return;
      open++;
      if (next < servers.length) timer = setTimeout(start, head);
      ask(server, query, done.signal).then(
        (elements) => {
          clearTimeout(timer);
          failedAt.delete(server);
          resolve(elements);
          // The others needn't answer.
          done.abort();
        },
        (error: unknown) => {
          open--;
          if (done.signal.aborted) return;
          failedAt.set(server, Date.now());
          console.error("Overpass street tile failed", server, error instanceof Error ? error.message : error);
          if (next < servers.length) return start();
          if (open) return;
          allFailedAt = Date.now();
          reject(error);
        },
      );
    };
    start();
  });
}

const round = (degrees: number) => Math.round(degrees * 1e6) / 1e6;

/** A way as a tile keeps it: the tags lanes are read from, its line to a decimetre or so. */
function compact({ id, geometry, tags }: OverpassElement): StreetWay | undefined {
  if (!geometry || geometry.length < 2 || !tags) return undefined;
  return {
    id,
    tags: Object.fromEntries(Object.entries(tags).filter(([key, value]) => keepsTag(key, value) || (key === "construction" && tags.highway === key) || (key === "proposed" && tags.highway === key))),
    line: geometry.flatMap(({ lat, lon }) => [round(lat), round(lon)]),
  };
}

/** How large a stretch of Norway may be read for its coming roads at once, in degrees each way: a road project some 100 km long. */
const widest = 1.5;
/** The coming roads read lately, by where: an editor asks again as it's opened anew. */
const comingRead = new Map<string, { at: number; ways: StreetWay[] }>();
/**
 * The roads OpenStreetMap has as under construction or proposed inside a
 * box, read from Overpass there and then: what a project's road drawing
 * starts from (map-drawing/from-osm.ts). None while it doesn't answer.
 */
export async function readComingRoads([south, west, north, east]: readonly [number, number, number, number]): Promise<StreetWay[] | undefined> {
  if (north - south > widest || east - west > widest || process.env.STREET_LANES === "off") return [];
  const box = [south, west, north, east].map((value) => value.toFixed(4)).join(",");
  const kept = comingRead.get(box);
  if (kept && Date.now() - kept.at < 10 * 60_000) return kept.ways;
  try {
    const elements = await slot(() => overpass(`[out:json][timeout:25][bbox:${box}];way["highway"~"^(construction|proposed)$"];out tags geom;`));
    const ways = elements.flatMap((element) => (element.type === "way" ? (compact(element) ?? []) : []));
    comingRead.set(box, { at: Date.now(), ways });
    if (comingRead.size > 20) comingRead.delete(comingRead.keys().next().value!);
    return ways;
  } catch {
    return undefined;
  }
}

async function readBlock(block: { x: number; y: number }): Promise<Map<string, StreetContent>> {
  const { south, west, north, east } = blockBounds(block.x, block.y);
  const box = [south, west, north, east].map((value) => value.toFixed(6)).join(",");
  const elements = await overpass(`[out:json][timeout:25][bbox:${box}];
(way["highway"~"^(${drawnHighways.join("|")})$"];way["railway"~"^(tram|light_rail)$"];);
out tags geom;
node["natural"="tree"];
out skel;`);
  return shareOut(block, {
    ways: elements.flatMap((element) => (element.type === "way" ? (compact(element) ?? []) : [])),
    trees: elements.flatMap(({ type, lat, lon }) => (type === "node" && lat !== undefined && lon !== undefined ? [round(lat), round(lon)] : [])),
  });
}

async function cached(tile: string) {
  const rows = await getDb()
    .select()
    .from(externalCache)
    .where(inArray(externalCache.key, [cacheKey(tile), cacheKey(tile, 4)]));
  const now = rows.find(({ key }) => key === cacheKey(tile));
  const row = now ?? rows[0];
  return row ? { content: row.data as StreetContent, fetchedAt: row.fetchedAt, old: !now } : undefined;
}

// Each block read once at a time, and two at most at once, sparing the
// public servers.
const reading = new Map<string, Promise<Map<string, StreetContent>>>();
const waiting: (() => void)[] = [];
let busy = 0;
async function slot<T>(work: () => Promise<T>) {
  if (busy >= 2) await new Promise<void>((go) => waiting.push(go));
  busy++;
  try {
    return await work();
  } finally {
    busy--;
    waiting.shift()?.();
  }
}

/** Whether any of a block lies in Norway, or just off its coast: no one else's streets are read. */
function norwegian(block: { x: number; y: number }) {
  const { south, west, north, east } = blockBounds(block.x, block.y);
  return inOrNear([(south + north) / 2, (west + east) / 2], 4);
}

/** How many blocks each visitor has on their way. */
const asked = new Map<string, number>();
let sweptAt = -Infinity;
/** Tiles read long ago go, looked for once a day at most: one still in use is read again every two weeks. */
async function sweep() {
  if (Date.now() - sweptAt < 24 * 3600_000) return;
  sweptAt = Date.now();
  await getDb()
    .delete(externalCache)
    .where(and(like(externalCache.key, "streets:%"), lt(externalCache.fetchedAt, new Date(Date.now() - keptFor))));
}

/** A tile's block read off OpenStreetMap and kept, tile by tile, for a visitor (by address) or on our own account. */
function refresh(x: number, y: number, visitor = "") {
  const block = blockOf(x, y);
  const key = `${block.x}/${block.y}`;
  const under = reading.get(key);
  if (under) return under;
  const mine = asked.get(visitor) ?? 0;
  // No use asking while no one answers, nor while too many wait.
  if (Date.now() - allFailedAt < pause || waiting.length >= queueLength || (visitor && mine >= each))
    return Promise.reject(new Error("OpenStreetMap is away"));
  asked.set(visitor, mine + 1);
  const read = slot(async () => {
    const tiles = await readBlock(block);
    const fetchedAt = new Date();
    for (const [tile, data] of tiles)
      await getDb()
        .insert(externalCache)
        .values({ key: cacheKey(tile), data, fetchedAt })
        .onConflictDoUpdate({ target: externalCache.key, set: { data, fetchedAt } });
    sweep().catch((error: unknown) => console.error("Old street tiles kept", error));
    return tiles;
  }).finally(() => {
    reading.delete(key);
    const left = (asked.get(visitor) ?? 1) - 1;
    if (left > 0) asked.set(visitor, left);
    else asked.delete(visitor);
  });
  reading.set(key, read);
  return read;
}

/**
 * The streets of a tile as OpenStreetMap last had them: from the file of
 * all of Norway's where the server has it (street-packs.ts), packed;
 * otherwise read from Overpass the first time, with the block of tiles
 * round it, then kept (`external_cache`) and read again after two weeks,
 * the old copy served meanwhile. None while OpenStreetMap doesn't answer;
 * empty outside Norway. `STREET_LANES=off` (the specs, which run without
 * the network) serves only what's kept.
 */
export async function readStreetTile(x: number, y: number, visitor?: string): Promise<{ packed: Uint8Array<ArrayBuffer> } | StreetContent | undefined> {
  const none: StreetContent = { ways: [], trees: [] };
  const filed = await filedTile(x, y);
  if (filed) return filed.bytes ? { packed: filed.bytes } : none;
  const tile = `${x}/${y}`;
  const kept = await cached(tile);
  const offline = process.env.STREET_LANES === "off";
  if (kept) {
    if (!offline && (kept.old || Date.now() - kept.fetchedAt.getTime() > freshFor)) refresh(x, y).catch(() => {});
    return kept.content;
  }
  if (offline || !norwegian(blockOf(x, y))) return none;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), answerWithin);
    });
    return (await Promise.race([refresh(x, y, visitor), late]))?.get(tile);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
