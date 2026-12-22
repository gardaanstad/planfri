/**
 * Labels from a vector tile's features: each one's text, shaped as MapLibre
 * shapes it (../shaping.ts, which follows its code), and laid out at each
 * half zoom step. The bake places them once for the whole region, most
 * important first, each clear of those before it (`placeStep`), so the map
 * draws what's placed; the tile worker lays out every one (`stepLabels`),
 * for the map to place in the view it shows.
 */
import { type Box, BoxGrid } from "../boxes";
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
  /** Where along it a street's name stands close in (`alongStreets`), in tile units from its start; its middle otherwise. */
  at?: number;
  // Set once shaped.
  shaping?: Shaping;
  quads?: GlyphQuad[];
  /** Point labels with variable anchors: each anchor and its offset in 24px units. */
  anchors?: { name: SymbolAnchor; offset: [number, number] }[];
};

/** Where a letter lies in the atlas. */
type Tex = GlyphQuad["tex"];

/** A label placed at a step: where its letters go and the box it takes. */
export type Placed = {
  candidate: Candidate;
  /** Where it's anchored, in tile units: a point label's point, a line label's middle. */
  anchor: XY;
  /** A point label's letters lie as they were shaped, moved this far to its anchor (24px units). */
  shift?: [number, number];
  /** A line label's, each at a point of its own (tile units), its corners from there (24px units, x and y in turn). */
  letters?: { anchor: XY; corners: number[]; tex: Tex }[];
  /** Its box on screen at this step, from its anchor, in pixels. */
  box: [number, number, number, number];
  /**
   * A point label's other anchors, for the map to move it to where one of
   * its groups or dots covers it: each its shift from the one placed (24px
   * units) and its box from the anchor (pixels at this step).
   */
  others?: { shift: [number, number]; box: [number, number, number, number] }[];
  /**
   * A street's name close in, by the boxes its letters take along the
   * street rather than the one round them all, which on a slanting street
   * takes in the blocks beside it: half their side, then their middles
   * from the anchor, x and y in turn, in whole pixels.
   */
  chain?: number[];
};

/** A placed label's letters, each one's anchor and corners (24px units times `scale`, rounded). */
export function eachLetter(
  { candidate, anchor, shift, letters }: Placed,
  scale: number,
  letter: (ax: number, ay: number, x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, tex: Tex) => void,
) {
  const r = (value: number) => Math.round(value * scale);
  if (letters) for (const { anchor: at, corners: c, tex } of letters) letter(at.x, at.y, r(c[0]), r(c[1]), r(c[2]), r(c[3]), r(c[4]), r(c[5]), r(c[6]), r(c[7]), tex);
  else if (shift) {
    const [dx, dy] = shift;
    for (const { tl, tr, bl, br, tex } of candidate.quads!)
      letter(anchor.x, anchor.y, r(tl.x + dx), r(tl.y + dy), r(tr.x + dx), r(tr.y + dy), r(bl.x + dx), r(bl.y + dy), r(br.x + dx), r(br.y + dy), tex);
  }
}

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

/** Where on the world a tile point lies at a zoom, in pixels. */
export function worldOf(candidate: Candidate, point: XY, zoom: number) {
  const scale = (tileSize * 2 ** (zoom - candidate.tileZoom)) / candidate.extent;
  return { x: (candidate.tileX * candidate.extent + point.x) * scale, y: (candidate.tileY * candidate.extent + point.y) * scale };
}

/**
 * Places a step's labels, most important first: each layer from the top of
 * the style down, within one by sort key, rank and the order they came.
 * A point label with variable anchors tries them in order, the one it had a
 * step before first; a line label runs along its line from its middle.
 */
export function placeStep(candidates: Candidate[], zoom: number, previous: Map<Candidate, string>) {
  const grid = new BoxGrid();
  const placed: Placed[] = [];
  const chosen = new Map<Candidate, string>();
  for (const candidate of ordered(candidates)) {
    const { layer, feature, shaping, quads } = candidate;
    if (!shaping || !quads) continue;
    if (zoom < layer.minzoom || zoom >= layer.maxzoom) continue;
    const scale = (layer.layout["text-size"].at(zoom, feature) as number) / oneEm;
    if (candidate.anchor) {
      const at = worldOf(candidate, candidate.anchor, zoom);
      const shapes = pointOptions(candidate, zoom, previous.get(candidate));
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
      const along = placeAlongLine(candidate, zoom, scale);
      if (!along?.boxes.every((box) => grid.free(box))) continue;
      for (const box of along.boxes) grid.add(box);
      placed.push({ candidate, anchor: along.anchor, box: along.box, letters: along.letters });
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
  const { layer, feature } = candidate;
  /** Its box, in 24px units. */
  const bounds = candidate.shaping!;
  const scale = (layer.layout["text-size"].at(zoom, feature) as number) / oneEm;
  const padding = layer.layout["text-padding"].at(zoom, feature) as number;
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
    shift,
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
      if (candidate.at !== undefined && !standsAt(candidate, zoom)) continue;
      const along = placeAlongLine(candidate, zoom, scale, true);
      if (!along) continue;
      // Tile units per pixel at this step, and each glyph's place from the
      // middle in the glyphs' own units (24px, scaled by the text's size).
      const units = candidate.extent / (tileSize * 2 ** (zoom - candidate.tileZoom));
      out.push({
        candidate,
        anchor: along.anchor,
        box: along.box,
        ...(candidate.at !== undefined && { chain: chainOf(along, units, (oneEm * scale) / 2 + padding) }),
        letters: along.letters.map((letter) => {
          const dx = (letter.at.x - along.anchor.x) / units / scale;
          const dy = (letter.at.y - along.anchor.y) / units / scale;
          return { anchor: along.anchor, tex: letter.tex, corners: letter.corners.map((value, i) => value + (i % 2 ? dy : dx)) };
        }),
      });
    }
  }
  return out;
}

/** The boxes of side `2 * half` that cover a name's letters, one after another along the street. */
function chainOf({ letters, anchor }: NonNullable<ReturnType<typeof placeAlongLine>>, units: number, half: number) {
  const chain = [Math.ceil(half)];
  let last: XY | null = null;
  for (const [i, { at }] of letters.entries()) {
    const point = { x: (at.x - anchor.x) / units, y: (at.y - anchor.y) / units };
    if (last && i < letters.length - 1 && Math.hypot(point.x - last.x, point.y - last.y) < half * 1.5) continue;
    chain.push(Math.round(point.x), Math.round(point.y));
    last = point;
  }
  return chain;
}

// ---------------------------------------------------------------------------
// Streets' names close in: again and again along each, so one is in sight
// wherever the map is on it.

/** The step from which they're repeated (MapLibre's zoom; the app's 16.5), and the steps that lay them out anew, a zoom apart. */
export const repeatedFrom = 15.5;
export const repeatedSteps = [repeatedFrom, repeatedFrom + 1, repeatedFrom + 2];
/** How far apart on screen they stand at a step; twice that as the next takes over. */
const repeatGap = 330;
/** The same name nowhere nearer than this, in pixels at a step: of two halves of a street, or two of its ways. */
export const sameNameGap = 260;
/** How many places are tried in each gap, step by step: one between two stands where those are taken, or on a zebra, of which further out a gap has several. */
const placesPerGap = [4, 4, 2];
const finest = repeatedSteps.length - 1;
/** The most a street turns where two of its ways are read as one, in radians. */
const straightOn = Math.PI / 3;

const pixelUnits = (extent: number, tileZoom: number, zoom: number) => extent / (tileSize * 2 ** (zoom - tileZoom));
/** How far apart the places are that a step (by its number) tries, in tile units: the finest's, or some of them. */
const placeGap = (extent: number, tileZoom: number, step: number) => (repeatGap / placesPerGap[step]) * pixelUnits(extent, tileZoom, repeatedSteps[step]);

/** Whether one of a street's names is among those tried at a step. */
function standsAt({ at, line, extent, tileZoom }: Candidate, zoom: number) {
  const step = repeatedSteps.findLastIndex((step) => step <= zoom + 1e-6);
  if (step < 0) return false;
  const off = (at! - lengthOf(line!) / 2) / placeGap(extent, tileZoom, step);
  return Math.abs(off - Math.round(off)) < 1e-3;
}

const lengthOf = (line: readonly XY[]) => line.reduce((sum, point, i) => (i ? sum + Math.hypot(point.x - line[i - 1].x, point.y - line[i - 1].y) : 0), 0);

/** Lines that carry on where another ends, one after the other as one, nearly straight on: a street is many ways. */
function joined(lines: readonly XY[][]): XY[][] {
  const key = ({ x, y }: XY) => `${x},${y}`;
  const left = new Set(lines);
  const ends = new Map<string, XY[][]>();
  for (const line of lines) for (const end of [line[0], line[line.length - 1]]) ends.set(key(end), [...(ends.get(key(end)) ?? []), line]);
  const heading = (a: XY, b: XY) => Math.atan2(b.y - a.y, b.x - a.x);
  /** A line with those past its end put on. */
  const onward = (line: XY[]) => {
    for (;;) {
      const end = line[line.length - 1];
      const ahead = heading(line[line.length - 2], end);
      let next: { of: XY[]; line: XY[]; turn: number } | undefined;
      for (const of of ends.get(key(end)) ?? []) {
        if (!left.has(of)) continue;
        const from = key(of[0]) === key(end) ? of : [...of].reverse();
        const turned = Math.abs(heading(from[0], from[1]) - ahead);
        const turn = Math.min(turned, 2 * Math.PI - turned);
        if (turn < straightOn && (!next || turn < next.turn)) next = { of, line: from, turn };
      }
      if (!next) return line;
      left.delete(next.of);
      line = [...line, ...next.line.slice(1)];
    }
  };
  const out: XY[][] = [];
  for (const line of lines) {
    if (!left.delete(line)) continue;
    out.push(onward(onward(line).reverse()));
  }
  return out;
}

/**
 * Streets' names for the steps close in, from their candidates once
 * shaped: each street's middle first, then to both sides of it. Each step's
 * places are the next one's too, so a name stays where it is as the map
 * nears it and others come in between.
 */
export function alongStreets(names: readonly Candidate[]): Candidate[] {
  const streets = new Map<string, Candidate[]>();
  for (const name of names) streets.set(`${name.text}|${name.stack}`, [...(streets.get(`${name.text}|${name.stack}`) ?? []), name]);
  return [...streets.values()].flatMap((ways) => {
    const [first] = ways;
    const { extent, tileZoom } = first;
    const gap = placeGap(extent, tileZoom, finest);
    return joined(ways.map((way) => way.line!)).flatMap((line) => {
      const middle = lengthOf(line) / 2;
      const places: Candidate[] = [];
      for (let k = -Math.floor(middle / gap); k * gap <= middle; k++) {
        const at = middle + k * gap;
        const point = pointAlong(line, at);
        // One tile's alone, over its edge.
        if (point.x < 0 || point.y < 0 || point.x >= extent || point.y >= extent) continue;
        // The middle, then those of the furthest step out, and so on in.
        let rank = 0;
        for (let n = placesPerGap[finest] * 2 ** finest; k % n !== 0; n /= 2) rank++;
        places.push({ ...first, line, at, rank: k ? rank + 1 : 0 });
      }
      return places;
    });
  });
}

/** The most a name turns from any of its letters to another, in radians. */
const sharpest = Math.PI / 4;
/** How far a line's direction swings along a stretch of it, bends less than a couple of units long aside. */
function bendAcross(line: readonly XY[], lengths: readonly number[], from: number, to: number) {
  let [least, most, before, turned] = [0, 0, NaN, 0];
  for (let i = 1; i < line.length; i++) {
    if (lengths[i] <= from || lengths[i - 1] >= to || lengths[i] - lengths[i - 1] < 2) continue;
    const heading = Math.atan2(line[i].y - line[i - 1].y, line[i].x - line[i - 1].x);
    if (!Number.isNaN(before)) turned += Math.atan2(Math.sin(heading - before), Math.cos(heading - before));
    before = heading;
    least = Math.min(least, turned);
    most = Math.max(most, turned);
  }
  return most - least;
}

function pointAlong(line: readonly XY[], at: number): XY {
  let from = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    if (from + span >= at || i === line.length - 1) {
      const share = span ? Math.min(1, (at - from) / span) : 0;
      return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share };
    }
    from += span;
  }
  return line[0];
}

/** Most important first: each layer from the top of the style down, within one by sort key, rank and the order they came. */
const ordered = (candidates: Candidate[]) =>
  [...candidates].sort((a, b) => b.layer.index - a.layer.index || a.sortKey - b.sortKey || a.rank - b.rank || a.sequence - b.sequence);

/**
 * A line label at a step: its glyphs along the line from where it's
 * anchored (the middle of the line, or `at`, where its text fits), each turned to
 * the line under it, upright; none if it doesn't fit or bends too sharply.
 * `spanned`: turned to the line under it and the letters beside it, not at
 * its middle alone, where a street drawn as many ways may have a kink a few
 * centimetres long that sets one letter askew.
 */
function placeAlongLine(candidate: Candidate, zoom: number, scale: number, spanned = false) {
  const { shaping, quads, layer, feature } = candidate;
  let line = candidate.line!;
  if (!shaping || !quads || line.length < 2) return null;
  const padding = layer.layout["text-padding"].at(zoom, feature) as number;
  // Tile units per screen pixel at this step.
  const units = candidate.extent / (tileSize * 2 ** (zoom - candidate.tileZoom));
  const lengths: number[] = [0];
  for (let i = 1; i < line.length; i++)
    lengths.push(lengths[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y));
  const total = lengths[lengths.length - 1];
  const textLength = (shaping.right - shaping.left) * scale * units;
  let middle = candidate.at ?? total / 2;
  if (textLength / 2 > Math.min(middle, total - middle)) return null;
  // Along a whole street, by the stretch under the name; and none where that bends round a corner.
  const [start, stop] = candidate.at === undefined ? [line[0], line[line.length - 1]] : [pointAlong(line, middle - textLength / 2), pointAlong(line, middle + textLength / 2)];
  if (candidate.at !== undefined && bendAcross(line, lengths, middle - textLength / 2, middle + textLength / 2) > sharpest) return null;
  const turned = stop.x < start.x;
  // Read left to right: a line running leftwards is read from its end.
  if (turned) {
    middle = total - middle;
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
  const maxAngle = ((layer.layout["text-max-angle"].at(zoom, feature) as number) * Math.PI) / 180;
  const letters: (NonNullable<Placed["letters"]>[number] & { /** Where it stands, not rounded. */ at: XY })[] = [];
  const boxes: Box[] = [];
  let previousAngle: number | null = null;
  const mid = pointAt(middle);
  const anchorWorld = worldOf(candidate, mid, zoom);
  const whole: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const quad of quads) {
    const along = middle + quad.glyphOffset[0] * scale * units;
    const at = pointAt(along);
    if (spanned) {
      const half = Math.max(12, quad.tr.x - quad.tl.x) * scale * units;
      const [a, b] = [pointAt(along - half), pointAt(along + half)];
      at.angle = Math.atan2(b.y - a.y, b.x - a.x);
    }
    if (previousAngle !== null) {
      let turn = Math.abs(at.angle - previousAngle);
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      if (turn > maxAngle) return null;
    }
    previousAngle = at.angle;
    const cos = Math.cos(at.angle);
    const sin = Math.sin(at.angle);
    const corners: number[] = [];
    for (const p of [quad.tl, quad.tr, quad.bl, quad.br]) {
      const y = p.y + quad.glyphOffset[1];
      corners.push(p.x * cos - y * sin, p.x * sin + y * cos);
    }
    letters.push({ anchor: { x: Math.round(at.x), y: Math.round(at.y) }, at, tex: quad.tex, corners });
    // The glyph's box on the world, at this step's size.
    const world = worldOf(candidate, at, zoom);
    const [x0, y0, x1, y1, x2, y2, x3, y3] = corners;
    const box: Box = [
      world.x + Math.min(x0, x1, x2, x3) * scale - padding,
      world.y + Math.min(y0, y1, y2, y3) * scale - padding,
      world.x + Math.max(x0, x1, x2, x3) * scale + padding,
      world.y + Math.max(y0, y1, y2, y3) * scale + padding,
    ];
    boxes.push(box);
    whole[0] = Math.min(whole[0], box[0] - anchorWorld.x);
    whole[1] = Math.min(whole[1], box[1] - anchorWorld.y);
    whole[2] = Math.max(whole[2], box[2] - anchorWorld.x);
    whole[3] = Math.max(whole[3], box[3] - anchorWorld.y);
  }
  return { letters, boxes, box: whole, anchor: { x: Math.round(mid.x), y: Math.round(mid.y) } };
}

