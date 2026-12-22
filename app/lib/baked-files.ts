/** What the baked overview's files are called (baked-tiles.ts), apart from the code that reads them: the page asks for some before it (gl-map/ahead.ts). */

import { mapFonts } from "./map-fonts";

/** The letters' atlas, as an image without loss: half the bytes it takes as a PNG. */
export const atlasFile = "glyphs.webp";
/** The fonts the street map's names are written in. */
export const streetFonts = Object.keys(mapFonts);
/** A font's letters for them (scripts/bake/glyphs.ts's `streetLetters`), gzipped as the tiles are. */
export const lettersFile = (font: string) => `letters/${font.toLowerCase().replaceAll(" ", "-")}.pft`;
/** Where the bake writes the street map's style. */
export const streetsFile = "streets.json";
