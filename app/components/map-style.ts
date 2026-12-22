/**
 * The base maps' styles as MapLibre is given them: the overview
 * (overview-style.ts, from OpenFreeMap's vector tiles) and OpenStreetMap's
 * own raster map.
 */
import maplibregl from "maplibre-gl";
import { basemapEnabled, osmAttribution, tileIndexUrl } from "../lib/basemap";
import { fontInstead } from "../lib/map-fonts";
export { basemapEnabled, enturCredit, mapAttribution, osmAttribution } from "../lib/basemap";
import ownTiles from "./basemap/tiles.json";
import { type MapLayer, markImageSize, overviewBase, projectMarks } from "./base-style";
export { type BaseTone, cityLabelFilters, localize, type MapLayer, projectMarks, type ProjectMarks, withoutCities } from "./base-style";

// OpenFreeMap's vector tiles are free, without keys or limits, and drawn
// by the browser, so labels and lines are sharp at any pixel density and at
// half zoom steps.
// OpenStreetMap's own map is raster, but it draws what the vector styles
// leave out, such as lines under construction, so it's the default when
// drawing a project.
const osmStyle: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: osmAttribution,
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
  // For the transit layer's names; set from the start so turning it on
  // changes the style in place.
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
};
/** An image the base map asks for that's drawn here: whether it was one. */
export function addBaseImage(gl: maplibregl.Map, id: string) {
  if (id !== projectMarks) return false;
  const side = markImageSize;
  gl.addImage(projectMarks, { width: side, height: side, data: new Uint8Array(side * side * 4) });
  return true;
}
// ---------------------------------------------------------------------------
// Reading the base map.

type TileIndex = { tiles: string[]; minzoom?: number; maxzoom?: number; bounds?: number[] };
/** OpenFreeMap's tile index once read: where its tiles are now. */
let tileIndex: TileIndex | null = null;
let tileIndexRead: Promise<TileIndex | null> | null = null;
/**
 * The tile index, read once a visit (the page's head has asked for it
 * already, see server/production.ts), again after a failure.
 */
function readTileIndex() {
  tileIndexRead ??= fetch(tileIndexUrl)
    .then((response) => (response.ok ? (response.json() as Promise<TileIndex>) : null))
    .then((index) => (tileIndex = index?.tiles?.length ? index : null))
    .catch(() => {
      tileIndexRead = null;
      return null;
    });
  return tileIndexRead;
}
/**
 * The style with its tiles' addresses in place of the index naming them,
 * so the map asks for tiles as soon as it's made rather than after
 * reading the index.
 */
function withTiles(style: maplibregl.StyleSpecification, index: TileIndex) {
  const sources = { ...style.sources };
  for (const [id, source] of Object.entries(sources)) {
    if (source.type !== "vector" || source.url !== tileIndexUrl) continue;
    const rest = { ...source };
    delete rest.url;
    sources[id] = {
      ...rest,
      tiles: index.tiles,
      minzoom: index.minzoom ?? 0,
      maxzoom: index.maxzoom ?? 14,
      ...(index.bounds?.length === 4 && { bounds: index.bounds as [number, number, number, number] }),
    };
  }
  return { ...style, sources };
}
/** The base maps' styles as they come, and as handed to the map (see baseStyleNow). */
const styleOf: Record<MapLayer, maplibregl.StyleSpecification> = { standard: overviewBase, osm: osmStyle };
const handedOut = new Map<MapLayer, maplibregl.StyleSpecification>();
/**
 * A base map's style, handed out in one form for the visit: with its
 * tiles' addresses if the index is in by then, or with the index's own
 * otherwise, so a style set again doesn't change its source, which would
 * read all its tiles again.
 */
export function baseStyleNow(layer: MapLayer): maplibregl.StyleSpecification {
  const given = handedOut.get(layer);
  if (given) return given;
  const next = tileIndex ? withTiles(styleOf[layer], tileIndex) : styleOf[layer];
  handedOut.set(layer, next);
  return next;
}
/**
 * A base map's style, its tiles' addresses in it if the index can be had
 * (else the index's own). The map is given the style itself rather than
 * its address: given an address, MapLibre reads it while the map goes on,
 * and any other change to the style meanwhile (the transit layer coming
 * in, the page's tone) quietly drops the read, leaving the map without
 * its base.
 */
export async function readBaseStyle(layer: MapLayer): Promise<maplibregl.StyleSpecification> {
  if (!handedOut.has(layer)) await readTileIndex();
  return baseStyleNow(layer);
}

/**
 * The tiles of the zooms all of Norway is seen at, kept on this site with
 * only the names the map draws (scripts/basemap.ts): OpenFreeMap's carry
 * every place's name in some seventy languages, and these are a sixth
 * of their size.
 * MapLibre asks for OpenFreeMap's; those kept here are read from here
 * instead, through the `basemap` protocol below, with OpenFreeMap's
 * address after it should this site's copy fail.
 */
const ownRanges: Record<string, number[]> = ownTiles.ranges;
const openFreeMapTile = /^https:\/\/tiles\.openfreemap\.org\/planet\/[^/]+\/(\d+)\/(\d+)\/(\d+)\.pbf$/;
const openFreeMapLetters = /^(https:\/\/tiles\.openfreemap\.org\/fonts\/)([^/]+)\/(\d+-\d+)\.pbf$/;
export const transformBasemapRequest: maplibregl.RequestTransformFunction = (url, type) => {
  if (type === "Glyphs") {
    // The map's own letters are its own renderer's (scripts/letters.ts):
    // here, where MapLibre stands in for it, they're OpenFreeMap's nearest.
    const match = openFreeMapLetters.exec(url);
    return match ? { url: `${match[1]}${encodeURIComponent(fontInstead(decodeURIComponent(match[2])))}/${match[3]}.pbf` } : undefined;
  }
  if (type !== "Tile" || typeof DecompressionStream === "undefined") return undefined;
  const match = openFreeMapTile.exec(url);
  if (!match) return undefined;
  const [z, x, y] = match.slice(1).map(Number);
  const range = ownRanges[z];
  if (!range || x < range[0] || x > range[1] || y < range[2] || y > range[3]) return undefined;
  return { url: `basemap://${location.origin}/basemap/${ownTiles.version}/${z}/${x}/${y}.pbf.gz#${url}` };
};
/**
 * Reads a tile kept here. They're stored gzipped,
 * and any host serves them as they are, so they're unpacked here; unless
 * something on the way has unpacked them already. Self-contained:
 * MapLibre's workers are given its source (below).
 */
async function ownTile({ url }: { url: string }, abort: AbortController) {
  const [own, fallback] = url.slice("basemap://".length).split("#");
  const response = await fetch(own, { signal: abort.signal }).catch(() => null);
  if (!response?.ok) {
    if (abort.signal.aborted) throw new DOMException("Aborted", "AbortError");
    const theirs = await fetch(fallback, { signal: abort.signal });
    if (!theirs.ok) throw new Error(`The base map's tile answered ${theirs.status}`);
    return { data: await theirs.arrayBuffer() };
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return { data: bytes.buffer };
  const unpacked = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return { data: await new Response(unpacked).arrayBuffer() };
}
/**
 * The protocol, in MapLibre's workers, which fetch tiles themselves: the
 * main thread, busy as the page and map come up, would hold each tile up.
 * On the main thread too, for a worker that hasn't taken it.
 */
function addBasemapProtocol() {
  maplibregl.addProtocol("basemap", ownTile);
  const code = `self.addProtocol("basemap", ${ownTile.toString()});`;
  void maplibregl
    .importScriptInWorkers(URL.createObjectURL(new Blob([code], { type: "text/javascript" })))
    .catch(() => {});
}

if (typeof window !== "undefined") {
  addBasemapProtocol();
  // The tile index, if the page's head hasn't brought it already: asked for
  // as the map's code comes in, before the map is made, in a task of its
  // own, out of the one evaluating MapLibre's code, long already.
  if (basemapEnabled()) setTimeout(() => void readTileIndex());
}
