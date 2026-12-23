/**
 * The map's transit layer: Norway's trains, metros, trams, boats and cable
 * cars drawn as a transit diagram over the map, with live departures and
 * vehicles from Entur. The network is built ahead of time from Entur's
 * timetables and OpenStreetMap by scripts/transit.ts (see transit-build.ts)
 * and served from public/transit; this file holds what the build and the
 * map share.
 */

import { transitHashes } from "./transit-version";

export type TransitMode = "rail" | "metro" | "tram" | "ferry" | "cable";

export const transitModeLabels: Record<TransitMode, string> = {
  rail: "Tog",
  metro: "T-bane",
  tram: "Trikk",
  ferry: "Båt",
  cable: "Bane",
};

/**
 * A line's colour when neither Entur nor OpenStreetMap gives one, and every
 * train's and tram's (see `oneLineModes`).
 */
export const transitModeColors: Record<TransitMode, string> = {
  rail: "#16233f",
  metro: "#ec700c",
  tram: "#0b91ef",
  ferry: "#3d8fc6",
  cable: "#7a5c4a",
};

/**
 * The trains' and trams' colours on the dark map, lifted to read on it:
 * the layer's lines and the live vehicles both draw these there.
 */
export const transitModeColorsDark: Partial<Record<TransitMode, string>> = {
  rail: "#9aabd3",
  tram: "#2a9cf0",
};

/**
 * Modes drawn as one line, as on Apple's maps: every line in the mode's
 * colour, so lines sharing a way draw as one, and a corridor is a single
 * strand however many run it. Trains in dark blue, trams in Oslo's tram
 * blue. The metro keeps its lines apart, side by side in their colours.
 */
export const oneLineModes: ReadonlySet<TransitMode> = new Set(["rail", "tram"]);

/** A value by zoom (the explorer's, 256-pixel tiles), in CSS pixels. */
export type TransitLadder = [zoom: number, px: number][];

/** A strand's width by zoom. Trains and trams, one line a corridor, a little wider. */
export const transitStrandWidths: Record<TransitMode, TransitLadder> = {
  rail: [[8, 1.4], [10, 1.9], [12, 3], [14, 4.3], [16, 5.8], [19, 8.5]],
  metro: [[10, 1.4], [12, 2.4], [14, 3.7], [16, 5.2], [19, 8]],
  tram: [[11, 1.4], [13, 2.4], [15, 3.6], [17, 4.8], [19, 6.5]],
  ferry: [[9, 1], [11, 1.5], [14, 2], [17, 2.8]],
  cable: [[11, 1.2], [14, 2], [17, 3]],
};

/** From one strand's middle to the next, by zoom. */
export const transitStrandSpacing = (mode: TransitMode): TransitLadder =>
  transitStrandWidths[mode].map(([zoom, px]) => [zoom, px + Math.max(0.8, px * 0.22)]);

/**
 * A ladder's value at a zoom, as the map's style interpolates it
 * (exponentially, base 1.3), for what's drawn beside the style's lines.
 */
export function ladderAt(ladder: TransitLadder, zoom: number) {
  if (zoom <= ladder[0][0]) return ladder[0][1];
  for (let i = 1; i < ladder.length; i++) {
    const [z1, v1] = ladder[i - 1];
    const [z2, v2] = ladder[i];
    if (zoom <= z2) return v1 + ((v2 - v1) * (1.3 ** (zoom - z1) - 1)) / (1.3 ** (z2 - z1) - 1);
  }
  return ladder[ladder.length - 1][1];
}

/** One line as the layer draws it and departures name it. */
export type TransitLine = {
  /** Entur's line id, such as RUT:Line:3. */
  id: string;
  /** Its public code: 3, L1, RE10, FLY1. */
  code: string;
  name: string;
  mode: TransitMode;
  /** `#rrggbb`. */
  color: string;
  /** Text on the colour: `#ffffff` or a dark ink. */
  text: string;
};

/** public/transit/lines.json */
export type TransitIndex = {
  builtAt: string;
  lines: TransitLine[];
};

/*
 * Properties of the network's features (public/transit/edges.json and
 * marks.json), short-keyed to keep
 * the file small. `k` tells them apart.
 *
 * - `e`, a corridor: one stretch of track or water and the lines on it,
 *   side by side as strands, `n` of them. Strand `i` (0 is leftmost along
 *   the line's direction) has colour `c{i}` and its lines' ids in `l{i}`,
 *   each between bars (`|RUT:Line:1|RUT:Line:2|`), so a filter can find a
 *   line with `in`. `b` names the corridor's line badge image, and `f` is
 *   how many trips run it on an ordinary weekday, both ways.
 * - `s`, a station: where it sits on its corridor, turned across it (`a`,
 *   degrees clockwise from north, the corridor's own bearing) and as wide as
 *   the strands there (`n`). `p` is the stop place departures are read for,
 *   `r` its rank from 1 (a small stop) to 4 (a hub), `z` the zoom it shows
 *   from.
 * - `t`, a station's name, once per name and place, at the most important
 *   of the stations that share it.
 *
 * Every feature has a numeric `id`, its place in the network: the map sets
 * hover, pick and highlight state by it, which repaints without re-reading
 * the network. Stations and names list their lines in `l` as corridors
 * do, as the build makes them; served, they leave them (and a station its
 * own stop's `id`) to network-index.json. `o` is a corridor piece's or station's shift, in strands, where a
 * junction left its bundle off centre, and `d{i}` strand `i`'s own, where
 * it swaps places with another as it comes into a node.
 */

/**
 * The layer's files in public/transit, as the build writes them. The
 * network is written in two, each its own MapLibre source: its corridors
 * (`edges`) and its stations and names (`marks`), each feature keeping its
 * `id`; and `networkIndex`, which features show each line and station, for
 * the map to mark them without reading the network itself. The files of
 * features are packed (transit-pack.ts).
 */
export const transitFileNames = {
  edges: "edges",
  marks: "marks",
  networkIndex: "network-index",
  lines: "lines",
  sections: "sections",
  routes: "routes",
  railways: "railways",
  speeds: "speeds",
  construction: "construction",
  history: "history",
  far: "far",
};
export type TransitFile = keyof typeof transitFileNames;

/**
 * public/transit/history.json (transit-history.ts): when the track there is
 * today opened, stretch by stretch of its corridors (between two of their
 * points), as part of which line (its place among `lines`), and by station; and the track the network hasn't (`others`): that which is gone,
 * and some with no trains in the timetable (`closed` 0), their points on the
 * world as they're drawn (packed, in 1e-5 degrees, in the file).
 */
export type TransitHistory = {
  lines: string[];
  opened: [corridor: number, from: number, to: number, year: number, line: number][];
  stations: Record<number, number>;
  /** What opened when, in order: a line's track of one year, how long it is and the box it lies in. */
  openings: [year: number, line: number, km: number, south: number, west: number, north: number, east: number][];
  others: [opened: number, closed: number, points: number[], name: string, km: number, mode: TransitMode][];
};

/** public/transit/far.json (`farOf`): the railways as they're drawn far out, by when they opened and closed (0, still there), their points packed, in 1e-4 degrees. */
export type TransitFar = [opened: number, closed: number, steps: number[]][];

/** A file's address, named by its content: `/transit/edges.0123456789ab.json`. */
export const transitFileAddress = (file: TransitFile, hash: string) => `/transit/${transitFileNames[file]}.${hash}.json`;

/** public/transit/network-index.json; see `networkIndexOf` in transit-build.ts. */
export type TransitNetworkIndexFile = {
  /** The ids of the stations and names (marks.json's features), as runs: `[first, last, first, last, …]`. */
  marks: number[];
  /** For each line, the features showing it: `[id, bits, id, bits, …]`, a corridor piece's bits its slots. */
  lines: Record<string, number[]>;
  /** Station features by the stop place departures are read for (a station's `p`). */
  stations: Record<string, number[]>;
};

/**
 * The files as the map reads them, each named by its content: browsers keep
 * them for good (server/app.ts), a new build's have new names, and the
 * network and its sections (which refer to its corridors by place) are
 * always read from the same build.
 */
export const transitFiles = Object.fromEntries(
  Object.keys(transitFileNames).map((file) => [file, transitFileAddress(file as TransitFile, transitHashes[file as TransitFile])]),
) as Record<TransitFile, string>;

/**
 * public/transit/sections.json: the stations each corridor's lines run it
 * between, and the stops they run it from and to, for a press on a line
 * to read how often they do. A corridor's features name its entry in
 * `corridors` by their `h`. Lines, stops and stations are listed once and
 * referred to by place.
 */
export type TransitSections = {
  /** Entur's line ids. */
  lines: string[];
  /** Stop places, as Entur's departures name the stop they're from and the next. */
  stops: string[];
  /** A station's group (as a station feature's `p`), name, longitude and latitude. */
  stations: [id: string, name: string, lon: number, lat: number][];
  /**
   * For each corridor, its lines' sections: `[line, x, y, a, b, a, b, …]`,
   * the line runs it between stations x and y, on hops from stop a (on x's
   * side) to stop b. A line passing stations by runs a hop longer than
   * the section; one stopping in between on some trips, several.
   */
  corridors: number[][][];
};

/**
 * public/transit/routes.json: where each line goes. Its stations from one
 * end to the other, by their places in `stations`, after how many trips it
 * makes on an ordinary weekday, both ways, where it runs the most.
 */
export type TransitRoutes = {
  /** A station's stop place (as a station feature's `p`), name, longitude and latitude. */
  stations: [id: string, name: string, lon: number, lat: number][];
  /** By Entur's line id. */
  lines: Record<string, [trips: number, ...stations: number[]]>;
};

/**
 * public/transit/railways.json: the railways' own names (transit-railways.ts):
 * each stretch of one on a corridor, by the corridor's `id` and the points
 * of it the stretch runs from and to.
 */
export type TransitRailways = [name: string, edge: number, from: number, to: number][];

/**
 * public/transit/speeds.json: the railways' speed limits, read off
 * OpenStreetMap's tracks onto the network's corridors (transit-speeds.ts),
 * each corridor one line whatever its strands. A feature is a stretch of
 * one limit: `m` its mode, `v` the limit in km/h (0 where none is known),
 * `h` its corridor's entry in sections.json, and `t` where it's long enough
 * to be labelled.
 */
export type TransitSpeedProperties = { m: TransitMode; v: number; h?: number; t?: 1 };

/**
 * public/transit/construction.json: railways being built, from
 * OpenStreetMap (transit-construction.ts), drawn dashed in the speed view
 * at the limit they're built for. A feature is a stretch of one limit, as
 * speeds.json's are; `c` names the line it's part of, which the map matches
 * to a project, and `n` is that line's name in OpenStreetMap.
 */
export type TransitConstructionProperties = { m: TransitMode; v: number; c: number; n?: string; t?: 1 };

/** The modes the speed view draws: what runs on rails. */
export const speedModes: TransitMode[] = ["rail", "metro", "tram"];

/**
 * Speed limits' colours, slow to fast: cool to hot, as OpenRailwayMap's,
 * through blue, green and amber to red, and crimson past 200 for the
 * airport line. Each tone has its own, lifted on the dark map.
 */
export const speedScale: Record<"light" | "dark", [kmh: number, color: string][]> = {
  light: [
    [20, "#6a45c4"],
    [40, "#3657cf"],
    [60, "#1f86c9"],
    [80, "#139a8c"],
    [100, "#3ba336"],
    [120, "#93a51a"],
    [140, "#dc9a0c"],
    [160, "#e8690f"],
    [200, "#d42a2a"],
    [240, "#a3135f"],
  ],
  dark: [
    [20, "#9a7ef0"],
    [40, "#6f8cf5"],
    [60, "#43aee8"],
    [80, "#2fc4b0"],
    [100, "#68cb55"],
    [120, "#c3cc3a"],
    [140, "#f2b632"],
    [160, "#f8873a"],
    [200, "#f25454"],
    [240, "#e0479a"],
  ],
};
/**
 * A stretch whose limit isn't known: a cool slate, apart from the roads'
 * warm greys and from every limit's colour.
 */
export const speedUnknown = { light: "#6e7b85", dark: "#8d99a3" };

/** A scale's colour at a value, blended between its steps. */
function blended(scale: [value: number, color: string][], value: number) {
  if (value <= scale[0][0]) return scale[0][1];
  for (let i = 1; i < scale.length; i++) {
    const [v2, c2] = scale[i];
    if (value > v2) continue;
    const [v1, c1] = scale[i - 1];
    const t = (value - v1) / (v2 - v1);
    const channel = (color: string, k: number) => parseInt(color.slice(1 + k * 2, 3 + k * 2), 16);
    return `#${[0, 1, 2]
      .map((k) => Math.round(channel(c1, k) + (channel(c2, k) - channel(c1, k)) * t).toString(16).padStart(2, "0"))
      .join("")}`;
  }
  return scale[scale.length - 1][1];
}

/** A speed limit's colour, between the scale's steps as the map blends them. */
export const speedColor = (kmh: number, tone: "light" | "dark" = "light") => (kmh ? blended(speedScale[tone], kmh) : speedUnknown[tone]);

/**
 * How often a line runs, from now and then to every other minute, by trips
 * an hour each way: one hue, lighter to deeper (on the dark map, deeper to
 * lighter), apart from the speed limits' many.
 */
export const frequencyScale: Record<"light" | "dark", [perHour: number, color: string][]> = {
  light: [
    [0.25, "#b9a9d6"],
    [1, "#9d84cc"],
    [2, "#8461c0"],
    [4, "#6d41b0"],
    [8, "#552795"],
    [16, "#3b1272"],
    [30, "#26074d"],
  ],
  dark: [
    [0.25, "#54417a"],
    [1, "#6d53a3"],
    [2, "#876bc6"],
    [4, "#a287e0"],
    [8, "#bda6f0"],
    [16, "#d8c8fa"],
    [30, "#f3ecff"],
  ],
};

/** A frequency's colour, by trips an hour each way; the unknown's where none are counted. */
export function frequencyColor(perHour: number, tone: "light" | "dark" = "light") {
  if (!perHour) return speedUnknown[tone];
  // Between steps by how many times as often, as they're set out.
  return blended(
    frequencyScale[tone].map(([value, color]) => [Math.log2(value), color]),
    Math.log2(perHour),
  );
}

/** Most strands one corridor draws; more lines share the last. */
export const maxStrands = 8;

/** `#ffffff` or a dark ink, whichever reads better on `color`. */
export function textOn(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Contrast with white against contrast with the ink (#1a1f1c).
  return (1.05 / (luminance + 0.05)) >= (luminance + 0.05) / 0.0627
    ? "#ffffff"
    : "#1a1f1c";
}

/** A station's name as the map labels it: "Lillestrøm stasjon" → "Lillestrøm". */
export function stationLabel(name: string) {
  return name.replace(/\s+(stasjon|station|holdeplass)$/i, "").trim();
}

/**
 * A line's name as the map shows it, its ends set apart by dashes:
 * Entur's "Spikkestad-Oslo S-Lillestrøm" reads "Spikkestad – Oslo S –
 * Lillestrøm". A name that's only its code says nothing more: empty.
 */
export function lineName(line: Pick<TransitLine, "name" | "code">) {
  const name = line.name.trim();
  if (!name || name === line.code) return "";
  return name.replace(/\s+-\s+|(?<=[\p{L}\d)])-(?=\p{Lu})/gu, " – ");
}
