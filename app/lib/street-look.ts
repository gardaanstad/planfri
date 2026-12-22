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
  "asphalt",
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
  "leaf",
  "shade",
  "wall",
  "tunnel",
  "portal",
  "outline",
] as const;
export type StreetPaint = (typeof streetPaints)[number];

/**
 * The order things are drawn in, within a layer (a bridge's over the
 * street under it): raised strips, kerbs a little broader than the
 * carriageway, its asphalt over them, so they show along its edges alone,
 * its coloured lanes, lines, the small things, what's written in the lanes,
 * and trees over all, their shadows under every crown.
 */
export const streetPhases = ["ground", "kerb", "asphalt", "paint", "lines", "detail", "marks", "shade", "trees", "leaves"] as const;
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
  shade: 16.75,
  trees: 16.25,
  leaves: 17.25,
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
export const phaseOfOrder = (order: number): StreetPhase => (order % 1 === 0.125 ? "detail" : streetPhases[Math.floor(order) % phaseCount]);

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
    asphalt: "#979d9a",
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
    leaf: "#98ba82",
    shade: "#2c332c",
    wall: "#8f8a7e",
    tunnel: "#6f7874",
    portal: "#5c6561",
    outline: "#1f5a43",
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
    asphalt: "#2a2e2d",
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
    leaf: "#4d7a40",
    shade: "#000000",
    wall: "#7d7c72",
    tunnel: "#8b9490",
    portal: "#a3aca7",
    outline: "#5fb38c",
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

/** A street's name over its lanes, in ink on a firm halo where the base map's is quiet on its pale roads: 0–1 RGBA. */
export const streetNames: Record<StreetTone, { ink: Rgba; halo: Rgba }> = {
  light: { ink: [0.13, 0.16, 0.15, 1], halo: [1, 1, 1, 0.92] },
  dark: { ink: [0.93, 0.95, 0.94, 1], halo: [0.04, 0.05, 0.05, 0.92] },
};
type Rgba = [number, number, number, number];

/** What the ground shows through: a tree's crown, a road in a tunnel under it, and a driveway where it crosses a sidewalk. */
export const strength: Partial<Record<StreetPaint, number>> = { tree: 0.9, shade: 0.18, tunnel: 0.16, driveover: 0.45 };

/** Each paint's colour as 0–1 RGBA, premultiplied, in `streetPaints` order. */
export function paletteRgba(tone: StreetTone, order: readonly StreetPaint[]) {
  return order.map((paint) => {
    const hex = streetPalette[tone][paint];
    const alpha = strength[paint] ?? 1;
    return [...[1, 3, 5].map((i) => (Number.parseInt(hex.slice(i, i + 2), 16) / 255) * alpha), alpha];
  });
}
