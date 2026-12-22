/**
 * The letters labels are written in: signed-distance glyphs at 24px, the
 * map's own (scripts/letters.ts), packed into one atlas as MapLibre packs
 * them (app/components/gl-map/glyphs.ts).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { type Glyph, packGlyphs, parseGlyphPbf, writeGlyphPbf } from "../../app/components/gl-map/glyphs";
import { fontFile, fontInstead, mapSigns } from "../../app/lib/map-fonts";
import { bakeRoot, forSpecs } from "./source";

/** The map's own letters, whole fonts of them. */
const own = new Map<string, Map<number, Glyph>>();
function lettersOf(font: string) {
  let letters = own.get(font);
  if (!letters) {
    const bytes = gunzipSync(readFileSync(join(import.meta.dir, "..", "..", "assets", "letters", fontFile(font))));
    own.set(font, (letters = new Map(parseGlyphPbf(bytes).map((glyph) => [glyph.id, glyph]))));
  }
  return letters;
}

/** A range of one of OpenFreeMap's fonts. */
async function range(font: string, start: number) {
  const name = `${start}-${start + 255}`;
  // The specs' bake fetches nothing, and does without them.
  if (forSpecs) return new Uint8Array(0);
  const file = join(bakeRoot, "glyphs", font, `${name}.pbf`);
  if (existsSync(file)) return readFileSync(file);
  const url = `https://tiles.openfreemap.org/fonts/${encodeURIComponent(font)}/${name}.pbf`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, bytes);
  return bytes;
}

/** Glyphs by font, then code point. */
export type GlyphMap = Map<string, Map<number, Glyph>>;

/** The glyphs of the letters used, by font: the map's own, else OpenFreeMap's (a name written in no Latin letters). */
export async function loadGlyphs(used: Map<string, Set<number>>): Promise<GlyphMap> {
  const map: GlyphMap = new Map();
  for (const [font, codes] of used) {
    const letters = lettersOf(font);
    const glyphs = new Map([...codes].flatMap((code) => (letters.has(code) ? [[code, letters.get(code)!]] : [])));
    const missing = [...codes].filter((code) => !letters.has(code));
    for (const start of new Set(missing.map((code) => Math.floor(code / 256) * 256)))
      for (const glyph of parseGlyphPbf(await range(fontInstead(font), start))) if (missing.includes(glyph.id)) glyphs.set(glyph.id, glyph);
    map.set(font, glyphs);
  }
  return map;
}

/** What Norway's streets and places are named with: Norwegian, its neighbours' and guests' letters, and the Sámi languages'. */
const written =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789" +
  " !\"&'()*+,-./:;°«»–—’…" +
  "ÆØÅæøåÄÖÜäöüßÀÁÂÇÈÉÊËÍÎÏÑÒÓÔÙÚÛÝàáâãçèéêëìíîïñòóôõùúûýÿ" +
  "ČčĐđŊŋŠšŦŧŽžǤǥǦǧǨǩƷʒǮǯ" +
  Object.values(mapSigns).join("");

/**
 * A font's letters for the street map's names. The tile worker reads these
 * with the first street tile, rather than OpenFreeMap's files of 256 from
 * the other side of another connection: 110 kB, in three, for a town's
 * names. What isn't among them it still asks for there.
 */
export async function streetLetters(font: string) {
  const glyphs = await loadGlyphs(new Map([[font, new Set([...written].map((letter) => letter.codePointAt(0)!))]]));
  return writeGlyphPbf([...glyphs.get(font)!.values()].sort((a, b) => a.id - b.id));
}

/** One atlas of every glyph used, and where each lies in it. */
export function glyphAtlas(glyphs: GlyphMap) {
  return packGlyphs(glyphs);
}
