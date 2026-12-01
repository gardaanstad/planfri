/**
 * The map's transit layer: Norway's trains, metros, trams, boats and cable
 * cars drawn as a transit diagram over the map, with live departures and
 * vehicles from Entur. The network is built ahead of time from Entur's
 * timetables and OpenStreetMap by scripts/transit.ts (see transit-build.ts)
 * and served from public/transit; this file holds what the build and the
 * map share.
 */

export type TransitMode = "rail" | "metro" | "tram" | "ferry" | "cable";

export const transitModes: TransitMode[] = ["rail", "metro", "tram", "ferry", "cable"];

export const transitModeLabels: Record<TransitMode, string> = {
  rail: "Tog",
  metro: "T-bane",
  tram: "Trikk",
  ferry: "Båt",
  cable: "Bane",
};

/** A line's colour when neither Entur nor OpenStreetMap gives one. */
export const transitModeColors: Record<TransitMode, string> = {
  rail: "#5d6b78",
  metro: "#ec700c",
  tram: "#0b91ef",
  ferry: "#3d8fc6",
  cable: "#7a5c4a",
};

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

/**
 * Properties of public/transit/network.json's features, short-keyed to keep
 * the file small. `k` tells them apart.
 *
 * - `e`, a corridor: one stretch of track or water and the lines on it,
 *   side by side as strands, `n` of them. Strand `i` (0 is leftmost along
 *   the line's direction) has colour `c{i}` and its lines' ids in `l{i}`,
 *   each between bars (`|RUT:Line:1|RUT:Line:2|`), so a filter can find a
 *   line with `in`. `b` names the corridor's line badge image.
 * - `s`, a station: where it sits on its corridor, turned across it (`a`,
 *   degrees clockwise from north, the corridor's own bearing) and as wide as
 *   the strands there (`n`). `p` is the stop place departures are read for,
 *   `r` its rank from 1 (a small stop) to 4 (a hub), `z` the zoom it shows
 *   from.
 * - `t`, a station's name, once per name and place, at the most important
 *   of the stations that share it.
 *
 * Every feature has a numeric `id`, its place in the file: the map sets
 * hover, pick and highlight state by it, which repaints without re-reading
 * the network. Stations and names list their lines in `l` as corridors
 * do; `o` is a corridor piece's or station's shift, in strands, where a
 * junction left its bundle off centre.
 */
export type TransitFeatureKind = "e" | "s" | "t";

export const transitFiles = {
  network: "/transit/network.json",
  lines: "/transit/lines.json",
};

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
