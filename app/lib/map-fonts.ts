/**
 * The fonts the base map's names are written in: IBM Plex Sans, the site's
 * own face, as letters made for the map (scripts/letters.ts).
 */
export const mapFonts = {
  "Plex Sans Regular": { file: "IBMPlexSans-Regular.ttf", instead: "Noto Sans Regular" },
  "Plex Sans Medium": { file: "IBMPlexSans-Medium.ttf", instead: "Noto Sans Regular" },
  "Plex Sans SemiBold": { file: "IBMPlexSans-SemiBold.ttf", instead: "Noto Sans Bold" },
  "Plex Sans Italic": { file: "IBMPlexSans-Italic.ttf", instead: "Noto Sans Italic" },
} as const satisfies Record<string, { file: string; instead: string }>;
export type MapFont = keyof typeof mapFonts;

/** The map's own signs, letters in its fonts among those left for each to use as it likes: written over a name, or before it. */
export const mapSigns = { peak: "\ue100", station: "\ue101", hospital: "\ue102", airport: "\ue103" } as const;

/**
 * OpenFreeMap's font for a letter the map's own lacks (a Cyrillic name of a
 * place with no other), and for all of a font's where MapLibre draws the
 * map, which reads its letters from there.
 */
export const fontInstead = (font: string) => (font in mapFonts ? mapFonts[font as MapFont].instead : font);

/** A font's letters' file in assets/letters/, gzipped. */
export const fontFile = (font: string) => `${font.toLowerCase().replaceAll(" ", "-")}.pbf.gz`;
