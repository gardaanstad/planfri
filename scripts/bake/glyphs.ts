/**
 * The letters labels are written in: OpenFreeMap's signed-distance glyphs
 * (24px, the ones MapLibre draws today), read and packed into one atlas as
 * MapLibre packs them (app/components/gl-map/glyphs.ts), so labels shape
 * and look as they do now.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Glyph, packGlyphs, parseGlyphPbf, writeGlyphPbf } from "../../app/components/gl-map/glyphs";
import { bakeRoot } from "./source";

/** Our own copies of the fonts carry the same letters as OpenFreeMap's. */
export const fontOf = (stack: string) => stack.replace(/^Planfri /, "");

async function range(font: string, start: number) {
  const name = `${start}-${start + 255}`;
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

/** Glyphs by font stack, then code point. */
export type GlyphMap = Map<string, Map<number, Glyph>>;

/** The glyphs of the letters used, by font stack (one font each here). */
export async function loadGlyphs(used: Map<string, Set<number>>): Promise<GlyphMap> {
  const map: GlyphMap = new Map();
  for (const [stack, codes] of used) {
    const font = fontOf(stack);
    const glyphs = new Map<number, Glyph>();
    const starts = new Set([...codes].map((code) => Math.floor(code / 256) * 256));
    for (const start of starts)
      for (const glyph of parseGlyphPbf(await range(font, start))) if (codes.has(glyph.id)) glyphs.set(glyph.id, glyph);
    map.set(stack, glyphs);
  }
  return map;
}

/** What Norway's streets and places are named with: Norwegian, its neighbours' and guests' letters, and the Sámi languages'. */
const written =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789" +
  " !\"&'()*+,-./:;°«»–—’…" +
  "ÆØÅæøåÄÖÜäöüßÀÁÂÇÈÉÊËÍÎÏÑÒÓÔÙÚÛÝàáâãçèéêëìíîïñòóôõùúûýÿ" +
  "ČčĐđŊŋŠšŦŧŽžǤǥǦǧǨǩƷʒǮǯ";
/** The fonts the street map's names are written in. */
export const streetFonts = ["Noto Sans Regular", "Noto Sans Bold"];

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
