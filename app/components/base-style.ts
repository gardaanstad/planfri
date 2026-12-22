/**
 * The overview's style (its layers are overview-style.ts's) as whichever
 * draws it is given it (MapLibre, map-style.ts; the bake and the map's own
 * tile worker, scripts/bake.ts), with the invisible marks that keep its
 * labels clear of the projects' dots and groups. Plain style data: no
 * map's code.
 */
import type {
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSourceSpecification,
  LayerSpecification,
  StyleSpecification,
} from "@maplibre/maplibre-gl-style-spec";
import { basemapOrigin, tileIndexUrl } from "../lib/basemap";
import { norwegianName, overviewLayers } from "./overview-style";
import { roadSignSources } from "./road-style";

/** The base maps: the overview and OpenStreetMap's own. */
export type MapLayer = "standard" | "osm";
export type BaseTone = "light" | "dark";
/** Whether a layer is a city's or town's label, which a group named for it leaves out. */
const isCityLabel = (layer: LayerSpecification) => ["place_city", "place_city_large", "place_town"].includes(layer.id);
/**
 * The overview's city and town labels, by layer, with their own filters:
 * a city a group is named for leaves its label out (see projectMarks).
 */
export function cityLabelFilters() {
  const filters = new Map<string, FilterSpecification>();
  for (const layer of overviewLayers("light"))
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
/** The overview as the map is given it (map-style.ts puts its tiles' addresses in): its layers are made for the tone, below. */
export const overviewBase: StyleSpecification = {
  version: 8,
  sources: { [baseSource]: { type: "vector", url: tileIndexUrl } },
  glyphs: `${basemapOrigin}/fonts/{fontstack}/{range}.pbf`,
  layers: [],
};
/**
 * The overview in a tone (overview-style.ts), the cities and towns named on
 * groups (`named`, sorted) left out.
 */
export function localize(style: StyleSpecification, tone: BaseTone, named: readonly string[] = []): StyleSpecification {
  const tiles = style.sources[baseSource];
  return {
    ...style,
    sources: {
      ...style.sources,
      ...(tiles && { [cityLabelSource]: tiles }),
      ...roadSignSources,
      [projectMarks]: noMarks,
    },
    layers: [
      ...overviewLayers(tone).map((layer): LayerSpecification =>
        isCityLabel(layer) && "filter" in layer && layer.filter
          ? ({ ...layer, source: cityLabelSource, filter: withoutCities(layer.filter, named) } as LayerSpecification)
          : layer,
      ),
      projectMarksLayer,
    ],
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
