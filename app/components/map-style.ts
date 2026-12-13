/**
 * The base map's styles: OpenFreeMap's vector maps (the overview recoloured
 * for each tone, its place names in tiers, Norwegian names throughout) and
 * OpenStreetMap's own raster map, and the invisible marks that keep the
 * base map's labels clear of the projects' dots and groups.
 */
import type maplibregl from "maplibre-gl";
import { isRoadSigns, roadSignSources, withRoadSignsOrdered, withRoads } from "./road-style";

export type MapLayer = "standard" | "streets" | "osm";
// Vector maps from OpenFreeMap: free, without keys or limits, and drawn
// by the browser, so labels and lines are sharp at any pixel density and at
// half zoom steps. The overview is OpenFreeMap's Dark, a quiet base for the
// projects, recoloured in light mode (see lightOverview); Liberty is a
// street map, light in both.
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
export const mapStyles: Record<MapLayer, string | maplibregl.StyleSpecification> = {
  standard: "https://tiles.openfreemap.org/styles/dark",
  streets: "https://tiles.openfreemap.org/styles/liberty",
  osm: osmStyle,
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
/**
 * A base style's city and town labels, by layer, with their own filters:
 * a city a group is named for leaves its label out (see projectMarks).
 */
export function cityLabelFilters(style: maplibregl.StyleSpecification | null) {
  const filters = new Map<string, maplibregl.FilterSpecification>();
  for (const layer of style?.layers ?? []) {
    const tier = labelTiers[layer.id];
    if ((tier === "city" || tier === "town") && layer.type === "symbol" && layer.filter)
      filters.set(layer.id, layer.filter);
  }
  return filters;
}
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
 * Images the dark style names but OpenFreeMap's sprite lacks. They never
 * drew, so the wood fill and town dots using them go, rather than warn.
 */
const missingImage = (value: unknown) =>
  /"(wood-pattern|circle-11)"/.test(JSON.stringify(value ?? ""));
/**
 * Norwegian place names, not the English ones the styles prefer. On the
 * overview map place names are inked in tiers (see placeLabel) and the other
 * labels step back behind the projects.
 */
export function localize(
  style: maplibregl.StyleSpecification,
  standard: boolean,
  tone: BaseTone,
): maplibregl.StyleSpecification {
  const palette = !standard ? {} : tone === "light" ? lightOverview : darkOverview;
  const layers = standard
    ? [...withRoadSignsOrdered(style.layers), projectMarksLayer]
    : style.layers;
  return {
    ...style,
    sources: standard
      ? { ...style.sources, ...roadSignSources, [projectMarks]: noMarks }
      : style.sources,
    layers: layers.flatMap((layer): maplibregl.LayerSpecification[] => {
      if (layer.type === "fill" && missingImage(layer.paint?.["fill-pattern"])) return [];
      const colours = palette[layer.id];
      if (standard) layer = placeLabel(layer, tone);
      if (colours)
        layer = {
          ...layer,
          paint: { ...layer.paint, ...colours },
        } as maplibregl.LayerSpecification;
      if (standard) layer = withRoads(layer, tone);
      if (layer.type !== "symbol" || (standard && isRoadSigns(layer))) return [layer];
      const named = JSON.stringify(layer.layout?.["text-field"] ?? "").includes("name");
      // Keys are only set when changed: MapLibre rejects an undefined `paint`.
      const next = { ...layer };
      if (named) next.layout = { ...layer.layout, "text-field": norwegianName };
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
export function addMarkImage(gl: maplibregl.Map) {
  const side = markImageSize;
  gl.addImage(projectMarks, { width: side, height: side, data: new Uint8Array(side * side * 4) });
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
/** Each base map's style as read, by its address: read once a visit, again after a failure. */
const baseStyles = new Map<string, Promise<maplibregl.StyleSpecification>>();
/**
 * A base map's style. The map is given the style itself rather than its
 * address: given an address, MapLibre reads it while the map goes on, and
 * any other change to the style meanwhile (the transit layer coming in,
 * the page's tone) quietly drops the read, leaving the map without its base.
 */
export function readBaseStyle(layer: MapLayer): Promise<maplibregl.StyleSpecification> {
  const style = mapStyles[layer];
  if (typeof style !== "string") return Promise.resolve(style);
  let read = baseStyles.get(style);
  if (!read) {
    read = fetch(style).then((response) => {
      if (!response.ok) throw new Error(`The base map's style answered ${response.status}`);
      return response.json() as Promise<maplibregl.StyleSpecification>;
    });
    read.catch(() => baseStyles.delete(style));
    baseStyles.set(style, read);
  }
  return read;
}
/**
 * The overview's style and the tile index it names, asked for as this module
 * first runs: the map is only made once MapLibre's code is in, and then finds
 * the style read and the index in the browser's cache, instead of waiting on
 * two round trips in a row before the first tile.
 */
function warmBasemap() {
  readBaseStyle("standard")
    .then((spec) => {
      for (const source of Object.values(spec.sources))
        if ("url" in source && source.url) void fetch(source.url).catch(() => {});
    })
    .catch(() => {});
}
if (typeof window !== "undefined" && basemapEnabled()) warmBasemap();
