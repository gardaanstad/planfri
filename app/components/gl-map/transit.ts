/**
 * The transit layer's network as the map's own renderer draws it, as
 * transit-style.ts has MapLibre draw it: by mode, bottom up, each corridor's
 * casing as wide as its strands, then each strand at its place across the
 * corridor, in its lines' colour (or its mode's, where the mode is one
 * line); zoomed out, railways as one quiet line. While lines are brought
 * out (`dimmed`), the strands fade and a twin of each shows only the
 * brought-out ones (`lit`, a bit a slot, by corridor); while projects share
 * the map (`quiet`), strands step back toward the paper.
 *
 * The corridors are made into meshes once, by region (their points from the
 * region's corner, so they hold at every zoom), and drawn layer by layer:
 * a few draws a region in view, whatever the network's size.
 */
import { LineStrip } from "../../lib/line-strip";
import { ladderAt, oneLineModes, speedModes, type TransitLadder, type TransitMode, transitStrandSpacing, transitStrandWidths } from "../../lib/transit";
import {
  buildingCasingOpacity,
  buildingDashes,
  faded,
  modes,
  speedMinZoom,
  speedQuietStrength,
  speedWidths,
  paperRgb,
  quietStrength,
  transitCasingMargin,
  transitCasingOpacity,
  transitDashes,
  transitMinZoom,
  transitOverviewOpacity,
  transitOverviewWidth,
  transitPalette,
  transitSlots,
  type TransitTone,
} from "../../lib/transit-look";
import { type Camera, cornerOf } from "./camera";
import type { GroundDashes } from "./dashes";
import { describe, drawRange, dropMesh, makeMesh, type Mesh, newTexture, type Program, type Px, bindTexture } from "./gl";
import { floatLineLayout } from "./shapes";

/** A corridor as the page hands it over (gl-transit.ts). */
export type TransitEdge = {
  id: number;
  mode: TransitMode;
  /** The bundle's shift (strands): where its casing's middle lies. */
  shift: number;
  /** Its strands in their slots: each one's place from the corridor's middle (strands), and its lines' colour (CSS hex). */
  strands: { at: number; color: string }[];
  /** Its points on the world (zoom 0's pixels), x and y in turn. */
  points: number[];
  /** Its lines' badges (`code~hex,…`), where it carries them. */
  badges?: string;
};

/**
 * What a set of corridors is: the network's; the speed view's (one line a
 * corridor, coloured by its limit); or the railways being built, one line
 * each, dashed, drawn under either.
 */
export type TransitKind = "network" | "speeds" | "building";

/** How the network shows: the tone, stepped back or not, lines brought out (by corridor, a bit a slot), or hidden. */
export type TransitLook = {
  tone: TransitTone;
  shown: boolean;
  quiet: boolean;
  dimmed: boolean;
  lit: [edge: number, slots: number][];
  /** The speed view: its corridors drawn in place of the network's. */
  speeds?: boolean;
};

type Range = { first: number; count: number };
type Region = {
  /** Its corner on the world, which its points are from (in `units` a pixel at zoom 0). */
  origin: [number, number];
  /** Its corridors' extent on the world. */
  box: [number, number, number, number];
  mesh: Mesh | null;
  /** By mode: its casings, and its strands slot by slot. */
  ranges: Map<TransitMode, { casing: Range; strands: Range[] }>;
};

/** A region is a pixel of the world at zoom 0 (a tile at zoom 8): about 150 km across. */
const regionSize = 1;
/** Points in 65536ths of zoom 0's pixel from their region's corner, as the projects' shapes are. */
const units = 65536;
/** Corridors' ids are looked up in a texture this wide. */
const litWidth = 2048;

const hexRgb = (hex: string): [number, number, number] => {
  const value = Number.parseInt(hex.replace("#", "").slice(0, 6), 16);
  return Number.isNaN(value) ? [0, 0, 0] : [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};
const unit = ([r, g, b]: number[]): [number, number, number, number] => [r / 255, g / 255, b / 255, 1];

/** How a set's corridors are grouped and drawn, by mode, bottom up: the network's with its slots; the speed view's and the railways being built, one line a corridor. */
const groupsOf = (kind: TransitKind, edges: TransitEdge[]) =>
  (kind === "network" ? modes : speedModes).map((mode) => ({
    mode,
    edges: edges.filter((edge) => edge.mode === mode),
    slots: kind === "network" ? transitSlots[mode] : 1,
    cap: kind === "building" || (kind === "network" && transitDashes[mode]) ? ("butt" as const) : ("round" as const),
  }));

/** How a part of the network is drawn: a casing as wide as its corridor's strands and `casing` more, or strands, `spacing` apart. */
type PartLook = {
  width: number;
  spacing?: number;
  casing?: number;
  /** Only the brought-out lines', in this slot. */
  slot?: number;
  /** All in one colour, rather than each in its own. */
  color?: number[];
  /** How much of the colour is kept, mixed toward the paper. */
  keep?: number;
  opacity?: number;
  /** In widths, with the ladder of widths they're measured in. */
  dashes?: { pattern: readonly number[]; widths: TransitLadder };
};

export class TransitLines {
  private regions: Region[] = [];
  private lit: WebGLTexture;
  private litRows = 1;
  private look: TransitLook = { tone: "light", shown: true, quiet: false, dimmed: false, lit: [] };

  constructor(
    private gl: WebGL2RenderingContext,
    private program: Program,
    edges: TransitEdge[],
    private kind: TransitKind = "network",
  ) {
    this.litRows = Math.max(1, Math.ceil((Math.max(0, ...edges.map((edge) => edge.id)) + 1) / litWidth));
    this.lit = newTexture(gl, false);
    this.uploadLit();
    // Corridors by the region their first point lies in.
    const byRegion = new Map<string, TransitEdge[]>();
    for (const edge of edges) {
      if (edge.points.length < 4) continue;
      const key = `${Math.floor(edge.points[0] / regionSize)}|${Math.floor(edge.points[1] / regionSize)}`;
      const list = byRegion.get(key);
      if (list) list.push(edge);
      else byRegion.set(key, [edge]);
    }
    for (const [key, list] of byRegion) {
      const [rx, ry] = key.split("|").map(Number);
      this.regions.push(this.build([rx * regionSize, ry * regionSize], list));
    }
  }

  /** A region's corridors as one mesh: mode by mode, casings, then strands slot by slot. */
  private build(origin: [number, number], edges: TransitEdge[]): Region {
    const gl = this.gl;
    const strip = new LineStrip(true);
    /** Each vertex's strand and colour. */
    const placed: number[] = [];
    const colors: number[] = [];
    const box: Region["box"] = [Infinity, Infinity, -Infinity, -Infinity];
    const shapes = new Map<TransitEdge, Float64Array>();
    for (const edge of edges) {
      const points = new Float64Array(edge.points.length);
      for (let i = 0; i < points.length; i += 2) {
        const x = edge.points[i];
        const y = edge.points[i + 1];
        points[i] = (x - origin[0]) * units;
        points[i + 1] = (y - origin[1]) * units;
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
      shapes.set(edge, points);
    }
    const add = (edge: TransitEdge, at: number, color: string, cap: "round" | "butt") => {
      const before = strip.vertexCount;
      const points = shapes.get(edge)!;
      strip.add(points, points.length, "round", cap, 2, false);
      const rgb = hexRgb(color);
      for (let v = before; v < strip.vertexCount; v++) {
        placed.push(at, edge.strands.length, edge.id);
        colors.push(rgb[0], rgb[1], rgb[2], 255);
      }
    };
    const ranges: Region["ranges"] = new Map();
    /** The range of what `adds` adds. */
    const range = (adds: () => void): Range => {
      const first = strip.indices.length;
      adds();
      return { first, count: strip.indices.length - first };
    };
    for (const { mode, edges: own, slots, cap } of groupsOf(this.kind, edges)) {
      if (!own.length) continue;
      const casing = range(() => own.forEach((edge) => add(edge, edge.shift, "#000000", "round")));
      const strands = Array.from({ length: slots }, (_, slot) =>
        range(() => {
          for (const edge of own) {
            const strand = edge.strands[slot];
            if (strand) add(edge, strand.at, strand.color, cap);
          }
        }),
      );
      ranges.set(mode, { casing, strands });
    }
    const mesh = makeMesh(gl, this.program, floatLineLayout, strip.done());
    if (mesh) {
      // In buffers of their own beside it.
      gl.bindVertexArray(mesh.vao);
      const beside = (data: Float32Array | Uint8Array, stride: number, attributes: Parameters<typeof describe>[2]["attributes"]) => {
        const buffer = gl.createBuffer()!;
        mesh.buffers.push(buffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        describe(gl, this.program, { stride, attributes });
      };
      beside(new Float32Array(placed), 12, { a_strand: [3, "FLOAT", 0] });
      beside(new Uint8Array(colors), 4, { a_color: [4, "UNSIGNED_BYTE", 0, true] });
      gl.bindVertexArray(null);
    }
    return { origin, box, mesh, ranges };
  }

  setLook(look: TransitLook) {
    const litChanged = look.lit !== this.look.lit;
    this.look = look;
    if (litChanged) this.uploadLit();
  }

  /** The brought-out lines' slots by corridor, for the twins to read. */
  private uploadLit() {
    const gl = this.gl;
    const data = new Float32Array(litWidth * this.litRows);
    for (const [edge, slots] of this.look.lit) if (edge < data.length) data[edge] = slots;
    gl.bindTexture(gl.TEXTURE_2D, this.lit);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, litWidth, this.litRows, 0, gl.RED, gl.FLOAT, data);
  }

  /** Draws the network in view, over the base map's shapes and under its labels. */
  draw(camera: Camera, px: Px, dpr: number, groundDashes: GroundDashes) {
    const { shown, tone, quiet, dimmed } = this.look;
    if (!shown) return;
    const gl = this.gl;
    const { program, uniforms: u } = this.program;
    const zoom = camera.zoom;
    const { left, top, scale } = cornerOf(camera);
    // What's in view on the world, with room for the widest corridor.
    const margin = 64 / scale;
    const view = [left / scale - margin, top / scale - margin, (left + camera.width) / scale + margin, (top + camera.height) / scale + margin];
    const regions = this.regions.filter(({ box }) => box[2] >= view[0] && box[0] <= view[2] && box[3] >= view[1] && box[1] <= view[3]);
    if (!regions.length) return;
    const palette = transitPalette[tone];
    const paper = paperRgb[tone].map((c) => c / 255);
    const perUnit = scale / units;
    gl.useProgram(program);
    gl.uniform2f(u.u_scale, perUnit * px[0], perUnit * px[1]);
    gl.uniform2fv(u.u_px, px);
    gl.uniform1f(u.u_per_unit, perUnit);
    gl.uniform1f(u.u_half_pixel, 0.5 / dpr);
    gl.uniform1f(u.u_blur, 1 / dpr);
    gl.uniform3fv(u.u_paper, paper);
    bindTexture(gl, 3, this.lit, u.u_lit);
    /** Draws a mode's casings, or its strands in a slot, in the regions in view. */
    const drawPart = (mode: TransitMode, part: "casing" | number, { width, spacing = 0, casing = -1, slot = -1, color = [0, 0, 0, 0], keep = 1, opacity = 1, dashes }: PartLook) => {
      gl.uniform1f(u.u_width, width);
      gl.uniform1f(u.u_spacing, spacing);
      gl.uniform1f(u.u_casing, casing);
      gl.uniform1f(u.u_slot, slot);
      gl.uniform4fv(u.u_color, color);
      gl.uniform1f(u.u_keep, keep);
      gl.uniform1f(u.u_opacity, opacity);
      const [on, off, onBefore, offBefore, fade] = groundDashes.values(dashes?.pattern, dashes && ((at) => ladderAt(dashes.widths, at)));
      gl.uniform4f(u.u_dashes, on, off, onBefore, offBefore);
      gl.uniform1f(u.u_dash_fade, fade);
      for (const { mesh, origin, ranges } of regions) {
        const own = ranges.get(mode);
        const range = part === "casing" ? own?.casing : own?.strands[part];
        if (!range?.count || !mesh) continue;
        gl.bindVertexArray(mesh.vao);
        gl.uniform2f(u.u_offset, (origin[0] * scale - left) * px[0] - 1, 1 + (origin[1] * scale - top) * px[1]);
        drawRange(gl, mesh, range.first, range.count);
      }
    };
    const casingColor = unit(hexRgb(palette.casing));
    if (this.kind !== "network") {
      // One line a corridor, mode by mode; those being built dashed, on a fainter casing.
      const building = this.kind === "building";
      for (const mode of speedModes) {
        if (zoom < speedMinZoom[mode]) continue;
        const width = ladderAt(speedWidths[mode], zoom);
        if (zoom >= transitMinZoom.rail) drawPart(mode, "casing", { width, casing: 2.4, color: casingColor, opacity: building ? buildingCasingOpacity : 1 });
        drawPart(mode, 0, { width, keep: quiet ? speedQuietStrength : 1, dashes: building ? { pattern: buildingDashes, widths: speedWidths[mode] } : undefined });
      }
    } else {
      const keep = quiet ? quietStrength : 1;
      // Zoomed out, railways as one quiet line each.
      if (zoom < transitMinZoom.rail)
        drawPart("rail", "casing", { width: ladderAt(transitOverviewWidth, zoom), color: unit(hexRgb(palette.overview)), keep, opacity: transitOverviewOpacity });
      for (const mode of modes) {
        if (zoom < transitMinZoom[mode]) continue;
        const width = ladderAt(transitStrandWidths[mode], zoom);
        const spacing = ladderAt(transitStrandSpacing(mode), zoom);
        drawPart(mode, "casing", { width, spacing, casing: transitCasingMargin(mode), color: casingColor, opacity: transitCasingOpacity(mode) });
        const one = oneLineModes.has(mode) ? palette.one[mode] : undefined;
        const pattern = transitDashes[mode];
        const strand: PartLook = { width, spacing, color: one ? unit(hexRgb(one)) : undefined, dashes: pattern && { pattern, widths: transitStrandWidths[mode] } };
        for (let slot = 0; slot < transitSlots[mode]; slot++) {
          drawPart(mode, slot, { ...strand, keep, opacity: dimmed ? faded : 1 });
          // Its twin, only the brought-out lines', at full strength.
          if (dimmed) drawPart(mode, slot, { ...strand, slot });
        }
      }
    }
    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = this.gl;
    for (const { mesh } of this.regions) dropMesh(gl, mesh);
    this.regions = [];
    gl.deleteTexture(this.lit);
  }
}
