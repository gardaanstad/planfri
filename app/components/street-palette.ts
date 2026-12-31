/**
 * Today's streets as part of the base map: what a street's strips are
 * painted with close in (lib/street-look.ts's `StreetPaint`), in the base
 * map's own colours (map-palette.ts). A carriageway starts as the base map
 * draws a road where streets come in and deepens to a pale asphalt as the
 * map nears it, for its lines to be seen on; sidewalks are the base map's
 * paving, what grows its parks. Cycle and bus lanes keep their hue, but so
 * little of it that a project's colour is the only strong one in sight, but
 * for the thin yellow lines between a road's two ways, which a paler yellow
 * lost in the grey.
 *
 * A planned layout is painted alike, its project's outline telling it from
 * what's there today; a cross-section keeps the streets' full colours
 * (`streetPalette`).
 */
import { type StreetPaint, type StreetTone, streetPaints, streetPalette, streetZoom, strength } from "../lib/street-look";
import { palettes } from "./map-palette";

/** The zooms (the app's) a carriageway deepens between: from the base map's road to asphalt. The base map's own roads do too, where there are no streets to draw. */
export const deepens = { from: streetZoom.from, to: 17 };

type Paints = Record<StreetPaint, string>;
const { light, dark } = palettes;
/** The statuses' own colours, in both tones. */
const plans = Object.fromEntries((["proposed", "planned", "construction", "completed"] as const).map((status) => [`plan-${status}`, streetPalette.light[`plan-${status}`]])) as Pick<Paints, "plan-proposed" | "plan-planned" | "plan-construction" | "plan-completed">;
/** Close in, from `deepens.to`. */
const near: Record<StreetTone, Paints> = {
  light: {
    walk: "#fefdfb",
    plaza: "#f1e9d9",
    path: "#f3eee2",
    edge: "#e2dfd6",
    green: light.park,
    median: "#e6e3da",
    track: "#e0ddd3",
    cycleway: "#ecd3c9",
    shared: "#f3e5db",
    unknown: "#e6e5e0",
    verge: "#dbe6d0",
    asphalt: light.asphalt,
    shoulder: "#d9dbd7",
    raised: "#dcddd9",
    drive: "#e2e2dd",
    driveover: "#e2e2dd",
    parking: "#dadbd7",
    cycle: "#dfb3a5",
    bus: "#b3c1cd",
    kerb: "#bbb8ae",
    step: "#d9d5ca",
    line: "#ffffff",
    centre: "#f4ba00",
    rail: "#9ea29f",
    zebra: "#ffffff",
    tree: "#b4cba0",
    cast: streetPalette.light.cast,
    wall: "#aca89d",
    guard: "#a4a9a5",
    tunnel: "#8d928e",
    mouth: streetPalette.light.mouth,
    portal: "#a5a8a2",
    water: light.water,
    shore: light.shore,
    building: light.building[0],
    "building-edge": light.buildingEdge,
    gravel: "#ece6d9",
    sand: light.sand,
    planting: "#c9dbb9",
    hedge: "#a3bf8d",
    wood: "#c9b698",
    metal: "#989e9a",
    glass: "#d6e2e4",
    vehicle: "#fbfbfa",
    window: "#a9b3b5",
    "stop-light": "#d88d80",
    "go-light": "#8fbb97",
    outline: "#1f5a43",
    ...plans,
  },
  dark: {
    walk: "#2a2f2c",
    plaza: "#33332c",
    path: "#24291f",
    edge: "#2b2f2c",
    green: dark.park,
    median: "#2a2d29",
    track: "#292c28",
    cycleway: "#40302a",
    shared: "#322c28",
    unknown: "#292d2a",
    verge: "#1a271f",
    asphalt: dark.asphalt,
    shoulder: "#424844",
    raised: "#3f4440",
    drive: "#2a2e2b",
    driveover: "#2a2e2b",
    parking: "#3b403c",
    cycle: "#61392f",
    bus: "#364855",
    kerb: "#535954",
    step: "#3a3e3a",
    line: "#7d837e",
    centre: "#d9ae1e",
    rail: "#5f6561",
    zebra: "#7d837e",
    tree: "#263a2a",
    cast: streetPalette.dark.cast,
    wall: "#555a55",
    guard: "#6a706b",
    tunnel: "#565c58",
    mouth: streetPalette.dark.mouth,
    portal: "#565c58",
    water: dark.water,
    shore: dark.shore,
    building: dark.building[0],
    "building-edge": dark.buildingEdge,
    gravel: "#2e2f29",
    sand: "#2f2b1f",
    planting: "#1e3023",
    hedge: "#2b4430",
    wood: "#5a4c39",
    metal: "#6f7672",
    glass: "#2c383b",
    vehicle: "#59605c",
    window: "#262c2c",
    "stop-light": "#7d4139",
    "go-light": "#3e6047",
    outline: "#5fb38c",
    ...plans,
  },
};
/** The colours close in, for the map's legend. */
export const todayPalette: Record<StreetTone, Paints> = near;
/** What of the carriageway's is the base map's road where streets come in, and how much of it. */
const fromRoad: Partial<Record<StreetPaint, number>> = { asphalt: 1, shoulder: 1, raised: 1, drive: 1, driveover: 1, parking: 1, cycle: 0.6, bus: 0.6, rail: 0.4 };

const parse = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
const table = Object.fromEntries(
  (["light", "dark"] as const).map((tone) => [
    tone,
    streetPaints.map((paint) => {
      const to = parse(near[tone][paint]);
      const road = parse(palettes[tone].road);
      const share = fromRoad[paint] ?? 0;
      return { to, from: to.map((part, i) => part + (road[i] - part) * share), alpha: strength[paint] ?? 1 };
    }),
  ]),
) as Record<StreetTone, { from: number[]; to: number[]; alpha: number }[]>;

/** Each paint's colour at a zoom as 0–1 RGBA, premultiplied, in `streetPaints` order, written to `out`. */
export function todayRgba(tone: StreetTone, zoom: number, out: Float32Array) {
  const share = Math.max(0, Math.min(1, (zoom - deepens.from) / (deepens.to - deepens.from)));
  for (const [row, { from, to, alpha }] of table[tone].entries()) {
    for (let i = 0; i < 3; i++) out[row * 4 + i] = (from[i] + (to[i] - from[i]) * share) * alpha;
    out[row * 4 + 3] = alpha;
  }
  return out;
}
