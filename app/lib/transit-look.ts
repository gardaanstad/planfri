/**
 * The transit layer's look, shared by what draws it (MapLibre's style,
 * components/transit-style.ts; the map's own renderer, gl-map/transit.ts):
 * where each mode starts, how many strands a corridor of it can have, the
 * order modes draw in, their casings and dashes, and the colours of each
 * tone. Zooms are the explorer's (256-pixel tiles).
 */
import { type TransitLadder, type TransitMode, transitModeColors, transitModeColorsDark } from "./transit";

export type TransitTone = "light" | "dark";

/** Where each mode starts to draw. */
export const transitMinZoom: Record<TransitMode, number> = {
  rail: 8,
  metro: 10,
  tram: 11.5,
  ferry: 9,
  cable: 11.5,
};
/** Strand layers each mode needs: its corridors' most strands. */
export const transitSlots: Record<TransitMode, number> = {
  rail: 8,
  metro: 6,
  tram: 8,
  ferry: 3,
  cable: 2,
};
/** Drawing order, bottom up. */
export const modes: TransitMode[] = ["ferry", "rail", "metro", "tram", "cable"];

/** Ferries and cable cars are dashed (in line widths), with ends cut square. */
export const transitDashes: Partial<Record<TransitMode, [number, number]>> = { ferry: [2.5, 2], cable: [1, 1.5] };
/** A casing's margin past its strands, either side together; a dashed mode's is thinner, and fainter. */
export const transitCasingMargin = (mode: TransitMode) => (transitDashes[mode] ? 1.5 : 2.4);
export const transitCasingOpacity = (mode: TransitMode) => (transitDashes[mode] ? 0.55 : 1);
/** Zoomed out, past where rail starts, railways as one quiet line: its width. */
export const transitOverviewWidth: TransitLadder = [
  [4, 0.8],
  [6, 1.1],
  [8, 1.5],
];
export const transitOverviewOpacity = 0.9;

// The page's ink and accent (globals.css), for the base map's tone.
export const transitPalette: Record<
  TransitTone,
  {
    casing: string;
    overview: string;
    ink: string;
    halo: string;
    accent: string;
    /** The colour of every line of a mode drawn as one (`oneLineModes`). */
    one: Partial<Record<TransitMode, string>>;
  }
> = {
  light: {
    casing: "#ffffff",
    overview: transitModeColors.rail,
    one: { rail: transitModeColors.rail, tram: transitModeColors.tram },
    ink: "#1c2420",
    halo: "rgba(255,255,255,0.96)",
    accent: "#161714",
  },
  dark: {
    casing: "#050505",
    overview: transitModeColorsDark.rail!,
    one: transitModeColorsDark,
    ink: "#e6ebe8",
    halo: "rgba(0,0,0,0.9)",
    accent: "#ebe9e0",
  },
};

/** What's not brought out while lines are: faded to this. */
export const faded = 0.16;
/** While projects share the map, strands' colours keep this much of themselves, mixed toward the paper; marks this opacity. */
export const quietStrength = 0.45;
export const quietMarks = 0.75;
export const paperRgb: Record<TransitTone, [number, number, number]> = {
  light: [247, 246, 241],
  dark: [14, 14, 12],
};

/** The speed view's lines (one a corridor) by mode: their width by zoom. */
export const speedWidths: Record<string, TransitLadder> = {
  rail: [[4, 1.3], [6, 1.9], [8, 2.5], [10, 3.1], [12, 3.8], [14, 4.8], [16, 6.2], [19, 9]],
  metro: [[10, 2], [12, 2.9], [14, 4], [16, 5.4], [19, 8.4]],
  tram: [[11.5, 1.6], [13, 2.6], [15, 3.6], [17, 4.8], [19, 6.8]],
};
/** Where each mode starts to draw in the speed view: trains from the whole country. */
export const speedMinZoom: Record<string, number> = { rail: 4, metro: transitMinZoom.metro, tram: transitMinZoom.tram };
/** How much of a speed line's colour is kept while projects share the map: less stepped back than the network, as the colour is what's read. */
export const speedQuietStrength = 0.8;
/** Railways being built are dashed (in line widths), on a fainter casing. */
export const buildingDashes: [number, number] = [2.2, 1.3];
export const buildingCasingOpacity = 0.85;

/** Whether a base map layer draws what the transit layer does, its railways and ferries: it steps back while that's on. */
export const stepsBack = (layer: string) => /rail|ferry/.test(layer);
/** Whether it names the stations, which the transit layer names itself: it goes meanwhile. */
export const goesAway = (layer: string) => /^poi_(station|subway)/.test(layer);
