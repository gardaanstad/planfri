/**
 * Text shaping for labels: a label's letters laid out in lines, broken,
 * justified and aligned to its anchor, and the quads that draw each letter
 * from the glyph atlas (glyphs.ts). It follows MapLibre's own shaping step
 * for step (src/symbol/shaping.ts, tagged_string.ts and quads.ts, version
 * 5), so labels come out as MapLibre lays them out, to the same numbers:
 * the bake was checked against it label by label.
 *
 * Only what labels here need: horizontal text in one font at one size,
 * unrotated, one glyph a code point. Left out: vertical writing (and the
 * punctuation it turns upright), right-to-left text (MapLibre's bidi
 * plugin: Arabic or Hebrew would come out in the order it's stored),
 * shaping complex scripts (MapLibre doesn't either, without that plugin),
 * images in text, and formatted text (sections with their own font, scale
 * or vertical alignment), and with them the text size MapLibre's shaping
 * takes, which only sizes images. Latin, Cyrillic, Greek and Sámi letters
 * lay out as MapLibre lays them out; so do CJK, broken between ideographs.
 *
 * Lengths are in layout units, pixels at 24px text (`oneEm`), scaled to a
 * label's size when it's drawn.
 */
import { atlasPadding, glyphBorder, type GlyphMetrics, type Rect } from "./glyphs";

/** Layout units to the em: glyphs are laid out at 24px. */
export const oneEm = 24;
/** A line's glyphs from its top: MapLibre's baseline offset, which centres 24px glyphs on the line. */
const baselineOffset = -17;
/** The glyph's border and the atlas's padding round it: how far a quad reaches beyond the glyph's metrics. */
const rectBuffer = glyphBorder + atlasPadding;

export type SymbolAnchor =
  | "center"
  | "left"
  | "right"
  | "top"
  | "bottom"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";
export type TextJustify = "left" | "center" | "right";

/** A letter as shaping reads it: its metrics, and where its bitmap lies in the atlas (none: it takes its room but draws nothing). */
export type ShapingGlyph = { metrics: GlyphMetrics; rect: Rect | null };
/** A font's letters by code point; a Map of an atlas's positions is one. One it lacks is left out, taking no room. */
export type ShapingFont = { get(code: number): ShapingGlyph | undefined };

/** A letter placed, from the anchor in layout units: where its advance starts (x) and its line (y), which its metrics place its bitmap from. */
export type PositionedGlyph = { code: number; x: number; y: number; metrics: GlyphMetrics; rect: Rect | null };

/** A label laid out: its lines (an empty one for a blank line) and its box from the anchor, offset included. */
export type Shaping = { lines: PositionedGlyph[][]; top: number; bottom: number; left: number; right: number };

export type ShapeOptions = {
  /** The width lines are broken to (text-max-width), in layout units; Infinity breaks only at newlines. */
  maxWidth: number;
  lineHeight: number;
  /** The point of its box the label hangs from. */
  anchor: SymbolAnchor;
  justify: TextJustify;
  /** Added after each letter (text-letter-spacing), in layout units. */
  spacing: number;
  /** The box's shift from the anchor (text-offset), in layout units. Glyphs aren't moved: their quads take it. */
  offset: readonly [number, number];
};

/** Where an anchor puts the box: the fraction of its width left of the anchor, and of its height above it. */
export function getAnchorAlignment(anchor: SymbolAnchor) {
  let horizontalAlign = 0.5;
  let verticalAlign = 0.5;
  if (anchor === "right" || anchor === "top-right" || anchor === "bottom-right") horizontalAlign = 1;
  else if (anchor === "left" || anchor === "top-left" || anchor === "bottom-left") horizontalAlign = 0;
  if (anchor === "bottom" || anchor === "bottom-right" || anchor === "bottom-left") verticalAlign = 1;
  else if (anchor === "top" || anchor === "top-right" || anchor === "top-left") verticalAlign = 0;
  return { horizontalAlign, verticalAlign };
}

// ---------------------------------------------------------------------------
// Line breaking: where a label's text is broken to make lines of about even
// width, the least bad of the ways it could be (MapLibre's tagged_string.ts).

/** Letters a line may break after: spaces, hyphens and dashes, slashes, and the like. */
const breakAfter = new Set([0x0a, 0x20, 0x26, 0x29, 0x2b, 0x2d, 0x2f, 0xad, 0xb7, 0x200b, 0x2010, 0x2013, 0x2027]);
/** Letters a line may break before: an opening parenthesis. */
const breakBefore = new Set([0x28]);

/**
 * Code points a line may break between without a space: CJK, kana, Yi and
 * the like (MapLibre's list, from Unicode's line breaking classes), in order.
 */
const ideographic = [
  [0x2ea, 0x2eb], [0x2e80, 0x2fdf], [0x2ff0, 0x303f], [0x3041, 0x3096], [0x309d, 0x309f], [0x30a1, 0x30fa],
  [0x30fd, 0x30ff], [0x3105, 0x312f], [0x31a0, 0x4dbf], [0x4e00, 0xa48c], [0xa490, 0xa4c6], [0xf900, 0xfa6d],
  [0xfa70, 0xfad9], [0xfe10, 0xfe1f], [0xfe30, 0xfe4f], [0xff00, 0xffef], [0x16fe0, 0x18cd5], [0x18cff, 0x18d1e],
  [0x18d80, 0x18df2], [0x1aff0, 0x1b2fb], [0x1f200, 0x1f2ff], [0x20000, 0x2a6df], [0x2a700, 0x2b81d], [0x2b820, 0x2cead],
  [0x2ceb0, 0x2ebe0], [0x2ebf0, 0x2ee5d], [0x2f800, 0x2fa1d], [0x30000, 0x3134a], [0x31350, 0x33479],
];

function allowsIdeographicBreaking(code: number) {
  for (const [start, end] of ideographic) {
    if (code < start) return false;
    if (code <= end) return true;
  }
  return false;
}

const isWhitespace = (code: number) => /\s/u.test(String.fromCodePoint(code));

/** A letter's advance with the spacing after it; nothing for one the font lacks. */
function advanceOf(font: ShapingFont, code: number, spacing: number) {
  const glyph = font.get(code);
  return glyph ? glyph.metrics.advance + spacing : 0;
}

/** A way to break: at a letter, after the best way to break before it, and how bad the lines up to it are. */
type Break = { index: number; x: number; prior: Break | null; badness: number };

function badnessOf(lineWidth: number, targetWidth: number, penalty: number, isLast: boolean) {
  const raggedness = Math.pow(lineWidth - targetWidth, 2);
  // A last line shorter than the others is better than a longer one.
  if (isLast) return lineWidth < targetWidth ? raggedness / 2 : raggedness * 2;
  return raggedness + Math.abs(penalty) * penalty;
}

function penaltyOf(code: number, next: number, penalizableIdeographicBreak: boolean) {
  let penalty = 0;
  // A newline always breaks.
  if (code === 0x0a) penalty -= 10000;
  // Breaks between ideographs are worse than at spaces, where text has (zero-width) spaces for them.
  if (penalizableIdeographicBreak) penalty += 150;
  // An opening parenthesis ending a line, or a closing one starting one.
  if (code === 0x28 || code === 0xff08) penalty += 50;
  if (next === 0x29 || next === 0xff09) penalty += 50;
  return penalty;
}

function evaluateBreak(index: number, x: number, targetWidth: number, breaks: Break[], penalty: number, isLast: boolean): Break {
  // Lines longer than the target stay possible: text without a break in it has to be.
  let prior: Break | null = null;
  let badness = badnessOf(x, targetWidth, penalty, isLast);
  for (const before of breaks) {
    const withBefore = badnessOf(x - before.x, targetWidth, penalty, isLast) + before.badness;
    if (withBefore <= badness) {
      prior = before;
      badness = withBefore;
    }
  }
  return { index, x, prior, badness };
}

/** Where to break a label's text: the indices (in code points) its lines end at. */
function lineBreaks(codes: number[], font: ShapingFont, spacing: number, maxWidth: number) {
  let totalWidth = 0;
  for (const code of codes) totalWidth += advanceOf(font, code, spacing);
  const targetWidth = totalWidth / Math.max(1, Math.ceil(totalWidth / maxWidth));
  const zeroWidthSpaces = codes.includes(0x200b);
  const breaks: Break[] = [];
  let x = 0;
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    if (!isWhitespace(code)) x += advanceOf(font, code, spacing);
    if (i + 1 >= codes.length) continue;
    const ideographicBreak = allowsIdeographicBreaking(code);
    const next = codes[i + 1];
    if (breakAfter.has(code) || ideographicBreak || (i + 2 < codes.length && breakBefore.has(next)))
      breaks.push(evaluateBreak(i + 1, x, targetWidth, breaks, penaltyOf(code, next, ideographicBreak && zeroWidthSpaces), false));
  }
  const ends: number[] = [];
  for (let at: Break | null = evaluateBreak(codes.length, x, targetWidth, breaks, 0, true); at; at = at.prior) ends.unshift(at.index);
  return ends;
}

/** A line without the whitespace it starts or ends with. */
function trim(codes: number[]) {
  let start = 0;
  let end = codes.length;
  while (start < end && isWhitespace(codes[start])) start++;
  while (end > start && isWhitespace(codes[end - 1])) end--;
  return codes.slice(start, end);
}

// ---------------------------------------------------------------------------
// Shaping.

/**
 * A label's text laid out: broken into lines (at newlines, and where lines
 * would be wider than `maxWidth`), each line justified, the block aligned to
 * its anchor. Null when none of its letters are in the font.
 */
export function shapeText(text: string, font: ShapingFont, options: ShapeOptions): Shaping | null {
  const { maxWidth, lineHeight, anchor, spacing, offset } = options;
  const codes = Array.from(text, (char) => char.codePointAt(0)!);
  const lines: PositionedGlyph[][] = [];
  const justify = options.justify === "right" ? 1 : options.justify === "left" ? 0 : 0.5;
  let x = 0;
  let y = 0;
  let maxLineLength = 0;
  let maxLineHeight = 0;
  let start = 0;
  for (const end of lineBreaks(codes, font, spacing, maxWidth)) {
    const line = trim(codes.slice(start, end));
    start = end;
    const glyphs: PositionedGlyph[] = [];
    lines.push(glyphs);
    if (!line.length) {
      // A blank line still takes its height.
      y += lineHeight;
      continue;
    }
    for (const code of line) {
      const glyph = font.get(code);
      if (!glyph) continue;
      glyphs.push({ code, x, y: y + baselineOffset, metrics: glyph.metrics, rect: glyph.rect });
      x += glyph.metrics.advance + spacing;
    }
    if (glyphs.length) {
      maxLineLength = Math.max(x - spacing, maxLineLength);
      justifyLine(glyphs, justify);
    }
    x = 0;
    y += lineHeight;
    maxLineHeight = Math.max(lineHeight, maxLineHeight);
  }
  if (lines.every((line) => !line.length)) return null;

  // The block aligned to the anchor: justified lines start at 0 (left), end
  // there (right) or centre on it; the anchor takes them from there.
  const { horizontalAlign, verticalAlign } = getAnchorAlignment(anchor);
  const shiftX = (justify - horizontalAlign) * maxLineLength;
  const shiftY =
    maxLineHeight !== lineHeight
      ? -y * verticalAlign - baselineOffset
      : -verticalAlign * lines.length * lineHeight + 0.5 * lineHeight;
  for (const line of lines)
    for (const glyph of line) {
      glyph.x += shiftX;
      glyph.y += shiftY;
    }
  const top = offset[1] + -verticalAlign * y;
  const left = offset[0] + -horizontalAlign * maxLineLength;
  return { lines, top, bottom: top + y, left, right: left + maxLineLength };
}

/** Moves a line's glyphs from starting at 0 to ending there (1) or centring on it (0.5). */
function justifyLine(glyphs: PositionedGlyph[], justify: number) {
  if (justify === 0) return;
  const last = glyphs[glyphs.length - 1];
  const indent = (last.x + last.metrics.advance) * justify;
  for (const glyph of glyphs) glyph.x -= indent;
}

// ---------------------------------------------------------------------------
// Quads.

export type Point = { x: number; y: number };

/**
 * A glyph's quad: its corners in layout units and the atlas rect it's
 * drawn from. A point label's corners are from its anchor; a line label's
 * from the glyph's own place on the line, which is `glyphOffset` along it
 * (x) and across it (y) from the label's anchor.
 */
export type GlyphQuad = { tl: Point; tr: Point; bl: Point; br: Point; tex: Rect; glyphOffset: [number, number] };

/**
 * The quads that draw a shaped label, one a glyph drawn (not those without
 * a rect, such as spaces outside the atlas). `offset` is the text's offset
 * (text-offset, layout units): point labels' quads take it, line labels'
 * don't (it's the line's to apply).
 */
export function getGlyphQuads(shaping: Shaping, offset: readonly [number, number], alongLine: boolean): GlyphQuad[] {
  const quads: GlyphQuad[] = [];
  for (const line of shaping.lines)
    for (const glyph of line) {
      const { rect, metrics } = glyph;
      if (!rect) continue;
      const halfAdvance = metrics.advance / 2;
      const glyphOffset: [number, number] = alongLine ? [glyph.x + halfAdvance, glyph.y] : [0, 0];
      const builtIn = alongLine ? [0, 0] : [glyph.x + halfAdvance + offset[0], glyph.y + offset[1]];
      const x1 = metrics.left - rectBuffer - halfAdvance + builtIn[0];
      const y1 = -metrics.top - rectBuffer + builtIn[1];
      const x2 = x1 + rect.w;
      const y2 = y1 + rect.h;
      quads.push({
        tl: { x: x1, y: y1 },
        tr: { x: x2, y: y1 },
        bl: { x: x1, y: y2 },
        br: { x: x2, y: y2 },
        tex: rect,
        glyphOffset,
      });
    }
  return quads;
}
