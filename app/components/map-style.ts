/**
 * The base map's styles: OpenFreeMap's vector maps (the overview recoloured
 * for each tone, its place names in tiers, Norwegian names throughout) and
 * OpenStreetMap's own raster map, and the invisible marks that keep the
 * base map's labels clear of the projects' dots and groups.
 */
import maplibregl from "maplibre-gl";
import { tileIndexUrl } from "../lib/basemap";
import darkStyle from "./basemap/dark.json";
import ownTiles from "./basemap/tiles.json";
import { imageContext } from "./map-image";
import { isRoadSigns, roadSignSources, withRoadSignsOrdered, withRoads } from "./road-style";

export type MapLayer = "standard" | "streets" | "osm";
// Vector maps from OpenFreeMap: free, without keys or limits, and drawn
// by the browser, so labels and lines are sharp at any pixel density and at
// half zoom steps. The overview is OpenFreeMap's Dark, a quiet base for the
// projects, recoloured in light mode (see lightOverview); Liberty is a
// street map, light in both. Their styles are copies of OpenFreeMap's
// (scripts/basemap.ts): the overview's comes with the map's code, so the
// map is made with it and asks for its tiles at once.
// OpenStreetMap's own map is raster, but it draws what the vector styles
// leave out, such as lines under construction, so it's the default when
// drawing a project.
export const osmAttribution =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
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
const overviewStyle = darkStyle as unknown as maplibregl.StyleSpecification;
/** Each base map's style as it comes, the street map's once its code is in. */
const styleOf: Record<MapLayer, () => Promise<maplibregl.StyleSpecification>> = {
  standard: () => Promise.resolve(overviewStyle),
  streets: () =>
    import("./basemap/liberty.json").then(
      (module) => module.default as unknown as maplibregl.StyleSpecification,
    ),
  osm: () => Promise.resolve(osmStyle),
};
export type BaseTone = "light" | "dark";
/**
 * The overview's light tone: Dark's layers in Positron-like greys, each
 * keeping its place in Dark's order of lighter and darker. Land is pale,
 * streets white, water a grey blue; main roads are in road-style.ts.
 */
const background = "#f2f2ef";
const casing = "#d3d3ce";
const lightOverview: Record<string, Record<string, unknown>> = {
  background: { "background-color": background },
  water: { "fill-color": "#c9d1d4" },
  waterway: { "line-color": "#c9d1d4" },
  landcover_ice_shelf: { "fill-color": "#fafafa" },
  landcover_glacier: { "fill-color": "#fafafa" },
  landuse_residential: { "fill-color": "#e6e6e2" },
  landuse_park: { "fill-color": "#e3e7de" },
  water_name: { "text-color": "#7b8a90", "text-halo-color": "rgba(255,255,255,0.7)" },
  building: { "fill-color": "#e4e4e0", "fill-outline-color": "#d9d9d4" },
  "aeroway-taxiway": { "line-color": "#fafafa" },
  "aeroway-runway-casing": { "line-color": casing },
  "aeroway-area": { "fill-color": "#fafafa" },
  "aeroway-runway": { "line-color": "#fafafa" },
  road_area_pier: { "fill-color": background },
  road_pier: { "line-color": background },
  highway_path: { "line-color": "#d6d6d1" },
  highway_minor: { "line-color": "#ffffff" },
  railway_transit: { "line-color": casing },
  railway_transit_dashline: { "line-color": background },
  railway_minor: { "line-color": casing },
  railway_minor_dashline: { "line-color": background },
  railway: { "line-color": casing },
  railway_dashline: { "line-color": background },
  highway_name_other: { "text-color": "#8a8a87", "text-halo-color": "#ffffff" },
  boundary_state: { "line-color": "hsl(0,0%,80%)" },
  "boundary_country_z0-4": { "line-color": "hsl(0,0%,76%)" },
  "boundary_country_z5-": { "line-color": "hsl(0,0%,76%)" },
};
/**
 * The overview's place names, in tiers a reader finds a city by: cities and
 * towns in bold and in their own case, larger as the map nears them;
 * villages in the same case but regular and quieter; the parts of a city (Grünerløkka, Majorstuen) in spaced capitals, a step
 * quieter. Inked to stand out from the roads, on a halo of the land.
 */
type LabelTier = "city" | "town" | "village" | "part" | "region";
const labelTiers: Record<string, LabelTier> = {
  place_city_large: "city",
  place_city: "city",
  place_town: "town",
  place_village: "village",
  place_suburb: "part",
  place_other: "part",
  place_state: "region",
  place_country_other: "region",
  place_country_minor: "region",
  place_country_major: "region",
};
const zoomed = (...stops: number[]): maplibregl.ExpressionSpecification => [
  "interpolate",
  ["linear"],
  ["zoom"],
  ...stops,
];
const labelInk: Record<BaseTone, Record<LabelTier, string>> = {
  light: { city: "#262624", town: "#3d3d3a", village: "#666662", part: "#5c5c58", region: "#8a8a86" },
  dark: { city: "#e6e6e2", town: "#c4c4c0", village: "#8e8e8a", part: "#9a9a96", region: "#76767a" },
};
const labelHalo: Record<BaseTone, string> = {
  light: "rgba(242,242,239,0.92)",
  dark: "rgba(18,18,18,0.9)",
};
/** Whether a layer is a city's or town's label, which a group named for it leaves out. */
const isCityLabel = (layer: maplibregl.LayerSpecification) => {
  const tier = labelTiers[layer.id];
  return (tier === "city" || tier === "town") && layer.type === "symbol" && Boolean(layer.filter);
};
/**
 * A base style's city and town labels, by layer, with their own filters:
 * a city a group is named for leaves its label out (see projectMarks).
 */
export function cityLabelFilters(style: maplibregl.StyleSpecification | null) {
  const filters = new Map<string, maplibregl.FilterSpecification>();
  for (const layer of style?.layers ?? [])
    if (isCityLabel(layer) && "filter" in layer && layer.filter) filters.set(layer.id, layer.filter);
  return filters;
}
/** A city or town label's filter, leaving out the places named (sorted) on groups. */
export const withoutCities = (
  filter: maplibregl.FilterSpecification,
  names: readonly string[],
): maplibregl.FilterSpecification =>
  names.length
    ? ["all", filter as maplibregl.ExpressionSpecification, ["!", ["in", norwegianName, ["literal", [...names]]]]]
    : filter;
/**
 * The overview's tiles again, for its city and town labels alone. A new
 * filter has MapLibre lay out its source's tiles afresh, every layer of
 * them; the labels' filters change as groups merge and split, so they
 * have a source of their own, read from the same tiles (the browser's
 * cache answers the second ask), and only their few labels are laid out
 * again, not the whole base map.
 */
const cityLabelSource = "openmaptiles-places";
const baseSource = "openmaptiles";
function placeLabel(layer: maplibregl.LayerSpecification, tone: BaseTone) {
  const tier = labelTiers[layer.id];
  if (!tier || layer.type !== "symbol") return layer;
  const large = layer.id === "place_city_large";
  const layout: Record<string, unknown> = {
    city: {
      "text-font": ["Noto Sans Bold"],
      "text-transform": "none",
      "text-size": large ? zoomed(4, 13, 8, 16, 12, 20) : zoomed(6, 12, 10, 15, 13, 17),
    },
    town: {
      "text-font": ["Noto Sans Bold"],
      "text-transform": "none",
      "text-size": zoomed(8, 11.5, 12, 14),
    },
    village: {
      "text-font": ["Noto Sans Regular"],
      "text-transform": "none",
      "text-size": zoomed(10, 11, 14, 13),
    },
    part: {
      "text-font": ["Noto Sans Bold"],
      "text-letter-spacing": 0.08,
      "text-size": zoomed(11, 10.5, 15, 13),
    },
    region: { "text-letter-spacing": 0.12 },
  }[tier];
  // Where a project's dot or group stands on the place, its name steps
  // aside to whichever side is clear (see projectMarks).
  const aside = tier === "region" ? undefined : tier === "part" ? [1, 0.9] : [1.9, 1.4];
  const anchors = aside && {
    "text-variable-anchor-offset": [
      "center", [0, 0],
      "left", [aside[0], 0],
      "right", [-aside[0], 0],
      "top", [0, aside[1]],
      "bottom", [0, -aside[1]],
    ],
  };
  const next = { ...layer.layout, ...layout, ...anchors };
  // A variable anchor stands in for the fixed one and its offset.
  if (anchors) {
    delete next["text-anchor"];
    delete next["text-offset"];
  }
  return {
    ...layer,
    layout: next,
    paint: {
      ...layer.paint,
      "text-color": labelInk[tone][tier],
      "text-halo-color": labelHalo[tone],
      "text-halo-width": tier === "city" ? 2 : 1.5,
      "text-halo-blur": 0.5,
    },
  } as maplibregl.LayerSpecification;
}
/** Dark's road names were too dark to read against its roads. */
const darkOverview: Record<string, Record<string, unknown>> = {
  highway_name_other: { "text-color": "rgb(112,112,112)" },
};
/**
 * A place's Norwegian name, else its name in Latin letters: abroad, a name
 * in its own script would fetch that script's glyphs (Cyrillic, Arabic,
 * Devanagari…), most of a phone's first load of fonts.
 */
export const norwegianName: maplibregl.ExpressionSpecification = [
  "coalesce",
  ["get", "name:no"],
  ["get", "name:latin"],
  ["get", "name"],
];
/**
 * The overview's own tiles' fonts (scripts/basemap.ts): only the letters
 * their labels are written in, the map's first view's in 77 kB where
 * OpenFreeMap's fonts, 256 letters to a file, were 277 kB.
 */
const ownFonts: Record<string, string[]> = ownTiles.fonts;
const ownFontPrefix = "Planfri ";
/**
 * A label's font, its letters from the overview's own tiles' fonts if the
 * label is from one of those tiles: OpenFreeMap's tiles name every place
 * internationally too (`name_int`), which the own tiles leave out. Any
 * other label, or a font not kept here, is OpenFreeMap's as before.
 */
function ownLetters(font: unknown) {
  if (!Array.isArray(font) || font.length !== 1 || !ownFonts[font[0]]) return font as maplibregl.DataDrivenPropertyValueSpecification<string[]>;
  return [
    "case",
    ["all", ["has", "name"], ["!", ["has", "name_int"]]],
    ["literal", [ownFontPrefix + font[0]]],
    ["literal", font],
  ] as maplibregl.DataDrivenPropertyValueSpecification<string[]>;
}
/**
 * Images the dark style names but OpenFreeMap's sprite lacks. They never
 * drew, so the wood fill and town dots using them go, rather than warn.
 */
const missingImage = (value: unknown) =>
  /"(wood-pattern|circle-11)"/.test(JSON.stringify(value ?? ""));
/**
 * Norwegian place names, not the English ones the styles prefer. On the
 * overview map place names are inked in tiers (see placeLabel) and the other
 * labels step back behind the projects; the cities and towns named on
 * groups (`named`, sorted) leave their labels out.
 */
export function localize(
  style: maplibregl.StyleSpecification,
  standard: boolean,
  tone: BaseTone,
  named: readonly string[] = [],
): maplibregl.StyleSpecification {
  const palette = !standard ? {} : tone === "light" ? lightOverview : darkOverview;
  const layers = standard
    ? [...withRoadSignsOrdered(style.layers), projectMarksLayer]
    : style.layers;
  // The overview's only image from the sprite is the one-way arrow, drawn
  // here instead (addBaseImage): the sprite was up to 120 kB more for a
  // phone to load with the first tiles.
  const base = { ...style };
  if (standard) delete base.sprite;
  const tiles = standard ? style.sources[baseSource] : undefined;
  return {
    ...base,
    sources: standard
      ? {
          ...style.sources,
          ...(tiles && { [cityLabelSource]: tiles }),
          ...roadSignSources,
          [projectMarks]: noMarks,
        }
      : style.sources,
    layers: layers.flatMap((layer): maplibregl.LayerSpecification[] => {
      if (layer.type === "fill" && missingImage(layer.paint?.["fill-pattern"])) return [];
      if (standard && isCityLabel(layer) && "filter" in layer && layer.filter) {
        layer = { ...layer, filter: withoutCities(layer.filter, named) };
        if (tiles && layer.source === baseSource) layer = { ...layer, source: cityLabelSource };
      }
      const colours = palette[layer.id];
      if (standard) layer = placeLabel(layer, tone);
      if (colours)
        layer = {
          ...layer,
          paint: { ...layer.paint, ...colours },
        } as maplibregl.LayerSpecification;
      if (standard) layer = withRoads(layer, tone);
      if (layer.type !== "symbol" || (standard && isRoadSigns(layer))) return [layer];
      const nameField = JSON.stringify(layer.layout?.["text-field"] ?? "").includes("name");
      // Keys are only set when changed: MapLibre rejects an undefined `paint`.
      const next = { ...layer };
      if (nameField) next.layout = { ...layer.layout, "text-field": norwegianName };
      if (standard && nameField) next.layout = { ...next.layout, "text-font": ownLetters(next.layout?.["text-font"]) };
      if (missingImage(layer.layout?.["icon-image"])) {
        next.layout = { ...next.layout };
        delete next.layout["icon-image"];
      }
      // The other labels step back behind the projects; place names don't.
      if (standard && !labelTiers[layer.id])
        next.paint = { ...layer.paint, "text-opacity": 0.8, "icon-opacity": 0.8 };
      return [next];
    }),
  };
}
/**
 * Where the projects' dots and groups stand, as invisible marks on the base
 * map. The projects are drawn over it in layers its labels' placement
 * doesn't see, and their groups are page elements over the map; these
 * take their room in its placement, so a city's name moves to a
 * clear side of the group sitting on it, or gives way, rather than lying
 * hidden underneath. Last in the style, they're placed before any label.
 */
export const projectMarks = "project-marks";
export type ProjectMarks = GeoJSON.FeatureCollection<GeoJSON.Point, { size: number }> & {
  /** The cities named on groups, whose own labels the base map leaves out. */
  cities?: string[];
};
const noMarks: maplibregl.GeoJSONSourceSpecification = {
  type: "geojson",
  data: { type: "FeatureCollection", features: [] },
};
/** The mark's image, a clear square this many pixels wide. */
const markImageSize = 10;
const projectMarksLayer: maplibregl.LayerSpecification = {
  id: projectMarks,
  type: "symbol",
  source: projectMarks,
  layout: {
    "icon-image": projectMarks,
    "icon-size": ["/", ["get", "size"], markImageSize],
    "icon-allow-overlap": true,
    "icon-padding": 2,
  },
  paint: { "icon-opacity": 0 },
};
/**
 * The one-way arrow along the overview's streets, close in, as Dark's
 * sprite draws it: grey, pointing up (the style turns it along the
 * street), 21 pixels square.
 */
function addOneway(gl: maplibregl.Map) {
  const ratio = 2;
  const side = 21 * ratio;
  const context = imageContext();
  if (!context) return;
  context.canvas.width = side;
  context.canvas.height = side;
  context.scale(ratio, ratio);
  context.fillStyle = "rgb(112,106,106)";
  context.beginPath();
  context.moveTo(10.5, 0.25);
  context.lineTo(15.5, 5.75);
  context.lineTo(5.5, 5.75);
  context.closePath();
  context.fill();
  context.fillRect(9.75, 5.5, 1.5, 15.5);
  gl.addImage("oneway", context.getImageData(0, 0, side, side), { pixelRatio: ratio });
}
/** An image the base map asks for that's drawn here: whether it was one. */
export function addBaseImage(gl: maplibregl.Map, id: string) {
  if (id === projectMarks) {
    const side = markImageSize;
    gl.addImage(projectMarks, { width: side, height: side, data: new Uint8Array(side * side * 4) });
  } else if (id === "oneway") addOneway(gl);
  else return false;
  return true;
}
export const mapAttribution =
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
export const enturCredit =
  'Rutedata <a href="https://entur.no" target="_blank" rel="noreferrer">Entur</a>';
/**
 * Playwright runs set NEXT_PUBLIC_BASEMAP=off: drawing vector tiles with
 * software WebGL is slow there and loads them over the network. A spec that
 * needs the base map opts in with `localStorage["planfri:basemap"] = "on"`.
 */
export function basemapEnabled() {
  if (process.env.NEXT_PUBLIC_BASEMAP !== "off") return true;
  try {
    return localStorage.getItem("planfri:basemap") === "on";
  } catch {
    return false;
  }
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
/** Styles as read, and as handed to the map (see baseStyleNow). */
const read = new Map<MapLayer, maplibregl.StyleSpecification>([
  ["standard", overviewStyle],
  ["osm", osmStyle],
]);
const handedOut = new Map<MapLayer, maplibregl.StyleSpecification>();
/**
 * A base map's style if it's at hand: the overview's and OpenStreetMap's
 * always, the street map's once read. Each is handed out in one form for
 * the visit, with its tiles' addresses if the index is in by then or with
 * the index's own otherwise, so a style set again doesn't change its
 * source, which would read all its tiles again.
 */
export function baseStyleNow(layer: MapLayer): maplibregl.StyleSpecification | null {
  const given = handedOut.get(layer);
  if (given) return given;
  const style = read.get(layer);
  if (!style) return null;
  const next = tileIndex ? withTiles(style, tileIndex) : style;
  handedOut.set(layer, next);
  return next;
}
/**
 * A base map's style, read if need be. The map is given the style itself
 * rather than its address: given an address, MapLibre reads it while the
 * map goes on, and any other change to the style meanwhile (the transit
 * layer coming in, the page's tone) quietly drops the read, leaving the
 * map without its base.
 */
export async function readBaseStyle(layer: MapLayer): Promise<maplibregl.StyleSpecification> {
  if (!read.has(layer)) read.set(layer, await styleOf[layer]());
  // Its tiles' addresses if the index can be had; else the index's own.
  if (!handedOut.has(layer)) await readTileIndex();
  return baseStyleNow(layer)!;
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
/** Where a range of an own font's letters is kept on this site. */
const ownLettersUrl = (font: string, range: string) =>
  `${location.origin}/basemap/${ownTiles.version}/fonts/${font.toLowerCase().replaceAll(" ", "-")}/${range}.pbf.gz`;
export const transformBasemapRequest: maplibregl.RequestTransformFunction = (url, type) => {
  if (type === "Glyphs") {
    const match = openFreeMapLetters.exec(url);
    const stack = match ? decodeURIComponent(match[2]) : "";
    if (!stack.startsWith(ownFontPrefix)) return undefined;
    // The font's own file at OpenFreeMap, with every letter in the range.
    const font = stack.slice(ownFontPrefix.length);
    const theirs = `${match![1]}${encodeURIComponent(font)}/${match![3]}.pbf`;
    if (typeof DecompressionStream === "undefined" || !ownFonts[font]?.includes(match![3])) return { url: theirs };
    return { url: `basemap://${ownLettersUrl(font, match![3])}#${theirs}` };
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
 * Reads a tile, or a range of letters, kept here. They're stored gzipped,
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

/**
 * Asked for as the map's code comes in, before the map is made: the tile
 * index, if the page's head hasn't brought it already, and the letters of
 * the overview's own tiles' labels (all of Norway's view, and the rest of
 * Europe's), which MapLibre would otherwise only ask for once the first
 * tiles were read. The browser keeps them for the map to find.
 */
function warmBasemap() {
  void readTileIndex();
  if (typeof DecompressionStream === "undefined") return;
  for (const [font, ranges] of Object.entries(ownFonts))
    for (const range of ranges) void fetch(ownLettersUrl(font, range)).catch(() => {});
}
if (typeof window !== "undefined") {
  addBasemapProtocol();
  // In a task of its own, out of the one evaluating MapLibre's code, long
  // already: each ask takes a few milliseconds of a slow phone's time.
  if (basemapEnabled()) setTimeout(warmBasemap);
}
