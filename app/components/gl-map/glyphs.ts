/**
 * The letters labels are drawn with: signed-distance glyphs as MapLibre's
 * fonts carry them (OpenFreeMap's, and our own copies), read from a font's
 * protobuf ranges and packed into an atlas, one texture of their bitmaps.
 *
 * Positions mean what MapLibre's mean (src/render/glyph_atlas.ts): a
 * glyph's rect is its bitmap and a pixel of padding around it, and its
 * quads (shaping.ts) cover the whole rect. Two packers: `packGlyphs`, all
 * at once as MapLibre packs them (the bake, whose atlas comes out as
 * MapLibre's did), and `GlyphAtlas`, which takes glyphs as they're needed
 * and keeps those it has where they are, for a texture updated in place.
 * Runs on the page, in workers and in scripts alike.
 */
import Pbf from "pbf";

/** The band around a glyph's bitmap beyond its metrics, in pixels: its distance field's reach. */
export const glyphBorder = 3;
/** Pixels kept clear around each bitmap in an atlas, so a glyph sampled at its edge doesn't take its neighbour's. */
export const atlasPadding = 1;

/** A glyph's box and advance, in pixels at the font's 24px: what shaping reads. */
export type GlyphMetrics = { width: number; height: number; left: number; top: number; advance: number };
/** One byte a pixel, row by row. */
export type Bitmap = { width: number; height: number; data: Uint8Array };
/** A glyph: its code point, its distance field (metrics plus the border all round), its metrics. */
export type Glyph = { id: number; bitmap: Bitmap; metrics: GlyphMetrics };
export type Rect = { x: number; y: number; w: number; h: number };
/** Where a glyph lies in an atlas: its bitmap at the rect's corner plus the padding. */
export type GlyphPosition = { rect: Rect; metrics: GlyphMetrics };
/** Each font's glyphs in an atlas, by code point. */
export type GlyphPositions = Map<string, Map<number, GlyphPosition>>;

// ---------------------------------------------------------------------------
// Reading a font's range: a `glyphs` message holding one `fontstack`, its
// glyphs each an id, a bitmap and their metrics (fontnik's glyphs.proto).

type RawGlyph = { id: number; bitmap?: Uint8Array; width: number; height: number; left: number; top: number; advance: number };

function readGlyph(tag: number, glyph: RawGlyph, pbf: Pbf) {
  if (tag === 1) glyph.id = pbf.readVarint();
  else if (tag === 2) glyph.bitmap = pbf.readBytes();
  else if (tag === 3) glyph.width = pbf.readVarint();
  else if (tag === 4) glyph.height = pbf.readVarint();
  else if (tag === 5) glyph.left = pbf.readSVarint();
  else if (tag === 6) glyph.top = pbf.readSVarint();
  else if (tag === 7) glyph.advance = pbf.readVarint();
}

function readFontstack(tag: number, glyphs: Glyph[], pbf: Pbf) {
  if (tag !== 3) return;
  const raw = pbf.readMessage<RawGlyph>(readGlyph, { id: 0, width: 0, height: 0, left: 0, top: 0, advance: 0 });
  const width = raw.width + 2 * glyphBorder;
  const height = raw.height + 2 * glyphBorder;
  // A glyph with nothing to draw (a space) comes without a bitmap.
  const data = raw.bitmap ?? new Uint8Array(width * height);
  if (data.length !== width * height) throw new RangeError(`glyph ${raw.id}: ${data.length} bytes for ${width}×${height}`);
  const { id, left, top, advance } = raw;
  glyphs.push({ id, bitmap: { width, height, data }, metrics: { width: raw.width, height: raw.height, left, top, advance } });
}

/** The glyphs of a font's range, as its .pbf holds them. */
export function parseGlyphPbf(data: Uint8Array | ArrayBuffer): Glyph[] {
  return new Pbf(data).readFields((tag, glyphs: Glyph[], pbf) => {
    if (tag === 1) pbf.readMessage(readFontstack, glyphs);
  }, []);
}

/** Glyphs as a font's file holds them, for `parseGlyphPbf` to read. */
export function writeGlyphPbf(glyphs: Iterable<Glyph>): Uint8Array {
  const out = new Pbf();
  out.writeMessage(
    1,
    (all, stack) => {
      for (const glyph of all)
        stack.writeMessage(
          3,
          ({ id, bitmap, metrics }: Glyph, one) => {
            one.writeVarintField(1, id);
            if (bitmap.data.some((value) => value)) one.writeBytesField(2, bitmap.data);
            one.writeVarintField(3, metrics.width);
            one.writeVarintField(4, metrics.height);
            one.writeSVarintField(5, metrics.left);
            one.writeSVarintField(6, metrics.top);
            one.writeVarintField(7, metrics.advance);
          },
          glyph,
        );
    },
    glyphs,
  );
  return out.finish();
}

// ---------------------------------------------------------------------------
// Packing.

/** A glyph's box in an atlas, its bitmap and the padding round it. */
const boxOf = (glyph: Glyph) => ({ x: 0, y: 0, w: glyph.bitmap.width + 2 * atlasPadding, h: glyph.bitmap.height + 2 * atlasPadding });

function copyInto(image: Bitmap, bitmap: Bitmap, x: number, y: number) {
  for (let row = 0; row < bitmap.height; row++)
    image.data.set(bitmap.data.subarray(row * bitmap.width, (row + 1) * bitmap.width), (y + row) * image.width + x);
}

/**
 * Packs boxes into a near-square, tallest first, each into the first free
 * space that takes it, smaller spaces tried before larger: potpack's
 * algorithm (Mapbox's, ISC), which MapLibre's atlas packs with. Sets each
 * box's x and y; returns the size taken.
 */
function potpack(boxes: Rect[]) {
  let area = 0;
  let maxWidth = 0;
  for (const box of boxes) {
    area += box.w * box.h;
    maxWidth = Math.max(maxWidth, box.w);
  }
  boxes.sort((a, b) => b.h - a.h);
  const startWidth = Math.max(Math.ceil(Math.sqrt(area / 0.95)), maxWidth);
  // Free spaces; the first runs on down without end.
  const spaces: Rect[] = [{ x: 0, y: 0, w: startWidth, h: Infinity }];
  let width = 0;
  let height = 0;
  for (const box of boxes) {
    for (let i = spaces.length - 1; i >= 0; i--) {
      const space = spaces[i];
      if (box.w > space.w || box.h > space.h) continue;
      box.x = space.x;
      box.y = space.y;
      height = Math.max(height, box.y + box.h);
      width = Math.max(width, box.x + box.w);
      if (box.w === space.w && box.h === space.h) {
        // The box fills the space.
        const last = spaces.pop()!;
        if (i < spaces.length) spaces[i] = last;
      } else if (box.h === space.h) {
        // As tall as the space: what's left is to its right.
        space.x += box.w;
        space.w -= box.w;
      } else if (box.w === space.w) {
        // As wide: what's left is below it.
        space.y += box.h;
        space.h -= box.h;
      } else {
        // Smaller both ways: a space to its right, as tall as it, and the rest below.
        spaces.push({ x: space.x + box.w, y: space.y, w: space.w - box.w, h: box.h });
        space.y += box.h;
        space.h -= box.h;
      }
      break;
    }
  }
  return { w: width, h: height };
}

/**
 * Every glyph of every font packed at once, into an atlas just big enough,
 * as MapLibre packs a tile's: fonts in order, each font's glyphs by code
 * point, so the same glyphs come out in the same places, pixel for pixel.
 */
export function packGlyphs(fonts: ReadonlyMap<string, ReadonlyMap<number, Glyph>>) {
  const positions: GlyphPositions = new Map();
  const boxes: Rect[] = [];
  const placed: { glyph: Glyph; rect: Rect }[] = [];
  for (const [font, glyphs] of fonts) {
    const own = new Map<number, GlyphPosition>();
    positions.set(font, own);
    for (const id of [...glyphs.keys()].sort((a, b) => a - b)) {
      const glyph = glyphs.get(id)!;
      const rect = boxOf(glyph);
      boxes.push(rect);
      placed.push({ glyph, rect });
      own.set(id, { rect, metrics: glyph.metrics });
    }
  }
  const { w, h } = potpack(boxes);
  const image: Bitmap = { width: w || 1, height: h || 1, data: new Uint8Array((w || 1) * (h || 1)) };
  for (const { glyph, rect } of placed) copyInto(image, glyph.bitmap, rect.x + atlasPadding, rect.y + atlasPadding);
  return { image, positions };
}

/** A bitmap newly in an atlas and where it lies (its top left), to copy into its texture with texSubImage2D. */
export type AtlasUpload = { x: number; y: number; bitmap: Bitmap };

/** A row of an atlas, as tall as the glyph that opened it, filled from the left up to `x`. */
type Shelf = { y: number; h: number; x: number };

/**
 * An atlas of a fixed size that takes glyphs as they're needed: each batch
 * tallest first, each glyph on the shelf (a row as tall as the glyph that
 * opened it) that fits it most closely, or on a new one below. Glyphs in
 * it never move, so quads made earlier stay right, and each batch says
 * which bitmaps are new and where, for the texture to take just those.
 */
export class GlyphAtlas {
  readonly image: Bitmap;
  readonly positions: GlyphPositions = new Map();
  private shelves: Shelf[] = [];
  /** Where the next shelf would open. */
  private bottom = 0;

  constructor(width: number, height: number) {
    this.image = { width, height, data: new Uint8Array(width * height) };
  }

  /** A font's glyphs packed so far, by code point: what shaping reads. */
  font(name: string): ReadonlyMap<number, GlyphPosition> {
    return this.positions.get(name) ?? new Map();
  }

  /**
   * Packs those of a font's glyphs it hasn't yet. Returns the bitmaps added
   * and where, and the code points of any it had no room for.
   */
  add(font: string, glyphs: Iterable<Glyph>) {
    let own = this.positions.get(font);
    if (!own) this.positions.set(font, (own = new Map()));
    const added: AtlasUpload[] = [];
    const full: number[] = [];
    const fresh = new Map<number, Glyph>();
    for (const glyph of glyphs) if (!own.has(glyph.id)) fresh.set(glyph.id, glyph);
    for (const glyph of [...fresh.values()].sort((a, b) => b.bitmap.height - a.bitmap.height)) {
      const rect = this.place(boxOf(glyph));
      if (!rect) {
        full.push(glyph.id);
        continue;
      }
      own.set(glyph.id, { rect, metrics: glyph.metrics });
      const x = rect.x + atlasPadding;
      const y = rect.y + atlasPadding;
      copyInto(this.image, glyph.bitmap, x, y);
      added.push({ x, y, bitmap: glyph.bitmap });
    }
    return { added, full };
  }

  private place(box: Rect): Rect | null {
    let best: Shelf | null = null;
    for (const shelf of this.shelves)
      if (shelf.h >= box.h && shelf.x + box.w <= this.image.width && (!best || shelf.h < best.h)) best = shelf;
    if (!best) {
      if (this.bottom + box.h > this.image.height || box.w > this.image.width) return null;
      best = { y: this.bottom, h: box.h, x: 0 };
      this.shelves.push(best);
      this.bottom += box.h;
    }
    const rect = { x: best.x, y: best.y, w: box.w, h: box.h };
    best.x += box.w;
    return rect;
  }
}
