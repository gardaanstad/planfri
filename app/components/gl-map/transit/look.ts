/**
 * How the map's own renderer draws the transit layer (the widths its lines
 * share with MapLibre's are in lib/transit.ts and lib/transit-look.ts):
 * where each mode comes in, its one line in the views that colour it by how
 * often or how fast it runs, its stations' and names' sizes, and those
 * views' colours. Zooms are the explorer's; sizes, CSS pixels.
 */
import { frequencyColor, ladderAt, speedColor, type TransitLadder, type TransitMode, transitStrandSpacing, transitStrandWidths } from "../../../lib/transit";
import type { TransitTone } from "../../../lib/transit-look";

import type { TransitView } from "../../../lib/explore-state";
export type { TransitView };

/** Drawing order, bottom up; a mode's place here is its number in the shaders. */
export const modeOrder: TransitMode[] = ["ferry", "rail", "metro", "tram", "cable"];
/** Where each mode is in, faded in on the way there: trains from the whole country. */
export const showsFrom: Record<TransitMode, number> = { rail: 2, ferry: 8, metro: 10, tram: 11, cable: 11 };
/** Boats are only in the view by line: they've no limits, and few run often. */
export const modesIn = (view: TransitView): TransitMode[] => (view === "lines" ? modeOrder : ["rail", "metro", "tram"]);

/** A strand's width in the view by line: as MapLibre's, with railways from the whole country. */
const lineWidths: Record<TransitMode, TransitLadder> = {
  ...transitStrandWidths,
  rail: [[3, 1.1], [5, 1.7], [8, 2.2], [10, 2.6], [12, 3.4], [14, 4.4], [16, 5.8], [19, 8.5]],
  metro: [[9.5, 1.2], ...transitStrandWidths.metro],
  tram: [[10.5, 1.2], ...transitStrandWidths.tram.slice(1)],
};
/** A corridor's one line in the other views; how often it runs widens it (`frequencyWidth`). */
const oneWidths: Record<TransitMode, TransitLadder> = {
  ...transitStrandWidths,
  rail: [[3, 1.4], [6, 2.1], [8, 2.6], [10, 3.2], [12, 4], [14, 5], [16, 6.4], [19, 9]],
  metro: [[9.5, 1.6], [12, 3], [14, 4.2], [16, 5.6], [19, 8.4]],
  tram: [[10.5, 1.4], [13, 2.6], [15, 3.6], [17, 4.8], [19, 6.8]],
};
export const widthLadder = (view: TransitView, mode: TransitMode) => (view === "lines" ? lineWidths : oneWidths)[mode];
export const strandWidth = (view: TransitView, mode: TransitMode, zoom: number) => ladderAt(widthLadder(view, mode), zoom);
/** From one strand's middle to the next; none where a corridor is one line. */
export const strandSpacing = (view: TransitView, mode: TransitMode, zoom: number) => (view === "lines" ? ladderAt(transitStrandSpacing(mode), zoom) : 0);

/** A line's edge in the map's tone past its strands, both sides together: thinner far out, where lines are. */
export const casing: TransitLadder = [[6, 0.9], [9, 1.8], [12, 2.6], [16, 3]];

/** A project's track, marked: how far its edge lies outside the lines on it, both sides together, how wide that edge is, and how much of its colour fills it. */
export const trackMargin: TransitLadder = [[6, 6], [9, 9], [12, 13], [16, 18]];
export const trackEdge: TransitLadder = [[6, 2], [12, 3], [16, 4]];
export const trackFill: Record<TransitTone, number> = { light: 0.34, dark: 0.42 };

/** Trips an hour each way, on a weekday from five to eleven at night. */
export const tripsAnHour = (trips: number) => trips / 2 / 18;
/** How much wider or narrower than its mode's line a corridor is, for how often it runs. */
export const frequencyWidth = (perHour: number) => Math.max(0.55, Math.min(2, 0.62 + 0.34 * Math.log2(1 + perHour)));

/** A corridor's colour in the views that colour it whole. */
export const speedPaint = (tone: TransitTone, kmh: number) => speedColor(kmh, tone);
export const frequencyPaint = (tone: TransitTone, trips: number) => frequencyColor(trips ? tripsAnHour(trips) : 0, tone);
/** A station's pill across its strands: how thick it is, by mode. */
const pillThickness: Record<TransitMode, TransitLadder> = {
  rail: [[6, 3.6], [8, 4.6], [10, 5.6], [12, 7.4], [14, 9.4], [16, 11.5], [19, 14]],
  metro: [[10, 3.6], [12, 5.6], [14, 8], [16, 10.4], [19, 13]],
  tram: [[11, 3.4], [13, 5.2], [15, 7.4], [17, 9.2], [19, 11]],
  ferry: [[9, 3.6], [12, 5.2], [14, 6.8], [17, 8.6]],
  cable: [[11, 4], [14, 6.6], [17, 8.6]],
};
/** Hubs' pills are this much larger. */
export const pillScale = (rank: number) => (rank >= 4 ? 1.25 : 1);
export const pillThicknessAt = (mode: TransitMode, zoom: number) => ladderAt(pillThickness[mode], zoom);
/** A pill's edge. */
export const pillBorder: TransitLadder = [[7, 1], [11, 1.4], [15, 2], [19, 2.4]];
/** Room past a pill for the ring of one under the pointer, and the halo of one picked. */
export const ringGrows = 3;
export const haloGrows = 5.5;

/** A name's size, by its station's rank, and whether it's written heavy. */
const nameSizes: TransitLadder[] = [
  [[9, 10.5], [15, 12]],
  [[9, 10.5], [15, 12]],
  [[9, 11], [15, 13]],
  [[7, 11.5], [9, 12.5], [15, 14]],
];
export const nameSize = (rank: number, zoom: number) => ladderAt(nameSizes[Math.max(1, Math.min(4, rank)) - 1], zoom);
export const nameHeavy = (rank: number) => rank >= 3;
export const nameHalo = 1.7;

/** Where badges and plates start, by mode, and how far apart along a line. */
export const badgesFrom: Record<TransitMode, number> = { rail: 11.5, metro: 11.5, tram: 13.5, ferry: 99, cable: 99 };
export const platesFrom: Record<TransitMode, number> = { rail: 8, metro: 13, tram: 13, ferry: 99, cable: 99 };
/** The railways' names, from the whole of a region until their trains' codes take over. */
export const railwaysFrom = 6;
export const railwaysUntil = 11.5;
export const railwaySpacing = 640;
export const badgeSpacing = 520;
export const plateSpacing = 420;

/** The mark's ink, ground and accent in each tone. */
export const markPalette: Record<TransitTone, { ground: string; edge: string; ink: string; halo: string; accent: string }> = {
  light: { ground: "#ffffff", edge: "#20262a", ink: "#1c2420", halo: "#fbfaf6", accent: "#161714" },
  dark: { ground: "#121412", edge: "#e6eae7", ink: "#e9eeeb", halo: "#080908", accent: "#ebe9e0" },
};
