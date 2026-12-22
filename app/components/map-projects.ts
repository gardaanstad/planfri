/**
 * The projects on the map, drawn by MapLibre: each project's shape (an
 * area, an alignment, a district's boundary) and its dot, as GeoJSON in two
 * sources, styled by layers whose look follows each project's feature
 * state: shown or not, open, lit under the pointer, hovered, focused.
 *
 * Layers draw in tiers, lowest first: districts, then proposals, then what's
 * decided on, then the open and hovered projects over them all ("up"), then
 * the dots. A project comes up by its feature state alone, with no data
 * read again: the up layers draw the same features, and each layer draws a
 * project only in the tier its state names. Lines carry their width only in
 * the tier they're drawn in and 0 in the others, so a dashed line keeps its
 * dashes at the lengths they say: MapLibre measures dashes in widths.
 *
 * What lies under the pointer is found here too, from each project's points
 * in world pixels, in the order the layers draw them.
 */
import type maplibregl from "maplibre-gl";
import {
  dotZoomOf,
  isDistrict,
  isDot,
  lineMidpoint,
  type ListProject,
  type Point,
  type Status,
  statuses,
  transportMode,
} from "../lib/data";
import { isUncertain } from "../lib/time-travel";
import { type Box, distanceToPath, glZoom, innerWidth, insideRing, mapAlive, mapMaxZoom, worldOf, type XY } from "./map-view";
import type { ProjectSink } from "./map-project-layer";

type Expression = maplibregl.ExpressionSpecification;
type Layer = maplibregl.LayerSpecification;

export const shapeSource = "projects";
/** The lowest of the projects' layers, which what's drawn beneath them goes under. */
export const lowestProjectLayer = "p-district-band";
export const dotSource = "project-dots";
/** Whether a project is open: the others step back. Global state, see `setSelecting`. */
export const selectingState = "projectSelecting";

// ---------------------------------------------------------------------------
// The look, in CSS pixels, as the map has always drawn it.

/** An alignment's width; open or hovered, heavier. */
export const lineWeight = (emphasized: boolean) => (emphasized ? 5 : 3.5);
/** Every area's edge, a district's too: a thin line. */
export const areaWeight = (emphasized: boolean) => (emphasized ? 2 : 1.25);
/**
 * Once decided on, a line's shape says its kind and its colour its status.
 * A road is a double line, its status colour either side of a core in the
 * base map's tone; a railway, metro or tramway a band of its colour with
 * short dashes in that tone down its middle, as maps draw railways; anything
 * else a plain line. Each over a soft casing in the map's tone.
 */
export const roadWeight = (emphasized: boolean) => (emphasized ? 9.5 : 8);
export const railWeight = (emphasized: boolean) => (emphasized ? 6.5 : 5);
export const roadCore = (emphasized: boolean) => roadWeight(emphasized) - 4.5;
export const railInlay = (emphasized: boolean) => railWeight(emphasized) - 3;
/** A railway's dashes, a little longer than the band is wide. */
export const railDashes = "6, 5";
/**
 * A proposal's line is dashed in its neutral grey, whatever its kind:
 * plainer and quieter than a line decided on. Square ends, so the dashes
 * are as long as they say.
 */
export const proposedDashes = "7, 5";
/** A proposed area's edge is dotted; round caps add the width to each dot. */
export const areaDots = "3, 9";
/** A dot's radius, its 2px halo straddling the edge; open or its card hovered, larger. */
export const dotRadius = (grown: boolean) => (grown ? 8 : 6);
/** A district's soft band inside its boundary. */
export const districtBand = (emphasized: boolean) => ({
  weight: emphasized ? 20 : 14,
  opacity: emphasized ? 0.3 : 0.2,
});
/** The width of an alignment's band as drawn, by its kind. */
export function bandWeight(project: ListProject, emphasized: boolean) {
  if (isDistrict(project) || project.geometryType !== "line") return areaWeight(emphasized);
  const mode = lineMode(project);
  return mode === "road"
    ? roadWeight(emphasized)
    : mode === "rail"
      ? railWeight(emphasized)
      : lineWeight(emphasized);
}

/** A line's kind, once decided on: a proposal is drawn plain. */
export const lineMode = (project: ListProject) =>
  project.geometryType === "line" && project.status !== "proposed"
    ? transportMode(project.categories)
    : null;

/** A status colour a little more vivid, for an alignment under the pointer; one per status. */
const brightened = new Map<string, string>();
export const brighter = (hex: string) => {
  let bright = brightened.get(hex);
  if (bright === undefined) brightened.set(hex, (bright = brighten(hex)));
  return bright;
};
const brighten = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h =
    d === 0
      ? 0
      : max === r
        ? ((g - b) / d + 6) % 6
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4;
  return `hsl(${Math.round(h * 60)} ${Math.round(Math.min(1, s + 0.25) * 100)}% ${Math.round(Math.min(1, l + 0.04) * 100)}%)`;
};

/** Lower to higher: what's being built lies over what's planned, then built, then proposed. */
export const statusStack: Record<Status, number> = {
  proposed: 0,
  completed: 1,
  planned: 2,
  construction: 3,
};

/**
 * How far a project steps back: proposed ones, shelved ones further, and in
 * Tidsreise one whose status that year can't be told furthest. With a
 * project open, all the others step back alike (`selectingState`).
 */
function fadeOf(project: ListProject) {
  if (isUncertain(project)) return 0.3;
  if (project.status !== "proposed") return 1;
  return project.shelved ? 0.32 : 0.6;
}

// ---------------------------------------------------------------------------
// The data.

type ShapeKind = "line" | "area" | "district";

/** A project as the map knows it: its points in world pixels, for finding and grouping it. */
export type Drawn = {
  project: ListProject;
  /** Its drawn shape, if it has one: a programme's line and a dot on an address have none. */
  kind: ShapeKind | null;
  /** The shape's points, in world pixels at zoom 0. */
  world: XY[];
  /** Their extent. */
  box: Box | null;
  /** Where its dot sits, and where it groups. */
  dot: Point;
  anchor: XY;
  /** The zoom from which its shape shows rather than its dot. */
  dotZoom: number;
  fade: number;
};

export function drawnOf(project: ListProject): Drawn {
  const line = project.geometryType === "line";
  const district = isDistrict(project);
  const enough = line ? project.geometry.length > 1 : project.geometry.length > 2;
  const kind: ShapeKind | null = !enough || isDot(project) ? null : district ? "district" : line ? "line" : "area";
  const world = kind ? project.geometry.map(worldOf) : [];
  let box: Box | null = null;
  for (const point of world) {
    const x = point[0];
    const y = point[1];
    if (!box) box = [x, y, x, y];
    else {
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
  }
  // Zoomed out, areas are a few pixels wide and alignments a scribble.
  const dot = line && project.geometry.length > 1 ? lineMidpoint(project.geometry) : project.center;
  return {
    project,
    kind,
    world,
    box,
    dot,
    anchor: worldOf(dot),
    dotZoom: dotZoomOf(project),
    fade: fadeOf(project),
  };
}

/** GeoJSON's longitude first, latitude second. */
const position = (point: Point): GeoJSON.Position => [point[1], point[0]];
const ring = (points: Point[]): GeoJSON.Position[] => {
  const ring = points.map(position);
  const [first] = ring;
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([...first]);
  return ring;
};

type ShapeProperties = {
  id: string;
  kind: ShapeKind;
  /** A decided line's kind; a proposal's and an area's are plain. */
  mode: "road" | "rail" | "plain";
  proposed: boolean;
  /** Drawing order within its tier: by status. */
  stack: number;
  color: string;
  bright: string;
  fade: number;
  /** MapLibre's zoom from which its shape shows rather than its dot (see `shownFrom`). */
  from: number;
  /** A district's width inside, in world pixels at zoom 0 (see `innerWidth`), which its band keeps within. */
  inner?: number;
};

/**
 * MapLibre's zoom from which a project shows its shape: the layers leave
 * out, tile by tile, what can't show at the tile's zoom, as each layer and
 * tile with anything in it is drawn every frame, at width 0 or not.
 */
const shownFrom = (drawn: Drawn) => Math.min(glZoom(drawn.dotZoom), 99);

/**
 * Districts' widths inside, by their outlines: finding one takes a few
 * hundred tests of the outline, and the projects' data is made again each
 * time the list changes (a filter, say), its unchanged projects as drawn.
 */
const innerWidths = new WeakMap<XY[], number>();
export function innerWidthOf(ring: XY[]) {
  let width = innerWidths.get(ring);
  if (width === undefined) innerWidths.set(ring, (width = innerWidth(ring)));
  return width;
}

export function shapeFeature(drawn: Drawn): GeoJSON.Feature<GeoJSON.Geometry, ShapeProperties> | null {
  const { project, kind } = drawn;
  if (!kind) return null;
  const color = statuses[project.status].color;
  const geometry: GeoJSON.Geometry =
    kind === "line"
      ? { type: "LineString", coordinates: project.geometry.map(position) }
      : { type: "Polygon", coordinates: [ring(project.geometry)] };
  return {
    type: "Feature",
    geometry,
    properties: {
      id: project.id,
      kind,
      mode: lineMode(project) ?? "plain",
      proposed: project.status === "proposed",
      stack: statusStack[project.status],
      color,
      bright: brighter(color),
      fade: drawn.fade,
      from: shownFrom(drawn),
      ...(kind === "district" && { inner: innerWidthOf(drawn.world) }),
    },
  };
}

type DotProperties = {
  id: string;
  stack: number;
  color: string;
  bright: string;
  fade: number;
  from: number;
};

export function dotFeature(drawn: Drawn): GeoJSON.Feature<GeoJSON.Point, DotProperties> {
  const { project } = drawn;
  const color = statuses[project.status].color;
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [drawn.dot[1], drawn.dot[0]] },
    properties: {
      id: project.id,
      stack: statusStack[project.status],
      color,
      bright: brighter(color),
      fade: drawn.fade,
      from: shownFrom(drawn),
    },
  };
}

export const emptyCollection = (): GeoJSON.FeatureCollection => ({
  type: "FeatureCollection",
  features: [],
});

// ---------------------------------------------------------------------------
// The state each feature is drawn in.

/** Where a shape is drawn: hidden, in its tier, just over its tier (a proposal hovered), or over all. */
export const Tier = { Hidden: 0, Base: 1, Raised: 2, Top: 3 } as const;
export type Tier = (typeof Tier)[keyof typeof Tier];

export type ShapeState = {
  tier: Tier;
  /** Open, or drawn with the open one. */
  selected: boolean;
  /** Hovered or its card hovered, not open: a brighter colour. */
  lit: boolean;
  /** Open or hovered: a district's band deepens and its edge firms up. */
  emphasized: boolean;
  /** Under the pointer on the map. */
  hovered: boolean;
  /** Focused from the keyboard. */
  focused: boolean;
};

export type DotState = {
  tier: typeof Tier.Hidden | typeof Tier.Base | typeof Tier.Top;
  selected: boolean;
  lit: boolean;
  /** Open, or its card hovered: larger. */
  grown: boolean;
  focused: boolean;
};

const stateKeys = {
  tier: "t",
  selected: "s",
  lit: "l",
  emphasized: "e",
  hovered: "h",
  focused: "f",
  grown: "g",
} as const;
/** A dot fading in as it appears, from 0 to 1 (see `appearState`). */
const appearKey = "a";
export const appearState = (progress: number) => ({ [appearKey]: progress });

/** The feature state a shape or dot is drawn with, as MapLibre stores it. */
export function featureState(
  state: Partial<Omit<ShapeState, "tier"> & Omit<DotState, "tier">> & { tier?: Tier },
) {
  const out: Record<string, number | boolean> = {};
  for (const [key, value] of Object.entries(state))
    out[stateKeys[key as keyof typeof stateKeys]] = value as number | boolean;
  return out;
}

const tierIs = (tier: Tier): Expression => ["==", ["number", ["feature-state", stateKeys.tier], 0], tier];
const flag = (key: keyof typeof stateKeys): Expression => [
  "boolean",
  ["feature-state", stateKeys[key]],
  false,
];
/** Open, every layer at full strength; else stepped back for another open one, or by its own. */
const fade: Expression = [
  "case",
  flag("selected"),
  1,
  ["boolean", ["global-state", selectingState], false],
  0.4,
  ["get", "fade"],
];
const faded = (opacity: number | Expression): Expression => ["*", opacity, fade];
/** A width only in the tier the layer draws. */
const widthIn = (tier: Tier, width: number | Expression): Expression => ["case", tierIs(tier), width, 0];
const byMode = (road: number, rail: number, plain: number): Expression => [
  "match",
  ["get", "mode"],
  "road",
  road,
  "rail",
  rail,
  plain,
];
const dashesOf = (pattern: string, width: number) =>
  pattern.split(",").map((length) => Number(length) / width);

/** The base map's tone, which halos, casings and inlays are drawn in. */
type MapInk = { halo: string; accent: string };

/**
 * Every layer of the projects, lowest first. `halo` is the base map's tone,
 * for casings and inlays; `accent` is the keyboard's focus ring.
 */
export function projectLayers({ halo, accent }: MapInk): Layer[] {
  const isKind = (kind: ShapeKind): maplibregl.FilterSpecification => ["==", ["get", "kind"], kind];
  const proposed = (on: boolean): maplibregl.FilterSpecification => ["==", ["get", "proposed"], on];
  const all = (...filters: maplibregl.FilterSpecification[]): maplibregl.FilterSpecification => [
    "all",
    ...filters,
  ] as maplibregl.FilterSpecification;
  const round = { "line-cap": "round", "line-join": "round" } as const;
  const sorted = { "line-sort-key": ["get", "stack"] } as const;
  const color = (lit: boolean | Expression): Expression =>
    lit === true
      ? ["get", "bright"]
      : lit === false
        ? ["get", "color"]
        : ["case", lit, ["get", "bright"], ["get", "color"]];
  const fillOpacity = (tier: Tier, emphasized: boolean): Expression => [
    "case",
    ["!", tierIs(tier)],
    0,
    flag("focused"),
    0.4,
    flag("hovered"),
    faded(0.3),
    faded(emphasized ? 0.34 : 0.2),
  ];

  const layers: Layer[] = [];
  // A tile at zoom z is drawn from z up to z + 1: it holds the shapes that
  // show anywhere in that range, the dots that show anywhere in it.
  const shapeCanShow: maplibregl.FilterSpecification = ["<", ["-", ["get", "from"], 1], ["zoom"]];
  const dotCanShow: maplibregl.FilterSpecification = [">", ["get", "from"], ["zoom"]];
  const line = (
    id: string,
    filter: maplibregl.FilterSpecification,
    layout: Record<string, unknown>,
    paint: Record<string, unknown>,
  ) =>
    layers.push({ id, type: "line", source: shapeSource, filter: all(shapeCanShow, filter), layout, paint } as Layer);
  const fill = (id: string, filter: maplibregl.FilterSpecification, paint: Record<string, unknown>) =>
    layers.push({ id, type: "fill", source: shapeSource, filter: all(shapeCanShow, filter), paint } as Layer);

  const notDistrict: maplibregl.FilterSpecification = ["!=", ["get", "kind"], "district"];
  const shown: Expression = ["!", tierIs(Tier.Hidden)];
  // A layer's lines have no width but in the tier it draws, so whatever has
  // a width is shown: focus alone says whether it's ringed. (The fewer the
  // expressions, the sooner the map is made.)
  const focused = flag("focused");
  /** The keyboard's ring: what has focus draws its own line in the accent, 5px wide. */
  const ringed = (width: number | Expression): Expression => ["case", focused, 5, width];
  const inkOf = (ink: Expression): Expression => ["case", focused, accent, ink];
  // Districts, under every other project, in whatever tier they're drawn:
  // a thin edge and a soft band inside it, never a fill or dashes. Hovered
  // or open, both firm up. MapLibre's tiler turns every outer ring the same
  // way (clockwise on screen), so the inside is always to the right, where
  // a positive offset puts the band. Mitred, with no limit, the band's
  // corners meet the edge's exactly instead of overlapping themselves.
  // The band reaches at most halfway across the district, so a district
  // drawn small is tinted all over rather than spilt out of: its width is
  // read at each zoom step, doubling from one to the next (`inner` is in
  // world pixels at our zoom 0, MapLibre's zoom z ours less one).
  const emphasizedDistrict: Expression = ["any", flag("emphasized"), flag("hovered")];
  const band = (emphasized: boolean) => districtBand(emphasized).weight / 2;
  // A stop at each of MapLibre's whole zooms up to where the map stops, no
  // further (each a little of the layer's making): beyond it the last holds.
  const zooms = Array.from({ length: Math.ceil(glZoom(mapMaxZoom)) + 1 }, (_, z) => z);
  // Its widest (`cap`) and whether it shows (`on`) are worked out once, not
  // at every stop, and its share of the band (the offset's half) is in the
  // figures, halving exactly.
  const bandAt = (share: 1 | 0.5, hideable: boolean): Expression => [
    "let",
    "cap",
    ["case", flag("emphasized"), band(true) * share, band(false) * share],
    ...(hideable ? ["on", shown] : []),
    [
      "interpolate",
      ["exponential", 2],
      ["zoom"],
      ...zooms.flatMap((z) => {
        const width: Expression = ["min", ["var", "cap"], ["*", ["get", "inner"], (2 ** (z + 1) / 2) * share]];
        return [z, hideable ? ["case", ["var", "on"], width, 0] : width];
      }),
    ],
  ] as Expression;
  line(lowestProjectLayer, isKind("district"), { "line-join": "miter", "line-miter-limit": 100 }, {
    "line-color": color(false),
    "line-width": bandAt(1, true),
    "line-offset": bandAt(0.5, false),
    "line-opacity": faded(["case", emphasizedDistrict, 0.3, 0.2]),
  });
  line("p-district-edge", isKind("district"), round, {
    "line-color": inkOf(color(false)),
    "line-width": ["case", shown, ringed(["case", flag("emphasized"), areaWeight(true), areaWeight(false)]), 0],
    "line-opacity": fade,
  });

  // A tier of projects: areas, then alignments over a casing in the map's
  // tone, roads' cores and railways' dashes over them. A tier of proposals
  // or of decided projects leaves out the layers that could draw nothing:
  // a proposal is dashed and plain, a decided project solid. Each layer is
  // a little of every frame's work, drawn or not.
  const tier = (
    prefix: string,
    tierOf: Tier,
    holds: "proposed" | "decided" | "both",
    emphasized: boolean,
    lit: boolean | Expression,
  ) => {
    const filter: maplibregl.FilterSpecification =
      holds === "both" ? notDistrict : all(notDistrict, proposed(holds === "proposed"));
    const where = (...more: maplibregl.FilterSpecification[]) => all(filter, ...more);
    const has = (proposal: boolean) => holds === "both" || (holds === "proposed") === proposal;
    fill(`${prefix}-fill`, where(isKind("area")), {
      "fill-color": color(false),
      "fill-opacity": fillOpacity(tierOf, emphasized),
    });
    const edge = areaWeight(emphasized);
    // A proposed area's edge is dotted; planned or later, solid.
    for (const dotted of [false, true].filter(has))
      line(`${prefix}-edge${dotted ? "-dotted" : ""}`, where(isKind("area"), proposed(dotted)), round, {
        "line-color": inkOf(color(false)),
        "line-width": widthIn(tierOf, ringed(edge)),
        "line-opacity": fade,
        ...(dotted && { "line-dasharray": dashesOf(areaDots, edge) }),
      });
    line(`${prefix}-casing`, where(isKind("line")), { ...round, ...sorted }, {
      "line-color": halo,
      "line-width": widthIn(
        tierOf,
        byMode(roadWeight(emphasized) + 4, railWeight(emphasized) + 4, lineWeight(emphasized) + 4),
      ),
      "line-opacity": faded(0.95),
    });
    const width = lineWeight(emphasized);
    // Square ends, so a proposal's dashes are as long as they say.
    if (has(true))
      line(`${prefix}-line-dashed`, where(isKind("line"), proposed(true)), { "line-cap": "butt", "line-join": "round", ...sorted }, {
      "line-color": inkOf(color(lit)),
      "line-width": widthIn(tierOf, ringed(width)),
      "line-opacity": fade,
      "line-dasharray": dashesOf(proposedDashes, width),
    });
    if (!has(false)) return;
    line(`${prefix}-line`, where(isKind("line"), proposed(false)), { ...round, ...sorted }, {
      "line-color": inkOf(color(lit)),
      "line-width": widthIn(tierOf, ringed(byMode(roadWeight(emphasized), railWeight(emphasized), width))),
      "line-opacity": fade,
    });
    line(`${prefix}-road`, where(["==", ["get", "mode"], "road"]), { "line-cap": "butt", "line-join": "round", ...sorted }, {
      "line-color": halo,
      "line-width": widthIn(tierOf, roadCore(emphasized)),
      "line-opacity": fade,
    });
    const inlay = railInlay(emphasized);
    line(`${prefix}-rail`, where(["==", ["get", "mode"], "rail"]), { "line-cap": "butt", "line-join": "round", ...sorted }, {
      "line-color": halo,
      "line-width": widthIn(tierOf, inlay),
      "line-opacity": fade,
      "line-dasharray": dashesOf(railDashes, inlay),
    });
  };
  // Proposals beneath everything decided on, a hovered one just over them.
  tier("p-proposed", Tier.Base, "proposed", false, false);
  tier("p-proposed-up", Tier.Raised, "proposed", true, true);
  tier("p-decided", Tier.Base, "decided", false, false);
  // Open or hovered, over all the rest; hovered, an alignment brightens.
  tier("p-up", Tier.Top, "both", true, flag("lit"));

  // Dots over every shape, by status, the open and hovered ones on top;
  // each fades in as it appears.
  const appearing: Expression = ["number", ["feature-state", appearKey], 1];
  const dot = (id: string, tierOf: Tier) =>
    layers.push({
      id,
      type: "circle",
      source: dotSource,
      filter: dotCanShow,
      layout: { "circle-sort-key": ["get", "stack"] },
      paint: {
        "circle-color": color(flag("lit")),
        // The 2px halo straddles the edge, as an outline does; focused,
        // 5px in the accent.
        "circle-radius": [
          "case",
          ["!", tierIs(tierOf)],
          0,
          flag("focused"),
          ["case", flag("grown"), dotRadius(true) - 2.5, dotRadius(false) - 2.5],
          ["case", flag("grown"), dotRadius(true) - 1, dotRadius(false) - 1],
        ],
        "circle-stroke-width": ["case", ["!", tierIs(tierOf)], 0, flag("focused"), 5, 2],
        "circle-stroke-color": ["case", flag("focused"), accent, halo],
        "circle-opacity": ["*", ["case", flag("focused"), 0.4, fade], appearing],
        "circle-stroke-opacity": ["*", fade, appearing],
      },
    } as Layer);
  dot("p-dot", Tier.Base);
  dot("p-dot-up", Tier.Top);
  return layers;
}

/** The sources the layers draw, with the data given. */
export function projectSources(shapes: GeoJSON.FeatureCollection, dots: GeoJSON.FeatureCollection) {
  return {
    [shapeSource]: {
      type: "geojson",
      data: shapes,
      promoteId: "id",
      // Few, large features: kept whole as far as they reach, and simplified
      // no more than a pixel.
      buffer: 128,
      tolerance: 0.25,
    },
    [dotSource]: { type: "geojson", data: dots, promoteId: "id", buffer: 16 },
  } satisfies Record<string, maplibregl.GeoJSONSourceSpecification>;
}

/** The sources' data for the projects as drawn. */
export type ProjectData = { shapes: GeoJSON.FeatureCollection; dots: GeoJSON.FeatureCollection };
export const emptyProjectData = (): ProjectData => ({ shapes: emptyCollection(), dots: emptyCollection() });

/**
 * The projects as MapLibre draws them: their data in the two sources, each
 * one's state as its features' state; with the data as last given, for a
 * style set afresh to carry.
 */
export function maplibreProjectSink(map: maplibregl.Map): ProjectSink & { readonly data: ProjectData } {
  let data = emptyProjectData();
  return {
    setDrawn(list) {
      data = {
        shapes: { type: "FeatureCollection", features: list.flatMap((entry) => shapeFeature(entry) ?? []) },
        dots: { type: "FeatureCollection", features: list.map(dotFeature) },
      };
      map.getSource<maplibregl.GeoJSONSource>(shapeSource)?.setData(data.shapes);
      map.getSource<maplibregl.GeoJSONSource>(dotSource)?.setData(data.dots);
    },
    shape: (id, state) => map.setFeatureState({ source: shapeSource, id }, featureState(state)),
    dot: (id, state) => map.setFeatureState({ source: dotSource, id }, featureState(state)),
    appear: (id, progress) => map.setFeatureState({ source: dotSource, id }, appearState(progress)),
    forget(id) {
      map.removeFeatureState({ source: shapeSource, id });
      map.removeFeatureState({ source: dotSource, id });
    },
    alive: () => mapAlive(map),
    get data() {
      return data;
    },
  };
}

// ---------------------------------------------------------------------------
// What's under the pointer.

/** A press or hover on a project: its dot, its shape, or a district's inside. */
export type Hit = { drawn: Drawn; part: "dot" | "shape" | "inside" };

/**
 * How high a hit lies, as the layers draw: dots over shapes, the open and
 * hovered over the rest, alignments over areas, decided over proposed,
 * districts under all, their insides lowest.
 */
function rank(drawn: Drawn, part: Hit["part"], tier: Tier, order: number) {
  const status = statusStack[drawn.project.status];
  if (part === "dot") return [3, tier === Tier.Top ? 1 : 0, status, order];
  if (part === "inside") return [0, 0, 0, order];
  if (drawn.kind === "district") return [1, 0, 0, order];
  const tierRank = tier === Tier.Top ? 4 : tier === Tier.Raised ? 2 : drawn.project.status === "proposed" ? 1 : 3;
  return [2, tierRank * 2 + (drawn.kind === "line" ? 1 : 0), status, order];
}
const above = (a: number[], b: number[]) => {
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return false;
};

/**
 * The project at a world point, at a zoom: of those the pointer is on (a
 * dot, a line, inside an area; give or take a third of its `reach` in CSS
 * pixels), the topmost; else the nearest within its reach of a line or of a
 * dot's middle; else the district it's inside. A finger reaches 24 pixels,
 * and the nearest line is the one it meant, however the others stack.
 */
export function hitAt(
  at: XY,
  zoom: number,
  candidates: Iterable<{ drawn: Drawn; shape: Tier; dot: Tier; grown: boolean; order: number }>,
  reach: number,
): Hit | null {
  const scale = 2 ** zoom;
  const on = reach / 3;
  let best: { hit: Hit; rank: number[] } | null = null;
  /** `away`: how far outside what's drawn the point is, in CSS pixels. */
  const offer = (hit: Hit, tier: Tier, order: number, away: number) => {
    const own = rank(hit.drawn, hit.part, tier, order);
    const next = hit.part === "inside" ? [0, 0, ...own] : away <= on ? [2, 0, ...own] : [1, -away, ...own];
    if (!best || above(next, best.rank)) best = { hit, rank: next };
  };
  for (const { drawn, shape, dot, grown, order } of candidates) {
    if (dot !== Tier.Hidden) {
      // The circle and its halo.
      const r = dotRadius(grown) + 1;
      const middle = Math.hypot(at[0] - drawn.anchor[0], at[1] - drawn.anchor[1]) * scale;
      if (middle <= Math.max(r, reach)) offer({ drawn, part: "dot" }, dot, order, middle - r);
    }
    if (shape === Tier.Hidden || !drawn.box) continue;
    const near = (drawn.kind === "area" ? on : reach) / scale;
    const box = drawn.box;
    if (at[0] < box[0] - near || at[0] > box[2] + near || at[1] < box[1] - near || at[1] > box[3] + near) continue;
    const inside = drawn.kind !== "line" && insideRing(at, drawn.world);
    const edge = drawn.kind === "area" && inside ? 0 : distanceToPath(at, drawn.world, drawn.kind !== "line");
    if (edge <= near) offer({ drawn, part: "shape" }, shape, order, edge * scale - bandWeight(drawn.project, false) / 2);
    else if (inside) offer({ drawn, part: "inside" }, shape, order, 0);
  }
  return (best as { hit: Hit } | null)?.hit ?? null;
}
