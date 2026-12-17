/**
 * The overview map's roads: main roads stand out from streets, and carry
 * their numbers on plates like Norway's road signs.
 *
 * Zooms here are the base map's, one less than the explorer's (256-pixel tiles).
 */
import type maplibregl from "maplibre-gl";
import { imageContext } from "./map-image";

type Expression = maplibregl.ExpressionSpecification;
type Layer = maplibregl.LayerSpecification;
type RoadTone = "light" | "dark";

const roadClass: Expression = ["get", "class"];
/** A value by the road's class, among those the style draws as major. */
const byClass = (trunk: unknown, primary: unknown, other: unknown) =>
  ["match", roadClass, "trunk", trunk, "primary", primary, other] as Expression;

/**
 * A road's fill and the edge around it. Motorways and trunk roads (most
 * European roads and riksveier) are the furthest from the land's tone,
 * primary roads halfway there, and the rest as quiet as streets. Warm greys:
 * a hue would read as a project, whose colours are their statuses. In a
 * tunnel they're an outline, near the land's tone.
 */
type RoadColours = { fill: string; edge: string };
const colours: Record<RoadTone, Record<"main" | "primary" | "tunnel" | "other", RoadColours>> = {
  light: {
    main: { fill: "#c8c3ba", edge: "#ada79d" },
    primary: { fill: "#e2ded7", edge: "#c9c4bb" },
    tunnel: { fill: "#e3e1db", edge: "#cbc7bf" },
    other: { fill: "#ffffff", edge: "#d3d3ce" },
  },
  dark: {
    main: { fill: "#4d4943", edge: "#0c0c0c" },
    primary: { fill: "#33312d", edge: "#0c0c0c" },
    tunnel: { fill: "#24221f", edge: "#3b3833" },
    other: { fill: "#121212", edge: "rgba(60,60,60,0.8)" },
  },
};
/**
 * Zoomed out, roads are plain lines: the lesser of them this, and main ones
 * fainter the more of them there are in view.
 */
const far: Record<RoadTone, { main: string; other: string }> = {
  light: { main: "#d0ccc4", other: "#dcdcd7" },
  dark: { main: "#3c3934", other: "#2a2a2a" },
};

/** Ramps are narrower than the road they leave. */
const ramp = (width: unknown): Expression =>
  ["*", width, ["case", ["==", ["get", "ramp"], 1], 0.6, 1]] as Expression;
/** Values by zoom, growing by `base` between them (1 evenly). */
const byZoom = (base: number, ...stops: [number, unknown][]): Expression =>
  ["interpolate", ["exponential", base], ["zoom"], ...stops.flat()] as Expression;

const inTunnel: Expression = ["==", ["get", "brunnel"], "tunnel"];
/** A colour, or another in a tunnel. */
const orTunnel = (tunnel: string, colour: unknown): Expression =>
  ["case", inTunnel, tunnel, colour] as Expression;
/** Greater roads over lesser where they cross, and tunnels under them all. */
const order = { "line-sort-key": ["case", inTunnel, -1, byClass(2, 1, 0)] };

function roadLayer(id: string, tone: RoadTone) {
  const { main, primary, tunnel, other } = colours[tone];
  // Tunnels on lesser roads look as their roads do.
  const major = (part: keyof RoadColours) =>
    byClass(orTunnel(tunnel[part], main[part]), orTunnel(tunnel[part], primary[part]), other[part]);
  switch (id) {
    case "highway_major_subtle":
      return {
        layout: order,
        paint: {
          "line-color": byZoom(
            1,
            [6, byClass(far[tone].main, primary.fill, far[tone].other)],
            [9, byClass(main.fill, primary.fill, far[tone].other)],
          ),
          "line-width": byZoom(
            1,
            [6, byClass(0.8, 0.4, 0)],
            [8, byClass(1.7, 1.3, 1)],
            [11, byClass(2.8, 2.2, 1.6)],
          ),
        },
      };
    case "highway_major_casing":
      return {
        layout: order,
        paint: {
          "line-color": major("edge"),
          "line-width": byZoom(
            1.3,
            [11, ramp(byClass(4.6, 3.8, 3.2))],
            [20, ramp(byClass(26, 24, 23))],
          ),
        },
      };
    case "highway_major_inner":
      return {
        layout: order,
        paint: {
          "line-color": major("fill"),
          "line-width": byZoom(
            1.3,
            [11, ramp(byClass(3.4, 2.6, 2.1))],
            [20, ramp(byClass(22, 21, 20))],
          ),
        },
      };
    case "highway_motorway_subtle":
      return { paint: { "line-color": far[tone].main } };
    case "highway_motorway_casing":
      return {
        layout: order,
        paint: {
          "line-color": byZoom(
            1,
            [6, orTunnel(tunnel.edge, far[tone].main)],
            [9, orTunnel(tunnel.edge, main.edge)],
          ),
          "line-width": byZoom(1.4, [5.8, 0], [6, ramp(2.6)], [20, ramp(36)]),
        },
      };
    case "highway_motorway_inner":
      return {
        layout: order,
        paint: {
          "line-color": byZoom(
            1,
            [6, orTunnel(tunnel.fill, far[tone].main)],
            [9, orTunnel(tunnel.fill, main.fill)],
          ),
          "line-width": byZoom(1.4, [4, ramp(2)], [6, ramp(1.8)], [20, ramp(30)]),
        },
      };
  }
}

// ---------------------------------------------------------------------------
// Road numbers.

/**
 * The numbers signed as riksveier, white on green as European roads are;
 * any other is a fylkesvei's, black on white. The map's data doesn't tell
 * them apart. From NVDB (vegobjekttype 915, Vegsystem: riksveg,
 * eksisterende), December 2026.
 */
const riksveier = new Set(
  (
    "2 3 4 5 7 9 13 15 19 22 25 36 41 52 70 73 77 80 83 85 92 94 110 150 159 162 163 191 " +
    "204 226 291 350 354 400 426 444 509 555 580 651 658 706 827"
  ).split(" "),
);
type SignKind = "green" | "white" | "ring";
function signKind(number: string, abroad: boolean): SignKind {
  if (/^E ?\d/.test(number)) return "green";
  if (/^ring/i.test(number)) return "ring";
  return !abroad && riksveier.has(number) ? "green" : "white";
}
/** The signs' own colours, dimmed in the dark. */
const signs: Record<RoadTone, Record<"green" | "white", { plate: string; ink: string }>> = {
  light: {
    green: { plate: "#007a4d", ink: "#ffffff" },
    white: { plate: "#ffffff", ink: "#2b2b29" },
  },
  dark: {
    green: { plate: "#0a6142", ink: "#e6ebe8" },
    white: { plate: "#b5b4b0", ink: "#171716" },
  },
};
const signPrefix = "planfri-road";
const signFont = () =>
  `600 10px ${getComputedStyle(document.body).fontFamily || "sans-serif"}`;

/** A plate's image's name: its tone, where its road is, and its numbers. */
export const roadSignId = (tone: RoadTone, abroad: boolean, ref: string) => `${signPrefix}:${tone}:${abroad ? "abroad" : "norway"}:${ref}`;

/**
 * A road's numbers as plates side by side ("E 6;E 16", "150;Ring 3"), drawn
 * when the map first asks for them: a border runs just inside a green
 * plate's edge, around a white one's, and a ring road's has round ends.
 */
export function addRoadSign(map: maplibregl.Map, id: string) {
  if (!id.startsWith(`${signPrefix}:`)) return false;
  if (map.hasImage(id)) return true;
  const image = roadSignImage(id);
  if (image) map.addImage(id, image.data, { pixelRatio: image.ratio });
  return true;
}

/**
 * A plate's image as `roadSignId` names it, at twice its size in CSS pixels
 * (`ratio`); null for a name that isn't a plate's, or with no canvas.
 */
export function roadSignImage(id: string): { data: ImageData; ratio: number } | null {
  const [prefix, tone, where, ...rest] = id.split(":");
  if (prefix !== signPrefix || (tone !== "light" && tone !== "dark")) return null;
  const numbers = [...new Set(rest.join(":").split(";").map((part) => part.trim()))].filter(Boolean);
  const context = imageContext();
  if (!context || !numbers.length) return null;
  const font = signFont();
  context.font = font;
  const height = 16;
  const gap = 2;
  const plates = numbers.map((number) => {
    const kind = signKind(number, where === "abroad");
    // The E stands a little apart from its number, as on the signs.
    const text = number.replace(/^E ?(?=\d)/, "E ");
    const pad = kind === "ring" ? 7 : 5;
    return { kind, text, width: Math.max(height, Math.ceil(context.measureText(text).width) + pad * 2) };
  });
  const width = plates.reduce((sum, plate) => sum + plate.width, 0) + gap * (plates.length - 1);
  const ratio = 2;
  // Sizing the canvas clears what was set on it.
  context.canvas.width = width * ratio;
  context.canvas.height = height * ratio;
  context.scale(ratio, ratio);
  context.font = font;
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  let x = 0;
  for (const { kind, text, width: plateWidth } of plates) {
    const { plate, ink } = signs[tone][kind === "green" ? "green" : "white"];
    const radius = kind === "ring" ? height / 2 : 3;
    const inset = kind === "green" ? 1.5 : 1;
    context.beginPath();
    context.roundRect(x, 0, plateWidth, height, radius);
    context.fillStyle = plate;
    context.fill();
    context.beginPath();
    context.roundRect(x + inset, inset, plateWidth - inset * 2, height - inset * 2, radius - inset / 2);
    context.lineWidth = 1;
    context.strokeStyle = ink;
    context.stroke();
    context.fillStyle = ink;
    // Centred by the figures' own height.
    const { actualBoundingBoxAscent } = context.measureText("0");
    context.fillText(text, x + plateWidth / 2, (height + actualBoundingBoxAscent) / 2);
    x += plateWidth + gap;
  }
  return { data: context.getImageData(0, 0, context.canvas.width, context.canvas.height), ratio };
}

/** A road's network, where it's another country's own ("SE:RV"); E roads have none. */
function isAbroad(network: unknown) {
  return typeof network === "string" && network.includes(":") && !network.startsWith("NO:");
}

/**
 * Where the plates go is worked out here rather than by the style: the
 * style labels each piece of a road in each tile on its own, and a road
 * comes in many pieces (at every bridge, tunnel and junction), so plates
 * bunched where pieces were short and went missing where they were long.
 *
 * Instead a plate goes where its road crosses a line of a grid fixed to the
 * world, the lines `spacing` apart at the nearest whole zoom. Each zoom's
 * lines include the one before's, and its plates are those of the zoom
 * before plus those of its own lines with room around them. So a plate
 * depends only on its road nearby: plates already up don't move, a zoom in
 * only adds plates and a zoom out only takes them away.
 */
export const roadSignSource = "planfri-road-signs";
const roadSource = "openmaptiles";
const roadNames = "transportation_name";
const spacing = 240;
type Point = [number, number];
type Sign = {
  ref: string;
  abroad: boolean;
  rank: number;
  roadClass: string;
  at: Point;
  depth: number;
  order: number;
};
/** The roads that may be numbered at some zoom (see `numbered`), as the tiles are asked for them. */
const numberedRoads: maplibregl.FilterSpecification = [
  "all",
  ["has", "ref"],
  ["match", ["get", "class"], ["motorway", "trunk", "primary", "secondary"], true, false],
];
/** The zoom the plates are worked out from, and how far out from there. */
const farthest = 5;
const rank: Record<string, number> = { motorway: 0, trunk: 1, primary: 2, secondary: 3 };

/** The classes numbered at a zoom: European roads first, then more as there's room. */
function numbered(zoom: number, roadClass: string, ref: string) {
  const main = roadClass === "motorway" || roadClass === "trunk";
  if (zoom < 9) return main && ref.startsWith("E");
  if (zoom < 10.5) return main;
  if (zoom < 12) return main || roadClass === "primary";
  return roadClass in rank;
}

/** How many zooms out a grid line is still one: as many as its index halves. */
const depth = (index: number) => (index === 0 ? 40 : Math.log2(index & -index));
/** A fixed order among plates of equal standing, the same at every zoom. */
function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) / 2 ** 32;
}

/** Plates up now, by number, where they are. */
type Placed = Map<string, GeoJSON.Position[]>;

/** A numbered road in the view's tiles: its number, class, network and lines (longitude, latitude). */
export type NumberedRoad = { ref: string; roadClass: string; network: unknown; lines: GeoJSON.Position[][] };
/** A plate placed: its numbers, where its road is, its rank (main roads first) and its place. */
export type PlacedSign = { ref: string; abroad: boolean; rank: number; at: GeoJSON.Position };

function signPoints(map: maplibregl.Map, before: Placed): GeoJSON.FeatureCollection {
  const roads: NumberedRoad[] = [];
  for (const feature of map.querySourceFeatures(roadSource, { sourceLayer: roadNames, filter: numberedRoads, validate: false })) {
    const { ref, class: roadClass, route_1_network: network } = feature.properties ?? {};
    const { geometry } = feature;
    const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.type === "MultiLineString" ? geometry.coordinates : [];
    if (ref != null && typeof roadClass === "string") roads.push({ ref: String(ref), roadClass, network, lines });
  }
  return {
    type: "FeatureCollection",
    features: placeSigns(roads, map.getZoom(), before).map(({ ref, abroad, rank, at }) => ({
      type: "Feature",
      properties: { ref, where: abroad ? "abroad" : "norway", rank },
      geometry: { type: "Point", coordinates: at },
    })),
  };
}

/**
 * The plates for the roads in view at a zoom (MapLibre's), those up before
 * (`before`) kept where they are: see `placeRoadSigns`.
 */
export function placeSigns(roads: NumberedRoad[], zoom: number, before: Placed): PlacedSign[] {
  const level = Math.round(zoom);
  const scale = 512 * 2 ** level;
  const world = (position: GeoJSON.Position): Point => {
    const lng = position[0];
    const sin = Math.sin((Math.max(-85, Math.min(85, position[1])) * Math.PI) / 180);
    return [
      ((lng + 180) / 360) * scale,
      (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
    ];
  };
  // A pixel on screen, in this grid's pixels.
  const pixel = 2 ** (level - zoom);
  const signs: Sign[] = [];
  for (const { ref, roadClass, network, lines } of roads) {
    // Long ones abroad are lists rather than numbers; fylkesveier from 1000 up carry none.
    if (ref.length > 14 || Number(ref) >= 1000 || !numbered(zoom, roadClass, ref)) continue;
    const sign = { ref, roadClass, abroad: isAbroad(network), rank: rank[roadClass] ?? 4 };
    for (const line of lines) {
      const points = line.map(world);
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        // Crossings of the lines across (0) and down (1).
        for (const axis of [0, 1]) {
          const other = 1 - axis;
          const from = Math.min(a[axis], b[axis]);
          const to = Math.max(a[axis], b[axis]);
          for (let index = Math.floor(from / spacing) + 1; index * spacing <= to; index++) {
            const t = (index * spacing - a[axis]) / (b[axis] - a[axis]);
            const at: Point = [0, 0];
            at[axis] = index * spacing;
            at[other] = a[other] + t * (b[other] - a[other]);
            signs.push({ ...sign, at, depth: depth(index), order: hash(`${ref}:${axis}:${index}`) });
          }
        }
      }
    }
  }
  // Plates up now stay where they are: one within a few pixels takes its place.
  const now = new Map<string, Point[]>();
  for (const [ref, positions] of before) now.set(ref, positions.map(world));
  for (const sign of signs) {
    const near = now
      .get(sign.ref)
      ?.find((at) => Math.hypot(at[0] - sign.at[0], at[1] - sign.at[1]) < 10 * pixel);
    if (near) sign.at = near;
  }
  // Zoom by zoom from far out, each keeping the plates of the one before and
  // adding those of its own lines with room around them (not on top of
  // another piece of the same crossing, the other way of a divided road, a
  // junction's).
  signs.sort((a, b) => a.order - b.order);
  const kept = new Map<string, Sign[]>();
  for (let at = farthest; at <= level; at++) {
    const room = spacing * 0.6 * 2 ** (level - at);
    for (const sign of signs) {
      if (sign.depth < level - at || !numbered(Math.min(at, zoom), sign.roadClass, sign.ref)) continue;
      const same = kept.get(sign.ref) ?? [];
      if (same.some(({ at }) => Math.hypot(at[0] - sign.at[0], at[1] - sign.at[1]) < room)) continue;
      same.push(sign);
      kept.set(sign.ref, same);
    }
  }
  return [...kept.values()].flat().map(({ ref, abroad, rank, at: [x, y] }) => ({
    ref,
    abroad,
    rank,
    at: [(x / scale) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / scale))) * 180) / Math.PI],
  }));
}

/**
 * Keeps the plates placed for the view, once it has settled: when the map
 * is idle after a move or new tiles. Not sooner: each zoom's tiles tell the
 * roads a little differently (where a road's numbers join, which roads
 * there are), so plates worked out from the last zoom's tiles would shift
 * again as the new ones came in. Placing them again moves none that still
 * fit. Nothing to do on a map without them. Worked out once the page is
 * idle too, in a task of its own: reading the roads out of the tiles comes
 * to tens of milliseconds on a phone, which on the frame the map came to
 * rest on would make it a long one.
 */
export function placeRoadSigns(map: maplibregl.Map) {
  let last = "";
  let placed: Placed = new Map();
  let stale = true;
  let waiting: (() => void) | null = null;
  const place = () => {
    waiting = null;
    if (!stale || map.isMoving()) return;
    const source = map.getSource<maplibregl.GeoJSONSource>(roadSignSource);
    if (!source) return;
    stale = false;
    const data = signPoints(map, placed);
    placed = new Map();
    for (const { properties, geometry } of data.features)
      if (geometry.type === "Point")
        placed.set(properties?.ref, [...(placed.get(properties?.ref) ?? []), geometry.coordinates]);
    const json = JSON.stringify(data);
    if (json === last) return;
    last = json;
    source.setData(data);
  };
  const idle = () => {
    if (stale && !waiting) waiting = whenIdle(place);
  };
  const moved = () => {
    stale = true;
  };
  const tiles = (event: maplibregl.MapSourceDataEvent) => {
    if (event.sourceId === roadSource && event.tile) stale = true;
  };
  // A style set anew starts with no plates.
  const restyled = () => {
    last = "";
    placed = new Map();
    stale = true;
  };
  map.on("moveend", moved);
  map.on("sourcedata", tiles);
  map.on("idle", idle);
  map.on("style.load", restyled);
  return () => {
    waiting?.();
    map.off("moveend", moved);
    map.off("sourcedata", tiles);
    map.off("idle", idle);
    map.off("style.load", restyled);
  };
}

/** Runs `task` once the page is idle, or within half a second; returns what cancels it. */
function whenIdle(task: () => void) {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(task, { timeout: 500 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(task, 50);
  return () => clearTimeout(handle);
}

/** The plates' own source, empty until placed. */
export const roadSignSources: Record<string, maplibregl.SourceSpecification> = {
  [roadSignSource]: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
};

function signLayer(layer: maplibregl.SymbolLayerSpecification, tone: RoadTone) {
  return {
    id: layer.id,
    type: "symbol",
    source: roadSignSource,
    layout: {
      "icon-image": ["concat", `${signPrefix}:${tone}:`, ["get", "where"], ":", ["get", "ref"]],
      "icon-rotation-alignment": "viewport",
      "icon-pitch-alignment": "viewport",
      "icon-padding": 4,
      "symbol-sort-key": ["get", "rank"],
    },
  } as maplibregl.SymbolLayerSpecification;
}

/** An overview layer with its roads' look; any other as it is. */
export function withRoads(layer: Layer, tone: RoadTone): Layer {
  if (layer.id === "highway_name_motorway" && layer.type === "symbol") return signLayer(layer, tone);
  const road = roadLayer(layer.id, tone);
  if (!road) return layer;
  return {
    ...layer,
    layout: { ...layer.layout, ...road.layout },
    paint: { ...layer.paint, ...road.paint },
  } as Layer;
}
/**
 * The plates over the names of suburbs and villages, which would otherwise
 * hide most of them, and under those of towns and cities.
 */
export function withRoadSignsOrdered(layers: Layer[]): Layer[] {
  const signs = layers.find(isRoadSigns);
  const towns = layers.findIndex((layer) => layer.id === "place_town");
  if (!signs || towns < 0) return layers;
  const rest = layers.filter((layer) => layer !== signs);
  rest.splice(rest.indexOf(layers[towns]), 0, signs);
  return rest;
}
/** Whether a layer is the road numbers' plates, drawn at full strength. */
export const isRoadSigns = (layer: Layer) => layer.id === "highway_name_motorway";
