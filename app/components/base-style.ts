/**
 * The base map's styles as the map makes them from OpenFreeMap's, for
 * whichever draws them (MapLibre, map-style.ts; the bake and the map's own
 * tile worker, scripts/bake.ts): the overview recoloured for each tone, its
 * place names in tiers, Norwegian names throughout, and the invisible marks
 * that keep the base map's labels clear of the projects' dots and groups.
 * Plain style data: no map's code.
 */
import type {
  DataDrivenPropertyValueSpecification,
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSourceSpecification,
  LayerSpecification,
  StyleSpecification,
} from "@maplibre/maplibre-gl-style-spec";
import ownTiles from "./basemap/tiles.json";
import { isRoadSigns, roadSignSources, withRoadSignsOrdered, withRoads } from "./road-style";

/** The base maps: the overview and OpenStreetMap's own. */
export type MapLayer = "standard" | "osm";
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
const zoomed = (...stops: number[]): ExpressionSpecification => [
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
const isCityLabel = (layer: LayerSpecification) => {
  const tier = labelTiers[layer.id];
  return (tier === "city" || tier === "town") && layer.type === "symbol" && Boolean(layer.filter);
};
/**
 * A base style's city and town labels, by layer, with their own filters:
 * a city a group is named for leaves its label out (see projectMarks).
 */
export function cityLabelFilters(style: StyleSpecification | null) {
  const filters = new Map<string, FilterSpecification>();
  for (const layer of style?.layers ?? [])
    if (isCityLabel(layer) && "filter" in layer && layer.filter) filters.set(layer.id, layer.filter);
  return filters;
}
/** A city or town label's filter, leaving out the places named (sorted) on groups. */
export const withoutCities = (
  filter: FilterSpecification,
  names: readonly string[],
): FilterSpecification =>
  names.length
    ? ["all", filter as ExpressionSpecification, ["!", ["in", norwegianName, ["literal", [...names]]]]]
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
function placeLabel(layer: LayerSpecification, tone: BaseTone) {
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
  } as LayerSpecification;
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
export const norwegianName: ExpressionSpecification = [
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
export const ownFonts: Record<string, string[]> = ownTiles.fonts;
export const ownFontPrefix = "Planfri ";
/**
 * A label's font, its letters from the overview's own tiles' fonts if the
 * label is from one of those tiles: OpenFreeMap's tiles name every place
 * internationally too (`name_int`), which the own tiles leave out. Any
 * other label, or a font not kept here, is OpenFreeMap's as before.
 */
function ownLetters(font: unknown) {
  if (!Array.isArray(font) || font.length !== 1 || !ownFonts[font[0]]) return font as DataDrivenPropertyValueSpecification<string[]>;
  return [
    "case",
    ["all", ["has", "name"], ["!", ["has", "name_int"]]],
    ["literal", [ownFontPrefix + font[0]]],
    ["literal", font],
  ] as DataDrivenPropertyValueSpecification<string[]>;
}
/**
 * Images the dark style names but OpenFreeMap's sprite lacks. They never
 * drew, so the wood fill and town dots using them go, rather than warn.
 */
const missingImage = (value: unknown) =>
  /"(wood-pattern|circle-11)"/.test(JSON.stringify(value ?? ""));
/**
 * The overview as the map draws it from OpenFreeMap's Dark: recoloured for
 * the tone, with Norwegian place names, not the English ones the style
 * prefers, inked in tiers (see placeLabel), the other labels stepped back
 * behind the projects, and the cities and towns named on groups (`named`,
 * sorted) left out.
 */
export function localize(style: StyleSpecification, tone: BaseTone, named: readonly string[] = []): StyleSpecification {
  const palette = tone === "light" ? lightOverview : darkOverview;
  const layers = [...withRoadSignsOrdered(style.layers), projectMarksLayer];
  // The overview's only image from the sprite is the one-way arrow, drawn
  // here instead (addBaseImage): the sprite was up to 120 kB more for a
  // phone to load with the first tiles.
  const base = { ...style };
  delete base.sprite;
  const tiles = style.sources[baseSource];
  return {
    ...base,
    sources: {
      ...style.sources,
      ...(tiles && { [cityLabelSource]: tiles }),
      ...roadSignSources,
      [projectMarks]: noMarks,
    },
    layers: layers.flatMap((layer): LayerSpecification[] => {
      if (layer.type === "fill" && missingImage(layer.paint?.["fill-pattern"])) return [];
      if (isCityLabel(layer) && "filter" in layer && layer.filter) {
        layer = { ...layer, filter: withoutCities(layer.filter, named) };
        if (tiles && layer.source === baseSource) layer = { ...layer, source: cityLabelSource };
      }
      const colours = palette[layer.id];
      layer = placeLabel(layer, tone);
      if (colours)
        layer = {
          ...layer,
          paint: { ...layer.paint, ...colours },
        } as LayerSpecification;
      layer = withRoads(layer, tone);
      if (layer.type !== "symbol" || isRoadSigns(layer)) return [layer];
      const nameField = JSON.stringify(layer.layout?.["text-field"] ?? "").includes("name");
      // Keys are only set when changed: MapLibre rejects an undefined `paint`.
      const next = { ...layer };
      if (nameField) next.layout = { ...layer.layout, "text-field": norwegianName, "text-font": ownLetters(layer.layout?.["text-font"]) };
      if (missingImage(layer.layout?.["icon-image"])) {
        next.layout = { ...next.layout };
        delete next.layout["icon-image"];
      }
      // The other labels step back behind the projects; place names don't.
      if (!labelTiers[layer.id]) next.paint = { ...layer.paint, "text-opacity": 0.8, "icon-opacity": 0.8 };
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
const noMarks: GeoJSONSourceSpecification = {
  type: "geojson",
  data: { type: "FeatureCollection", features: [] },
};
/** The mark's image, a clear square this many pixels wide. */
export const markImageSize = 10;
const projectMarksLayer: LayerSpecification = {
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
