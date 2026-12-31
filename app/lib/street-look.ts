/**
 * How streets look on the map: what their meshes are painted as
 * (street-geometry.ts), in what order and from which zoom, and the colours
 * in both tones, which the painter draws them with (gl-map/streets.ts). Kept
 * apart from the geometry, which only loads with the streets.
 *
 * The colours are the ground's, in both tones: what it's made
 * of rather than what a status says (asphalt, Oslo's red cycle lanes,
 * paving stones, grass), so Gatebilde reads as streets, not as projects.
 * The cross-section drawing takes the same from CSS (`--color-street-*` in
 * globals.css); change both together, as tests/logic/streets.test.ts checks.
 */
export type StreetTone = "light" | "dark";

/** What a triangle is painted as: its colour in each tone (`streetPalette`). */
export const streetPaints = [
  "walk",
  "plaza",
  "path",
  "edge",
  "green",
  "median",
  "track",
  "cycleway",
  "shared",
  "unknown",
  "verge",
  "asphalt",
  "shoulder",
  "raised",
  "drive",
  "driveover",
  "parking",
  "cycle",
  "bus",
  "kerb",
  "step",
  "line",
  "centre",
  "rail",
  "zebra",
  "tree",
  "cast",
  "wall",
  "guard",
  "tunnel",
  "mouth",
  "portal",
  // What's drawn in projects' map drawings besides (map-drawing/shapes.ts).
  "water",
  "shore",
  "building",
  "building-edge",
  "gravel",
  "sand",
  "planting",
  "hedge",
  "wood",
  "metal",
  "glass",
  "vehicle",
  "window",
  "stop-light",
  "go-light",
  "outline",
  "plan-proposed",
  "plan-planned",
  "plan-construction",
  "plan-completed",
] as const;
export type StreetPaint = (typeof streetPaints)[number];

/** The outlines, drawn as broad on screen at every zoom: of what's picked or edited, and round the roads projects plan, in each status's colour (`statuses` in data.ts). */
export const edgePaints: ReadonlySet<StreetPaint> = new Set(["outline", "plan-proposed", "plan-planned", "plan-construction", "plan-completed"]);

/**
 * The order things are drawn in, within a layer (a bridge's over the
 * street under it): raised strips, kerbs a little broader than the
 * carriageway, its asphalt over them, so they show along its edges alone,
 * its coloured lanes, lines, the small things, what's written in the lanes,
 * trees, and over all a plan's outline.
 */
export const streetPhases = ["ground", "kerb", "asphalt", "paint", "lines", "detail", "marks", "trees", "outline"] as const;
export type StreetPhase = (typeof streetPhases)[number];
/** The zoom (the app's) a phase is drawn from: finer marks only close in. */
export const phaseMinZoom: Record<StreetPhase, number> = {
  ground: 0,
  kerb: 16.5,
  asphalt: 0,
  paint: 0,
  lines: 16.5,
  detail: 17,
  marks: 18.25,
  trees: 16.25,
  outline: 0,
};
const phaseCount = streetPhases.length;
/** The lowest layer a street is drawn in, under all others. */
export const layerFloor = -2;
/** A plan's layer: over every bridge today's streets have. */
export const planLayer = 4;
/** The draw order a layer and phase take, lowest first. */
export const orderOf = (layer: number, phase: StreetPhase) => (layer - layerFloor) * phaseCount + streetPhases.indexOf(phase);
/** Steps' treads: as fine as a detail, but on their own strip, so a house over them covers both. */
export const treadsOrder = (layer: number) => orderOf(layer, "ground") + 0.125;
/** The grass along a fast road: on the ground, under the base map's water and rails, as its lawns are. */
export const vergeOrder = -0.5;
/** The shadow a bridge casts: over all that's under it. */
export const castOrder = (layer: number) => orderOf(layer, "ground") - 0.125;
/** What fills the ground between the streets: under all that's laid on it, a neighbouring tile's too, which it reaches a little in over. */
export const fillOrder = orderOf(0, "ground") - 0.0625;
/** Round the roads a project plans, among today's streets: their outline, the edges of its tunnels, then the grass along its roads, which both show only outside of; on all the ground there but under every street's own. */
export const [plannedEdge, tunnelledEdge, plannedGround] = [orderOf(0, "ground") - 0.18, orderOf(0, "ground") - 0.17, orderOf(0, "ground") - 0.16];
/** The same outline once more over the base map's houses, which a street in town runs up to; under the asphalt of what comes in on it. */
export const outlineOver = orderOf(0, "kerb") + 0.859375;
export function phaseOfOrder(order: number): StreetPhase {
  const past = order % 1;
  if (order < 0 || past > 0.8) return "ground";
  if (past === 0.125) return "detail";
  return (past >= 0.25 && elementPhases.find(([from]) => past >= from)?.[1]) || streetPhases[Math.floor(order) % phaseCount];
}

/** OpenStreetMap's squares: over what fills the ground between the streets, under what a project draws there. */
export const squareOrder = orderOf(0, "ground") - 0.046875;
/** What a project's map drawing has in a layer (map-drawing/shapes.ts), the lowest first. */
export type ElementTier = "under" | "building" | "cleared" | "over" | "rim" | "lines" | "standing" | "marks" | "trees";
/** Where in a layer each lies: a square under the streets' own strips, a building over the base map's houses and under the asphalt, and all the rest over what's painted in the lanes. In whole parts of a power of two, so an order says which phase it shows with. */
const elementTiers: Record<ElementTier, readonly [over: StreetPhase, past: number]> = {
  under: ["ground", -0.03125],
  building: ["kerb", 0.875],
  // The asphalt under a crossing: over the lanes' own lines, under a tram's rails.
  cleared: ["lines", 0.375],
  over: ["marks", 0.25],
  rim: ["marks", 0.3125],
  lines: ["marks", 0.375],
  standing: ["marks", 0.5],
  marks: ["marks", 0.625],
  trees: ["trees", 0],
};
const elementPhases = [[0.75, "trees"], [0.625, "marks"], [0.5, "detail"], [0.375, "lines"], [0.3125, "kerb"], [0.25, "ground"]] as const;
export const elementOrder = (layer: number, tier: ElementTier) => orderOf(layer, elementTiers[tier][0]) + elementTiers[tier][1];
/** The same on a street that's laid out over all others: what stands there is over the street's own outline too. */
export const elementOrderOnPlan = (level: number, tier: ElementTier) =>
  tier === "standing" || tier === "trees" ? orderOf(planLayer + level, "outline") + (tier === "trees" ? 0.75 : 0.5) : elementOrder(planLayer + level, tier);

/** The zooms (the app's) streets show from, fading in, and where they cover the base map's roads whole. */
export const streetZoom = { from: 15.5, whole: 16 };
/** How strongly they show at a zoom. */
export const streetStrength = (zoom: number) => Math.max(0, Math.min(1, (zoom - streetZoom.from) / (streetZoom.whole - streetZoom.from)));

export const streetPalette: Record<StreetTone, Record<StreetPaint, string>> = {
  light: {
    walk: "#e0dacd",
    plaza: "#e8e1d2",
    path: "#ece5d5",
    edge: "#d3cec4",
    green: "#bdd3a8",
    median: "#d2ccbf",
    track: "#c0b9a9",
    cycleway: "#d08372",
    shared: "#dfc8b8",
    unknown: "#dcdedb",
    verge: "#cfdfbf",
    asphalt: "#979d9a",
    shoulder: "#a2a8a4",
    raised: "#b3b7b2",
    drive: "#b9bcb6",
    driveover: "#b9bcb6",
    parking: "#adb2ae",
    cycle: "#c4624f",
    bus: "#5d7894",
    kerb: "#b9b2a3",
    step: "#bdb6a6",
    line: "#ffffff",
    centre: "#f6c62f",
    rail: "#4c514e",
    zebra: "#ffffff",
    tree: "#7fa469",
    cast: "#1f2a24",
    wall: "#8f8a7e",
    guard: "#6d7571",
    tunnel: "#6f7874",
    mouth: "#2a2f2d",
    portal: "#5c6561",
    water: "#a9cbd8",
    shore: "#86b0c0",
    building: "#d8d2c6",
    "building-edge": "#b9b2a3",
    gravel: "#dcd3c0",
    sand: "#ecdcb4",
    planting: "#a8c48f",
    hedge: "#6f9459",
    wood: "#a98a63",
    metal: "#7b827e",
    glass: "#dfe5e2",
    vehicle: "#eef0ee",
    window: "#7d8a90",
    "stop-light": "#c9564a",
    "go-light": "#5fa06f",
    outline: "#1f5a43",
    "plan-proposed": "#9ca39f",
    "plan-planned": "#7383ba",
    "plan-construction": "#d59a42",
    "plan-completed": "#4f9279",
  },
  dark: {
    walk: "#3d403c",
    plaza: "#474640",
    path: "#37372e",
    edge: "#383a36",
    green: "#2d4526",
    median: "#42443d",
    track: "#35362f",
    cycleway: "#9a4a3a",
    shared: "#55443b",
    unknown: "#2a2e2c",
    verge: "#1f2d1b",
    asphalt: "#2a2e2d",
    shoulder: "#323735",
    raised: "#444a47",
    drive: "#2b2f2d",
    driveover: "#2b2f2d",
    parking: "#363b39",
    cycle: "#8f3f32",
    bus: "#3f5b78",
    kerb: "#5d605a",
    step: "#53554f",
    line: "#dfe4e1",
    centre: "#d4a92a",
    rail: "#8f9692",
    zebra: "#dfe4e1",
    tree: "#3b6131",
    cast: "#000000",
    wall: "#7d7c72",
    guard: "#8a928e",
    tunnel: "#8b9490",
    mouth: "#000000",
    portal: "#a3aca7",
    water: "#1d3a47",
    shore: "#3b6070",
    building: "#3a3f3c",
    "building-edge": "#5d605a",
    gravel: "#45423a",
    sand: "#4d462f",
    planting: "#29452a",
    hedge: "#467038",
    wood: "#8a7050",
    metal: "#7f8783",
    glass: "#262c29",
    vehicle: "#6c736f",
    window: "#23292b",
    "stop-light": "#a8483f",
    "go-light": "#4c8059",
    outline: "#5fb38c",
    "plan-proposed": "#9ca39f",
    "plan-planned": "#7383ba",
    "plan-construction": "#d59a42",
    "plan-completed": "#4f9279",
  },
};

/** What a section's drawing has besides, in light: its figures, levels and lights, for a picture drawn without CSS (server/share-street.tsx). */
export const sectionPalette = {
  earth: "#ebe5d8",
  tube: "#f8f8f5",
  trunk: "#5f7d4c",
  figure: "#8d9590",
  "figure-soft": "#b7bdb9",
  glass: "#dfe5e2",
  tail: "#c0473a",
  head: "#f7f3dc",
};

/** What the ground shows through: a tree's crown, a road in a tunnel under it, a driveway where it crosses a sidewalk, and each of the few layers a bridge's shadow and the dark in a tunnel's mouth are made of. */
export const strength: Partial<Record<StreetPaint, number>> = { tree: 0.9, tunnel: 0.16, driveover: 0.45, cast: 0.085, mouth: 0.044 };


/** Any tunnel's name, or a lid's, where one is gone; and whether a name is one. */
export const tunnels = "*tunnel";
export const isTunnelName = (name: string) => /(tunnel(en)?|lokket?)$/i.test(name.trim());
