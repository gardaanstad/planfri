/**
 * The overview: Planfri's own base map, drawn from OpenFreeMap's tiles
 * (OpenMapTiles' schema) in MapLibre's style language, for whichever draws
 * it (base-style.ts). A quiet ground for the projects: what the land is
 * (forest, fields, towns) in pale tones, and what's built in the projects'
 * own signs, in grey: a road two lines with a light core, a railway a band
 * with light dashes in it.
 *
 * Zooms here are the base map's, one less than the explorer's (256-pixel
 * tiles). See "The base map" in docs/design/map.md.
 */
import type { ExpressionSpecification, FilterSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec";
import { type MapFont, mapSigns } from "../lib/map-fonts";
import type { BaseTone } from "./base-style";
import { palettes } from "./map-palette";
import { roadSignLayer } from "./road-style";
import { deepens } from "./street-palette";

type Expression = ExpressionSpecification;
type Values = Record<string, unknown>;

/** Values by zoom, growing by `base` between them (1 evenly). */
const byZoom = (base: number, ...stops: [number, unknown][]) => ["interpolate", ["exponential", base], ["zoom"], ...stops.flat()] as Expression;
const get = (name: string) => ["get", name] as Expression;
const is = (name: string, ...values: (string | number)[]) =>
  (values.length === 1 ? ["==", get(name), values[0]] : ["match", get(name), values, true, false]) as Expression;
const not = (expression: Expression) => ["!", expression] as Expression;
const all = (...expressions: Expression[]) => ["all", ...expressions] as FilterSpecification;
const shape = (...types: string[]) => ["match", ["geometry-type"], types, true, false] as Expression;
const area = shape("MultiPolygon", "Polygon");
const line = shape("LineString", "MultiLineString");
const point = shape("MultiPoint", "Point");

const source = "openmaptiles";
const round = { "line-cap": "round", "line-join": "round" };

/**
 * A place's Norwegian name, else its name in Latin letters: abroad, a name
 * in its own script would fetch that script's glyphs (Cyrillic, Arabic,
 * Devanagari…), most of a phone's first load of fonts.
 */
export const norwegianName: Expression = ["coalesce", get("name:no"), get("name:latin"), get("name")];

// ---------------------------------------------------------------------------
// Roads.

/** The roads drawn, by how much they matter: a value for each. */
type ByClass<T> = { main: T; primary: T; secondary: T; tertiary: T; minor: T; service: T };
const byClass = ({ main, primary, secondary, tertiary, minor, service }: ByClass<unknown>) =>
  ["match", get("class"), ["motorway", "trunk"], main, "primary", primary, "secondary", secondary, "tertiary", tertiary, "minor", minor, service] as Expression;

/**
 * How wide a road is with its two lines, at each zoom, and how wide a line.
 * Seen from far off a road is one line; from where its core has room, it
 * opens into two.
 */
const metres: ByClass<number> = { main: 11, primary: 9, secondary: 8, tertiary: 7.5, minor: 6.5, service: 3.6 };
/** As wide as they are on the ground in southern Norway, from where streets come in drawn to scale (street-palette.ts): neither jumps as one takes over from the other. */
const toScale = (zoom: number) => Object.fromEntries(Object.entries(metres).map(([of, width]) => [of, (width * 512 * 2 ** zoom) / (40_075_017 * Math.cos((60.5 * Math.PI) / 180))])) as ByClass<number>;
const widthAt: [zoom: number, width: ByClass<number>, edge: number][] = [
  [5, { main: 1, primary: 0, secondary: 0, tertiary: 0, minor: 0, service: 0 }, 1],
  [7, { main: 1.4, primary: 0.8, secondary: 0, tertiary: 0, minor: 0, service: 0 }, 1],
  [9, { main: 1.9, primary: 1.2, secondary: 0.7, tertiary: 0.4, minor: 0, service: 0 }, 1],
  [10, { main: 2.8, primary: 1.9, secondary: 1.1, tertiary: 0.7, minor: 0.3, service: 0 }, 1],
  [11, { main: 4, primary: 3.1, secondary: 1.9, tertiary: 1.3, minor: 0.6, service: 0 }, 1],
  [12, { main: 5.2, primary: 4.2, secondary: 3.2, tertiary: 2.4, minor: 1.2, service: 0.4 }, 1],
  [13, { main: 6.6, primary: 5.5, secondary: 4.6, tertiary: 3.7, minor: 2.4, service: 1 }, 1],
  [14, { main: 7.6, primary: 6.2, secondary: 5.6, tertiary: 5, minor: 4, service: 2 }, 1],
  ...[14.5, 15, 16, 17, 18, 19].map((zoom): [number, ByClass<number>, number] => [zoom, toScale(zoom), 1]),
];
/** Ramps are narrower than the road they leave. */
const ramp = (width: Expression) => ["*", width, ["case", is("ramp", 1), 0.62, 1]] as Expression;
const classes = ["main", "primary", "secondary", "tertiary", "minor", "service"] as const;
const roadWidth = (inner: boolean) =>
  byZoom(
    1.45,
    ...widthAt.map(([zoom, widths, edge]): [number, unknown] => [
      zoom,
      ramp(byClass(Object.fromEntries(classes.map((of) => [of, inner ? Math.max(0, widths[of] - 2 * edge) : widths[of]])) as ByClass<number>)),
    ]),
  );
/** Greater roads over lesser where they cross. */
const roadOrder = byClass({ main: 5, primary: 4, secondary: 3, tertiary: 2, minor: 1, service: 0 });

/** A colour some way to another. */
const mixed = (from: string, to: string, share: number) =>
  `#${[1, 3, 5].map((at) => Math.round(parseInt(from.slice(at, at + 2), 16) * (1 - share) + parseInt(to.slice(at, at + 2), 16) * share).toString(16).padStart(2, "0")).join("")}`;
/** Beyond the border (gl-map/vector/norway.ts marks it), which is drawn fainter, for Norway to stand out. */
const abroad = ["has", "abroad"] as unknown as Expression;

// ---------------------------------------------------------------------------
// Names.

const font = (name: MapFont) => [name];
/**
 * Where a project's dot or group stands on a place, its name steps aside to
 * whichever side is clear (see projectMarks in base-style.ts).
 */
const aside = (x: number, y: number) => ({
  "text-variable-anchor-offset": ["center", [0, 0], "left", [x, 0], "right", [-x, 0], "top", [0, y], "bottom", [0, -y]],
});

/** The overview's layers in a tone, lowest first. */
export function overviewLayers(tone: BaseTone): LayerSpecification[] {
  const c = palettes[tone];
  const faint = (colour: string) => ["case", abroad, mixed(colour, c.land, 0.5), colour] as Expression;
  const layers: LayerSpecification[] = [];
  const add = (layer: Values) => void layers.push(layer as unknown as LayerSpecification);
  const zooms = (minzoom?: number, maxzoom?: number) => ({ ...(minzoom !== undefined && { minzoom }), ...(maxzoom !== undefined && { maxzoom }) });
  type Drawn = { id: string; of: string; filter?: FilterSpecification; min?: number; max?: number; layout?: Values };
  const fill = ({ id, of, filter = area as FilterSpecification, min, max }: Drawn, paint: Values) =>
    add({ id, type: "fill", source, "source-layer": of, ...zooms(min, max), filter, paint });
  const stroke = ({ id, of, filter = line as FilterSpecification, min, max, layout = round }: Drawn, paint: Values) =>
    add({ id, type: "line", source, "source-layer": of, ...zooms(min, max), filter, layout, paint });
  const name = ({ id, of, filter, min, max, layout }: Drawn, ink: string | Expression, halo: { color?: string | Expression; width?: number } = {}) =>
    add({
      id,
      type: "symbol",
      source,
      "source-layer": of,
      ...zooms(min, max),
      ...(filter && { filter }),
      layout: { "text-field": norwegianName, "text-max-width": 8, ...layout },
      paint: { "text-color": ink, "text-halo-color": halo.color ?? c.halo, "text-halo-width": halo.width ?? 1.5, "text-halo-blur": 0.5 },
    });

  // The ground: plain from far off, what grows on it coming in towards the
  // street zooms (further out the tiles have none, or far too much).
  add({ id: "background", type: "background", paint: { "background-color": c.land } });
  const comesIn = byZoom(1, [8, 0], [10, 1]);
  fill({ id: "landcover_farmland", of: "landcover", filter: all(area, is("class", "farmland")), min: 8 }, { "fill-color": c.farm, "fill-opacity": comesIn });
  fill({ id: "landcover_wood", of: "landcover", filter: all(area, is("class", "wood")), min: 8 }, { "fill-color": c.forest, "fill-opacity": comesIn });
  fill({ id: "landcover_sand", of: "landcover", filter: all(area, is("class", "sand")), min: 10 }, { "fill-color": c.sand });
  fill({ id: "landcover_glacier", of: "landcover", filter: all(area, is("subclass", "glacier", "ice_shelf")), min: 6 }, { "fill-color": c.ice, "fill-opacity": byZoom(1, [6, 0.3], [9, 0.7]) });
  // Towns: small and firm from far off, for the country's to be made out,
  // then only the ground their streets are drawn on.
  fill(
    { id: "landuse_residential", of: "landuse", filter: all(area, is("class", "residential")), min: 4 },
    { "fill-color": byZoom(1, [8, faint(c.town)], [11, c.streets]), "fill-opacity": byZoom(1, [4, 0.7], [8, 0.8], [11, 1]) },
  );
  fill(
    { id: "landuse_works", of: "landuse", filter: all(area, is("class", "industrial", "commercial", "retail", "railway", "quarry", "garages")), min: 10 },
    { "fill-color": c.works, "fill-opacity": byZoom(1, [10, 0], [11.5, 1]) },
  );
  fill(
    {
      id: "landuse_park",
      of: "landcover",
      filter: all(area, is("subclass", "park", "garden", "recreation_ground", "golf_course", "village_green", "allotments", "grass", "meadow", "grassland")),
      min: 9,
    },
    { "fill-color": c.park, "fill-opacity": byZoom(1, [9, 0], [10.5, 0.9]) },
  );
  fill({ id: "landuse_cemetery", of: "landuse", filter: all(area, is("class", "cemetery")), min: 10 }, { "fill-color": c.park });
  fill({ id: "landuse_pitch", of: "landuse", filter: all(area, is("class", "pitch", "track", "stadium", "playground")), min: 13 }, { "fill-color": c.pitch, "fill-opacity": 0.75 });

  // Water, with a line along its shore close enough in for one.
  const water = all(area, ["!=", get("brunnel"), "tunnel"] as unknown as Expression);
  fill({ id: "water", of: "water", filter: water }, { "fill-color": c.water, "fill-antialias": false });
  stroke({ id: "water_shore", of: "water", filter: water, min: 8 }, { "line-color": c.shore, "line-width": byZoom(1, [8, 0.5], [12, 0.8], [16, 1.2]), "line-opacity": byZoom(1, [8, 0.4], [10, 0.8]) });
  stroke(
    { id: "waterway", of: "waterway", filter: all(line, ["!=", get("brunnel"), "tunnel"] as unknown as Expression) },
    {
      "line-color": c.stream,
      "line-width": byZoom(1.3, [6, 0.5], [10, ["match", get("class"), "river", 1.1, 0.4]], [14, ["match", get("class"), "river", 2.2, 1.2]], [19, ["match", get("class"), "river", 9, 5]]),
    },
  );
  // The ferries: where a road goes on over water.
  stroke(
    { id: "ferry", of: "transportation", filter: all(line, is("class", "ferry")), min: 6, layout: { "line-join": "round" } },
    { "line-color": c.ferry, "line-width": byZoom(1, [6, 0.9], [12, 1], [16, 1.4]), "line-dasharray": [4, 3.5], "line-opacity": byZoom(1, [6, 0.7], [9, 1], [12, 0.8]) },
  );

  // Airports.
  const runway = byZoom(1.5, [9, 1], [11, 3.4], [17, 50]);
  fill({ id: "aeroway-ground", of: "aeroway", filter: all(area, is("class", "aerodrome")), min: 9 }, { "fill-color": c.works, "fill-opacity": byZoom(1, [9, 0], [10, 1]) });
  fill({ id: "aeroway-area", of: "aeroway", filter: all(area, is("class", "runway", "taxiway", "apron", "helipad")), min: 10 }, { "fill-color": c.paved });
  stroke({ id: "aeroway-taxiway", of: "aeroway", filter: all(line, is("class", "taxiway")), min: 12 }, { "line-color": c.road, "line-width": byZoom(1.55, [12, 1], [20, 20]) });
  stroke({ id: "aeroway-runway-casing", of: "aeroway", filter: all(line, is("class", "runway")), min: 9, layout: { "line-cap": "butt" } }, { "line-color": c.edge.primary, "line-width": runway });
  stroke(
    { id: "aeroway-runway", of: "aeroway", filter: all(line, is("class", "runway")), min: 11, layout: { "line-cap": "butt" } },
    { "line-color": c.road, "line-width": byZoom(1.5, [11, 1.6], [17, 47]) },
  );

  // Squares and piers, and the buildings on them.
  fill({ id: "road_area_pier", of: "transportation", filter: all(area, is("class", "pier")) }, { "fill-color": c.paved });
  fill({ id: "road_area_square", of: "transportation", filter: all(area, is("class", "path", "minor", "service")), min: 13 }, { "fill-color": c.paved });
  stroke({ id: "road_pier", of: "transportation", filter: all(line, is("class", "pier")) }, { "line-color": c.paved, "line-width": byZoom(1.2, [13, 0.8], [17, 4]) });
  const [low, middle, tall] = c.building;
  fill(
    { id: "building", of: "building", min: 13 },
    { "fill-color": ["step", ["coalesce", get("render_height"), 0], low, 18, middle, 38, tall], "fill-opacity": byZoom(1, [13, 0], [13.8, 1]) },
  );
  stroke({ id: "building_edge", of: "building", filter: area as FilterSpecification, min: 14 }, { "line-color": c.buildingEdge, "line-width": byZoom(1, [14, 0.5], [17, 1]), "line-opacity": byZoom(1, [14, 0], [15, 1]) });

  // Roads: those in tunnels, dashed; then all the others, each class's two
  // lines under every road's core, so they open into one another where they
  // meet; then the bridges, over them.
  const drawn = is("class", "motorway", "trunk", "primary", "secondary", "tertiary", "minor", "service", "track");
  const { edge, far } = c;
  const lines = byClass({ main: edge.main, primary: edge.primary, secondary: edge.secondary, tertiary: edge.secondary, minor: edge.street, service: edge.street });
  const single = byClass({ main: faint(far.main), primary: faint(far.primary), secondary: faint(far.secondary), tertiary: faint(far.secondary), minor: far.street, service: far.street });
  const roadLines = {
    "line-color": byZoom(1, [9, single], [11, byClass({ main: faint(edge.main), primary: faint(edge.primary), secondary: faint(far.secondary), tertiary: faint(far.secondary), minor: far.street, service: far.street })], [13, lines]),
    "line-width": roadWidth(false),
  };
  const roadCore = (colour: string | Expression) => ({ "line-color": colour, "line-width": roadWidth(true) });
  const butt = { "line-cap": "butt", "line-join": "round", "line-sort-key": roadOrder };
  const joined = { ...round, "line-sort-key": roadOrder };
  const inTunnel = is("brunnel", "tunnel");
  const onBridge = is("brunnel", "bridge");
  stroke({ id: "tunnel_lines", of: "transportation", filter: all(line, drawn, inTunnel), min: 5, layout: butt }, { ...roadLines, "line-dasharray": [1.4, 0.9], "line-opacity": 0.85 });
  stroke({ id: "tunnel_core", of: "transportation", filter: all(line, drawn, inTunnel), min: 9, layout: joined }, roadCore(c.tunnel));
  stroke(
    { id: "highway_path", of: "transportation", filter: all(line, is("class", "path"), not(inTunnel)), min: 13, layout: { "line-join": "round" } },
    { "line-color": c.path, "line-width": byZoom(1.3, [13, 0.6], [16, 1.1], [19, 2.4]), "line-dasharray": [3, 1.6], "line-opacity": byZoom(1, [13, 0], [14.5, 0.9]) },
  );
  stroke({ id: "road_lines", of: "transportation", filter: all(line, drawn, not(inTunnel)), min: 4, layout: joined }, roadLines);
  // Close in, as pale asphalt.
  const surface = byZoom(1, [deepens.from - 1, c.road], [deepens.to - 1, c.asphalt]);
  stroke({ id: "road_core", of: "transportation", filter: all(line, drawn, not(inTunnel)), min: 9, layout: joined }, roadCore(surface));

  // Railways: thin from far off, then a band with light dashes; sidings and
  // yards a thin line each, so a station's tracks don't make a grey field.
  // The metro and the light rail are drawn as the railway is; trams, thin.
  const mainRail = [is("class", "rail", "transit"), not(is("subclass", "tram")), not(["has", "service"] as unknown as Expression)] as const;
  const rail = { "line-color": c.rail, "line-width": byZoom(1.3, [8, 0.8], [11, 1.3], [13, 1.8], [15, 2.4], [16, 3], [19, 7]) };
  stroke({ id: "railway_tunnel", of: "transportation", filter: all(line, ...mainRail, inTunnel), min: 9, layout: { "line-join": "round" } }, { "line-color": c.rail, "line-width": byZoom(1.3, [9, 0.7], [13, 1], [16, 1.8], [19, 5]), "line-dasharray": [2.5, 2], "line-opacity": 0.75 });
  stroke(
    { id: "railway_minor", of: "transportation", filter: all(line, is("class", "rail"), ["has", "service"] as unknown as Expression, not(inTunnel)), min: 13, layout: { "line-join": "round" } },
    { "line-color": c.rail, "line-width": byZoom(1.3, [13, 0.5], [16, 1], [19, 2.4]), "line-opacity": byZoom(1, [13, 0], [14, 0.6]) },
  );
  stroke(
    { id: "railway_transit", of: "transportation", filter: all(line, is("subclass", "tram"), not(inTunnel)), min: 13, layout: { "line-join": "round" } },
    { "line-color": c.rail, "line-width": byZoom(1.3, [13, 0.7], [16, 1.3], [19, 3]), "line-opacity": byZoom(1, [13, 0], [14, 0.75]) },
  );
  stroke({ id: "railway", of: "transportation", filter: all(line, ...mainRail, not(inTunnel)), min: 8, layout: { "line-join": "round" } }, rail);
  stroke(
    { id: "railway_dashline", of: "transportation", filter: all(line, ...mainRail, not(inTunnel)), min: 12, layout: { "line-join": "round" } },
    { "line-color": c.railGap, "line-width": byZoom(1.3, [12, 0], [13, 0.8], [15, 1.2], [16, 1.6], [19, 4.4]), "line-dasharray": [5, 5] },
  );
  stroke({ id: "bridge_lines", of: "transportation", filter: all(line, drawn, onBridge), min: 13, layout: butt }, roadLines);
  stroke({ id: "bridge_core", of: "transportation", filter: all(line, drawn, onBridge), min: 13, layout: joined }, roadCore(surface));

  // Borders, on land: a country's is a line down a soft band, a county's
  // dashed.
  const onLand = ["!=", get("maritime"), 1] as unknown as Expression;
  const country = all(is("admin_level", 2), onLand, ["!=", get("disputed"), 1] as unknown as Expression);
  stroke({ id: "boundary_state", of: "boundary", filter: all(is("admin_level", 4), onLand), min: 5 }, { "line-color": c.county, "line-width": byZoom(1, [5, 0.6], [10, 1.1]), "line-dasharray": [2.5, 2.5], "line-opacity": byZoom(1, [5, 0.6], [8, 1], [12, 0.7]) });
  stroke({ id: "boundary_country_band", of: "boundary", filter: country }, { "line-color": c.border, "line-width": byZoom(1, [3, 3], [7, 6], [12, 9]), "line-opacity": 0.16 });
  stroke({ id: "boundary_country", of: "boundary", filter: country }, { "line-color": c.border, "line-width": byZoom(1, [3, 0.7], [7, 1.1], [12, 1.5]) });

  // Names, the least important first: those after them are placed before
  // them. In sentence case, as the site is; water's in italics, as maps have
  // it. Ranked by weight and ink rather than size alone.
  const street = { "text-font": font("Plex Sans Regular"), "symbol-placement": "line", "text-rotation-alignment": "map", "text-pitch-alignment": "viewport" };
  name(
    { id: "highway_name_other", of: "transportation_name", filter: all(line, not(is("class", "motorway"))), min: 13, layout: { ...street, "symbol-spacing": 350, "text-max-angle": 30, "text-size": byZoom(1, [13, 10], [16, 12], [17, 13], [19, 15.5]) } },
    // On its road: firmer as that deepens, on a halo of the same, which a line painted down it stops short of.
    byZoom(1, [deepens.from - 1, c.ink.street], [deepens.to - 1, c.ink.onStreet]),
    { color: byZoom(1, [deepens.from - 1, c.halo], [deepens.to - 1, c.streetHalo]) },
  );
  /**
   * A sign on the place itself, and its name beside it, on whichever side is
   * clear: a station's own line is often on one.
   */
  const signed = (sign: string, clear: number, { layout, ...drawn }: Drawn, ink: string) => {
    const [across, down] = [clear + 0.1, clear + 0.4];
    name({ ...drawn, layout: { "text-variable-anchor-offset": ["left", [across, 0], "right", [-across, 0], "top", [0, down], "bottom", [0, -down]], "text-line-height": 1.1, ...layout, "text-padding": 2 } }, ink);
    name({ ...drawn, id: `${drawn.id}_sign`, layout: { ...layout, "text-field": sign, "text-padding": 0 } }, ink);
  };
  const hasName = ["has", "name"] as unknown as Expression;
  name(
    {
      id: "mountain_peak",
      of: "mountain_peak",
      filter: all(is("class", "peak", "volcano"), hasName, ["==", get("rank"), 1] as unknown as Expression, [">=", ["coalesce", get("ele"), 0], ["step", ["zoom"], 1200, 10, 600, 12, 200]] as unknown as Expression),
      min: 8,
      layout: { "text-field": ["concat", `${mapSigns.peak}\n`, norwegianName], "text-font": font("Plex Sans Regular"), "text-size": byZoom(1, [8, 9.5], [13, 11.5]), "text-line-height": 1.1, "text-anchor": "top", "text-offset": [0, -0.62], "text-padding": 14 },
    },
    c.ink.peak,
  );
  // What people travel to that the map's projects are often about.
  name(
    { id: "poi_place", of: "poi", filter: all(point, hasName, is("subclass", "university", "college", "stadium", "museum", "theatre", "library", "townhall")), min: 14, layout: { "text-font": font("Plex Sans Regular"), "text-size": byZoom(1, [14, 10.5], [18, 13]), "text-padding": 10, ...aside(0, 0) } },
    c.ink.hamlet,
  );
  signed(
    mapSigns.hospital,
    0.55,
    { id: "poi_hospital", of: "poi", filter: all(point, hasName, is("subclass", "hospital")), min: 13, layout: { "text-size": byZoom(1, [13, 10.5], [18, 13]), "text-font": font("Plex Sans Regular") } },
    c.ink.part,
  );
  const watery = { color: c.waterHalo, width: 1 };
  const italic = { "text-font": font("Plex Sans Italic") };
  name({ id: "water_name_line", of: "water_name", filter: line as FilterSpecification, layout: { ...italic, "symbol-placement": "line", "symbol-spacing": 500, "text-letter-spacing": 0.08, "text-size": byZoom(1, [6, 11], [12, 13]) } }, c.ink.water, watery);
  name(
    { id: "water_name", of: "water_name", filter: all(point, is("class", "lake", "bay", "strait")), min: 9, layout: { ...italic, "text-max-width": 6, "text-letter-spacing": 0.04, "text-size": byZoom(1, [9, 10.5], [14, 13]), "text-padding": 8 } },
    c.ink.water,
    watery,
  );
  name(
    { id: "water_name_sea", of: "water_name", filter: all(point, is("class", "sea", "ocean")), max: 9, layout: { ...italic, "text-max-width": 6, "text-line-height": 1.5, "text-letter-spacing": 0.18, "text-size": byZoom(1, [3, 11], [6, 14.5], [9, 18]), "text-padding": 8 } },
    c.ink.water,
    watery,
  );
  const quiet = { "text-font": font("Plex Sans Regular"), "text-size": byZoom(1, [10, 10.5], [15, 12.5]) };
  name({ id: "place_other", of: "place", filter: all(point, is("class", "hamlet", "isolated_dwelling", "neighbourhood", "quarter", "island")), min: 10, max: 15.5, layout: { ...quiet, "text-padding": 6, ...aside(1, 0.9) } }, c.ink.hamlet);
  signed(
    mapSigns.airport,
    0.65,
    { id: "aerodrome_label", of: "aerodrome_label", filter: all(["has", "iata"] as unknown as Expression, not(abroad)), min: 8, layout: { "text-size": byZoom(1, [8, 10.5], [13, 12.5]), "text-font": font("Plex Sans Medium") } },
    c.ink.airport,
  );
  name({ id: "place_suburb", of: "place", filter: all(point, is("class", "suburb")), min: 10, max: 15.5, layout: { "text-font": font("Plex Sans Medium"), "text-size": byZoom(1, [10, 10.5], [12, 11.5], [15, 14.5]), "text-padding": byZoom(1, [10, 14], [12, 8], [14, 4]), ...aside(1, 0.9) } }, c.ink.part);
  // Stations: rings on the line, for the ways they're on to be told by.
  const stations = (subway: boolean) => all(point, hasName, is("class", "railway"), subway ? is("subclass", "subway") : is("subclass", "station", "halt"));
  signed(mapSigns.station, 0.5, { id: "poi_subway", of: "poi", filter: stations(true), min: 13, layout: { "text-size": byZoom(1, [13, 10], [17, 12.5]), "text-font": font("Plex Sans Regular") } }, c.ink.station);
  signed(mapSigns.station, 0.5, { id: "poi_station", of: "poi", filter: stations(false), min: 12, layout: { "text-size": byZoom(1, [12, 10.5], [17, 13.5]), "text-font": font("Plex Sans Medium") } }, c.ink.station);

  const at = (kind: string, home: Expression) => all(point, is("class", kind), home);
  const village = { "text-font": font("Plex Sans Regular"), "text-size": byZoom(1, [8, 11], [14, 14]), "text-padding": 4, ...aside(1.9, 1.4) };
  name({ id: "place_village_abroad", of: "place", filter: at("village", abroad), max: 14.5, layout: village }, c.ink.abroad);
  name({ id: "place_village", of: "place", filter: at("village", not(abroad)), max: 14.5, layout: village }, c.ink.village);

  // The land's own names, written along it (gl-map/vector/norway.ts): the
  // fjords and the sea as water's are, heights, valleys and islands spread
  // out over what they name, the counties in capitals.
  type Land = { max: number; size: Expression; spacing: number; face?: MapFont; more?: Values };
  const land = (kind: string, { max, size, spacing, face = "Plex Sans Regular", more }: Land, ink: string, halo?: { color?: string; width?: number }) =>
    name(
      {
        id: `norway_${kind}`,
        of: "norway",
        filter: all(is("class", kind)),
        max,
        layout: { "text-font": font(face), "symbol-placement": "line", "text-max-angle": 40, "text-letter-spacing": spacing, "text-size": size, "text-padding": 6, ...more },
      },
      ink,
      halo,
    );
  // Beside the road and the river down it.
  land("valley", { max: 11, size: byZoom(1, [6, 10.5], [10, 13]), spacing: 0.16, more: { "text-offset": [0, -1.15] } }, c.ink.nature);
  land("isle", { max: 10.5, size: byZoom(1, [5, 11], [10, 15]), spacing: 0.14 }, c.ink.nature);
  land("mountain", { max: 11, size: byZoom(1, [6, 11], [10, 15]), spacing: 0.2 }, c.ink.nature);
  land("ice", { max: 11, size: byZoom(1, [7, 10.5], [10, 13.5]), spacing: 0.1, face: "Plex Sans Italic" }, c.ink.water);
  land("county", { max: 8, size: byZoom(1, [5, 9.5], [8, 13]), spacing: 0.24, more: { "text-transform": "uppercase", "text-padding": 2 } }, c.ink.country, { width: 1.2 });
  land("fjord", { max: 13, size: byZoom(1, [6, 11], [9, 13.5], [12, 16]), spacing: 0.1, face: "Plex Sans Italic" }, c.ink.water, watery);
  land("sea", { max: 11, size: byZoom(1, [3, 11], [6, 14], [10, 19]), spacing: 0.2, face: "Plex Sans Italic" }, c.ink.water, watery);

  // The roads' numbers over the names of suburbs and villages, which would
  // otherwise hide most of them, and under those of towns and cities.
  layers.push(roadSignLayer(tone));
  const town = { "text-font": font("Plex Sans Medium"), "text-size": byZoom(1, [6, 11.5], [9, 13], [13, 17]), ...aside(1.9, 1.4) };
  name({ id: "place_town_abroad", of: "place", filter: at("town", abroad), max: 15, layout: { ...town, "text-font": font("Plex Sans Regular") } }, c.ink.abroad);
  name({ id: "place_town", of: "place", filter: at("town", not(abroad)), max: 15, layout: town }, c.ink.town);
  const city = { "text-font": font("Plex Sans SemiBold"), "text-letter-spacing": -0.005, ...aside(1.9, 1.4) };
  name({ id: "place_city_abroad", of: "place", filter: at("city", abroad), max: 14, layout: { ...city, "text-font": font("Plex Sans Regular"), "text-size": byZoom(1, [4, 11.5], [9, 14.5], [13, 19]) } }, c.ink.abroad);
  const ranked = (large: boolean) => [large ? "<=" : ">", get("rank"), 3] as unknown as Expression;
  name({ id: "place_city", of: "place", filter: all(point, is("class", "city"), not(abroad), ranked(false)), max: 14, layout: { ...city, "text-size": byZoom(1, [5, 12.5], [9, 16], [13, 20]) } }, c.ink.city, { width: 1.8 });
  name({ id: "place_city_large", of: "place", filter: all(point, is("class", "city"), not(abroad), ranked(true)), max: 13, layout: { ...city, "text-size": byZoom(1, [4, 13.5], [8, 17.5], [12, 21]) } }, c.ink.city, { width: 2 });
  name(
    { id: "place_country", of: "place", filter: all(point, is("class", "country")), max: 6.5, layout: { "text-font": font("Plex Sans Regular"), "text-transform": "uppercase", "text-letter-spacing": 0.32, "text-size": byZoom(1, [2, 10], [6, 15]) } },
    c.ink.country,
    { width: 1.2 },
  );
  return layers;
}
