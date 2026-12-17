/**
 * Labels from a vector tile's features: each one's text, shaped as MapLibre
 * shapes it (../shaping.ts, which follows its code), and laid out at each
 * half zoom step. The bake places them once for the whole region, most
 * important first, each clear of those before it (`placeStep`), so the map
 * draws what's placed; the tile worker lays out every one (`stepLabels`),
 * for the map to place in the view it shows.
 */
import type { Glyph, GlyphPosition } from "../glyphs";
import {
  getAnchorAlignment,
  getGlyphQuads,
  type GlyphQuad,
  oneEm,
  type Shaping,
  type ShapingFont,
  shapeText,
  type SymbolAnchor,
  type TextJustify,
} from "../shaping";
import type { XY } from "./geometry";
import type { CompiledLayer, EvalFeature } from "./style";

/** A tile's size on screen at its own zoom, in pixels (MapLibre's 512). */
export const tileSize = 512;

/** A label as features give it, before shaping. */
export type Candidate = {
  tile: string;
  tileZoom: number;
  tileX: number;
  tileY: number;
  /** The tile's coordinates run from 0 to this. */
  extent: number;
  layer: CompiledLayer;
  /** Placement order within its layer: sort key, then rank, then as it came. */
  sortKey: number;
  rank: number;
  sequence: number;
  text: string;
  stack: string;
  feature: EvalFeature;
  /** A point label's anchor, in tile units. */
  anchor?: XY;
  /** A line label's line, in tile units. */
  line?: XY[];
  // Set once shaped.
  shaping?: Shaping;
  quads?: GlyphQuad[];
  /** Point labels with variable anchors: each anchor and its offset in 24px units. */
  anchors?: { name: SymbolAnchor; offset: [number, number] }[];
};

/** A label placed at a step: where its glyphs go and the box it takes. */
export type Placed = {
  candidate: Candidate;
  /** Where it's anchored, in tile units: a point label's point, a line label's middle. */
  anchor: XY;
  /** Glyph quads: their anchor in tile units and four corners in 24px units from it. */
  glyphs: { anchor: XY; corners: [number, number][]; tex: { x: number; y: number; w: number; h: number } }[];
  /** Its box on screen at this step, from its anchor, in pixels. */
  box: [number, number, number, number];
  /**
   * A point label's other anchors, for the map to move it to where one of
   * its groups or dots covers it: each its shift from the one placed (24px
   * units) and its box from the anchor (pixels at this step).
   */
  others?: { shift: [number, number]; box: [number, number, number, number] }[];
};

const layoutAt = (layer: CompiledLayer, name: string, zoom: number, feature?: EvalFeature) =>
  layer.layout[name].at(zoom, feature);

/** The text a feature is labelled with, as its layer writes it. */
export function labelText(layer: CompiledLayer, zoom: number, feature: EvalFeature) {
  const field = layoutAt(layer, "text-field", zoom, feature) as { toString(): string } | string | undefined;
  let text = field === undefined || field === null ? "" : String(field);
  const transform = layoutAt(layer, "text-transform", zoom, feature);
  if (transform === "uppercase") text = text.toLocaleUpperCase("nb");
  else if (transform === "lowercase") text = text.toLocaleLowerCase("nb");
  return text.trim();
}

export function fontStackOf(layer: CompiledLayer, zoom: number, feature: EvalFeature) {
  return (layoutAt(layer, "text-font", zoom, feature) as string[]).join(",");
}

/** A font's letters as shaping reads them: metrics from the font, places from the atlas. */
export function shapingFont(own: ReadonlyMap<number, Glyph> | undefined, placed: ReadonlyMap<number, GlyphPosition> | undefined): ShapingFont {
  return {
    get: (code) => {
      const glyph = own?.get(code);
      return glyph && { metrics: glyph.metrics, rect: placed?.get(code)?.rect ?? null };
    },
  };
}

/**
 * Shapes a candidate at its tile's zoom, as MapLibre's symbol layout does:
 * a point label with variable anchors centred (the anchor shifts it when
 * placed), any other as its anchor and offset say.
 */
export function shape(candidate: Candidate, font: ShapingFont) {
  const { layer, feature, tileZoom: z } = candidate;
  // Along its line, unless placed at a point of it.
  const line = layoutAt(layer, "symbol-placement", z, feature) !== "point" && !candidate.anchor;
  const spacing = (layoutAt(layer, "text-letter-spacing", z, feature) as number) * oneEm;
  const lineHeight = (layoutAt(layer, "text-line-height", z, feature) as number) * oneEm;
  const maxWidth = line ? Infinity : (layoutAt(layer, "text-max-width", z, feature) as number) * oneEm;
  const variable = layoutAt(layer, "text-variable-anchor-offset", z, feature) as { values: unknown[] } | null | undefined;
  let anchor = layoutAt(layer, "text-anchor", z, feature) as SymbolAnchor;
  let justify: TextJustify | "auto" = line ? "center" : (layoutAt(layer, "text-justify", z, feature) as TextJustify | "auto");
  let offset: [number, number] = [0, 0];
  if (!line && variable?.values?.length) {
    anchor = "center";
    if (justify === "auto") justify = "center";
    const anchors: Candidate["anchors"] = [];
    for (let i = 0; i < variable.values.length; i += 2) {
      const name = variable.values[i] as SymbolAnchor;
      const value = (variable.values[i + 1] as [number, number]).map((t) => t * oneEm) as [number, number];
      // MapLibre's baseline shift for top and bottom anchors.
      if (name.startsWith("top")) value[1] -= 7;
      else if (name.startsWith("bottom")) value[1] += 7;
      anchors.push({ name, offset: value });
    }
    candidate.anchors = anchors;
  } else {
    if (justify === "auto") justify = anchor.includes("left") ? "left" : anchor.includes("right") ? "right" : "center";
    offset = (layoutAt(layer, "text-offset", z, feature) as number[]).map((t) => t * oneEm) as [number, number];
  }
  const shaping = shapeText(candidate.text, font, {
    maxWidth,
    lineHeight,
    anchor,
    justify,
    spacing,
    offset,
  });
  if (!shaping) return false;
  candidate.shaping = shaping;
  candidate.quads = getGlyphQuads(shaping, offset, line);
  return candidate.quads.length > 0;
}

// ---------------------------------------------------------------------------
// Placement.

type Box = [number, number, number, number];

/** Placed boxes, found by the grid cells they cover. */
export class CollisionGrid {
  private cells = new Map<number, Box[]>();
  private size = 128;
  private keys(box: Box) {
    const keys: number[] = [];
    const s = this.size;
    for (let x = Math.floor(box[0] / s); x <= Math.floor(box[2] / s); x++)
      for (let y = Math.floor(box[1] / s); y <= Math.floor(box[3] / s); y++) keys.push(x * 1_000_003 + y);
    return keys;
  }
  free(box: Box) {
    for (const key of this.keys(box))
      for (const other of this.cells.get(key) ?? [])
        if (box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]) return false;
    return true;
  }
  add(box: Box) {
    for (const key of this.keys(box)) {
      const list = this.cells.get(key);
      if (list) list.push(box);
      else this.cells.set(key, [box]);
    }
  }
}

/** Where on the world a tile point lies at a zoom, in pixels. */
export function worldOf(candidate: Candidate, point: XY, zoom: number) {
  const scale = (tileSize * 2 ** (zoom - candidate.tileZoom)) / candidate.extent;
  return { x: (candidate.tileX * candidate.extent + point.x) * scale, y: (candidate.tileY * candidate.extent + point.y) * scale };
}

/** The shaping's box, in 24px units. */
const boundsOf = (shaping: Shaping) => ({ left: shaping.left, right: shaping.right, top: shaping.top, bottom: shaping.bottom });

/**
 * Places a step's labels, most important first: each layer from the top of
 * the style down, within one by sort key, rank and the order they came.
 * A point label with variable anchors tries them in order, the one it had a
 * step before first; a line label runs along its line from its middle.
 */
export function placeStep(candidates: Candidate[], zoom: number, previous: Map<Candidate, string>) {
  const grid = new CollisionGrid();
  const placed: Placed[] = [];
  const chosen = new Map<Candidate, string>();
  for (const candidate of ordered(candidates)) {
    const { layer, feature, shaping, quads } = candidate;
    if (!shaping || !quads) continue;
    if (zoom < layer.minzoom || zoom >= layer.maxzoom) continue;
    const size = layer.layout["text-size"].at(zoom, feature) as number;
    const scale = size / oneEm;
    const padding = layer.layout["text-padding"].at(zoom, feature) as number;
    if (candidate.anchor) {
      const at = worldOf(candidate, candidate.anchor, zoom);
      const before = previous.get(candidate);
      const shapes = pointOptions(candidate, zoom, before);
      for (const option of shapes) {
        const { box } = option;
        const onWorld: Box = [at.x + box[0], at.y + box[1], at.x + box[2], at.y + box[3]];
        if (!grid.free(onWorld)) continue;
        grid.add(onWorld);
        if (option.name) chosen.set(candidate, option.name);
        placed.push(pointPlaced(candidate, option, shapes, scale));
        break;
      }
    } else if (candidate.line) {
      const along = placeAlongLine(candidate, zoom, scale, padding);
      if (!along) continue;
      const boxes = along.boxes.map((box) => box);
      if (!boxes.every((box) => grid.free(box))) continue;
      for (const box of boxes) grid.add(box);
      placed.push({ candidate, anchor: along.anchor, box: along.box, glyphs: along.glyphs });
    }
  }
  return { placed, chosen };
}

/** A point label's anchor at a step: its shift (MapLibre's calculateVariableLayoutShift) and its box from its point, in pixels. */
type PointOption = { name: SymbolAnchor | ""; shiftX: number; shiftY: number; box: Box };

/**
 * A point label's anchors at a step, the one it had a step before (`before`)
 * first: each one's shift and box.
 */
function pointOptions(candidate: Candidate, zoom: number, before?: string): PointOption[] {
  const { layer, feature, shaping } = candidate;
  const scale = (layer.layout["text-size"].at(zoom, feature) as number) / oneEm;
  const padding = layer.layout["text-padding"].at(zoom, feature) as number;
  const bounds = boundsOf(shaping!);
  // MapLibre shifts a label to its anchor by its size as laid out (the
  // tile's zoom plus one), whatever size it's drawn at.
  const boxScale = (layer.layout["text-size"].at(candidate.tileZoom + 1, feature) as number) / oneEm;
  const width = (bounds.right - bounds.left) * boxScale;
  const height = (bounds.bottom - bounds.top) * boxScale;
  const options: { name: SymbolAnchor | ""; offset: [number, number] }[] = candidate.anchors ?? [{ name: "", offset: [0, 0] }];
  const tries = before ? [...options.filter((o) => o.name === before), ...options.filter((o) => o.name !== before)] : options;
  return tries.map((option) => {
    let shiftX = 0;
    let shiftY = 0;
    if (option.name) {
      const { horizontalAlign, verticalAlign } = getAnchorAlignment(option.name);
      shiftX = -(horizontalAlign - 0.5) * width + option.offset[0] * boxScale;
      shiftY = -(verticalAlign - 0.5) * height + option.offset[1] * boxScale;
    }
    const box: Box = [
      bounds.left * scale + shiftX - padding,
      bounds.top * scale + shiftY - padding,
      bounds.right * scale + shiftX + padding,
      bounds.bottom * scale + shiftY + padding,
    ];
    return { name: option.name, shiftX, shiftY, box };
  });
}

/** A point label at one of its anchors, its others kept for the map to move it to. */
function pointPlaced(candidate: Candidate, option: PointOption, all: PointOption[], scale: number): Placed {
  const shift: [number, number] = [option.shiftX / scale, option.shiftY / scale];
  const others = all
    .filter((other) => other !== option)
    .map((other) => ({
      shift: [(other.shiftX - option.shiftX) / scale, (other.shiftY - option.shiftY) / scale] as [number, number],
      box: other.box,
    }));
  return {
    candidate,
    anchor: candidate.anchor!,
    box: option.box,
    ...(others.length && { others }),
    glyphs: candidate.quads!.map((quad) => ({
      anchor: candidate.anchor!,
      tex: quad.tex,
      corners: [quad.tl, quad.tr, quad.bl, quad.br].map((p) => [p.x + shift[0], p.y + shift[1]] as [number, number]),
    })),
  };
}

/**
 * Every label laid out at a step, unplaced, most important first, for the
 * map to place in the view it shows: a point label at its first anchor with
 * its others, a line label along its line, held rigid from its middle (its
 * glyphs' places on the line in pixels from there, so it stays together as
 * the map zooms between steps).
 */
export function stepLabels(candidates: Candidate[], zoom: number): Placed[] {
  const out: Placed[] = [];
  for (const candidate of ordered(candidates)) {
    const { layer, feature, shaping, quads } = candidate;
    if (!shaping || !quads) continue;
    if (zoom < layer.minzoom || zoom >= layer.maxzoom) continue;
    const scale = (layer.layout["text-size"].at(zoom, feature) as number) / oneEm;
    if (candidate.anchor) {
      const options = pointOptions(candidate, zoom);
      out.push(pointPlaced(candidate, options[0], options, scale));
    } else if (candidate.line) {
      const padding = layer.layout["text-padding"].at(zoom, feature) as number;
      const along = placeAlongLine(candidate, zoom, scale, padding);
      if (!along) continue;
      // Tile units per pixel at this step, and each glyph's place from the
      // middle in the glyphs' own units (24px, scaled by the text's size).
      const units = candidate.extent / (tileSize * 2 ** (zoom - candidate.tileZoom));
      out.push({
        candidate,
        anchor: along.anchor,
        box: along.box,
        glyphs: along.glyphs.map((glyph) => {
          const dx = (glyph.anchor.x - along.anchor.x) / units / scale;
          const dy = (glyph.anchor.y - along.anchor.y) / units / scale;
          return { anchor: along.anchor, tex: glyph.tex, corners: glyph.corners.map(([x, y]) => [x + dx, y + dy] as [number, number]) };
        }),
      });
    }
  }
  return out;
}

/** Most important first: each layer from the top of the style down, within one by sort key, rank and the order they came. */
const ordered = (candidates: Candidate[]) =>
  [...candidates].sort((a, b) => b.layer.index - a.layer.index || a.sortKey - b.sortKey || a.rank - b.rank || a.sequence - b.sequence);

/**
 * A line label at a step: its glyphs along the line from where it's
 * anchored (the middle of the line, where its text fits), each turned to
 * the line under it, upright; none if it doesn't fit or bends too sharply.
 */
function placeAlongLine(candidate: Candidate, zoom: number, scale: number, padding: number) {
  const { shaping, quads, layer, feature } = candidate;
  let line = candidate.line!;
  if (!shaping || !quads || line.length < 2) return null;
  // Tile units per screen pixel at this step.
  const units = candidate.extent / (tileSize * 2 ** (zoom - candidate.tileZoom));
  const lengths: number[] = [0];
  for (let i = 1; i < line.length; i++)
    lengths.push(lengths[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y));
  const total = lengths[lengths.length - 1];
  const textLength = (shaping.right - shaping.left) * scale * units;
  if (textLength > total) return null;
  // Read left to right: a line running leftwards is read from its end.
  const first = line[0];
  const last = line[line.length - 1];
  if (last.x < first.x) {
    line = [...line].reverse();
    for (let i = 1; i < line.length; i++) lengths[i] = lengths[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
  }
  const pointAt = (distance: number) => {
    let i = 1;
    while (i < line.length - 1 && lengths[i] < distance) i++;
    const a = line[i - 1];
    const b = line[i];
    const span = lengths[i] - lengths[i - 1] || 1;
    const t = Math.max(0, Math.min(1, (distance - lengths[i - 1]) / span));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  const middle = total / 2;
  const maxAngle = ((layer.layout["text-max-angle"].at(zoom, feature) as number) * Math.PI) / 180;
  const glyphs: Placed["glyphs"] = [];
  const boxes: Box[] = [];
  let previousAngle: number | null = null;
  const anchorWorld = worldOf(candidate, pointAt(middle), zoom);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const quad of quads) {
    const along = middle + quad.glyphOffset[0] * scale * units;
    const at = pointAt(along);
    if (previousAngle !== null) {
      let turn = Math.abs(at.angle - previousAngle);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      if (turn > maxAngle) return null;
    }
    previousAngle = at.angle;
    const cos = Math.cos(at.angle);
    const sin = Math.sin(at.angle);
    const corners = [quad.tl, quad.tr, quad.bl, quad.br].map((p) => {
      const y = p.y + quad.glyphOffset[1];
      return [p.x * cos - y * sin, p.x * sin + y * cos] as [number, number];
    });
    glyphs.push({ anchor: { x: Math.round(at.x), y: Math.round(at.y) }, tex: quad.tex, corners });
    // The glyph's box on the world, at this step's size.
    const world = worldOf(candidate, at, zoom);
    const xs = corners.map((c) => c[0] * scale);
    const ys = corners.map((c) => c[1] * scale);
    const box: Box = [
      world.x + Math.min(...xs) - padding,
      world.y + Math.min(...ys) - padding,
      world.x + Math.max(...xs) + padding,
      world.y + Math.max(...ys) + padding,
    ];
    boxes.push(box);
    minX = Math.min(minX, box[0] - anchorWorld.x);
    minY = Math.min(minY, box[1] - anchorWorld.y);
    maxX = Math.max(maxX, box[2] - anchorWorld.x);
    maxY = Math.max(maxY, box[3] - anchorWorld.y);
  }
  const mid = pointAt(middle);
  return { glyphs, boxes, box: [minX, minY, maxX, maxY] as Box, anchor: { x: Math.round(mid.x), y: Math.round(mid.y) } };
}

