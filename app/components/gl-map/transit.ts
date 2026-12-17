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
import { floatLineStride, LineStrip } from "../../lib/baked-tiles";
import { ladderAt, oneLineModes, speedModes, type TransitMode, transitStrandSpacing, transitStrandWidths } from "../../lib/transit";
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
import type { Camera } from "./camera";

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
  /** In the speed view, a railway being built (dashed, under those running). */
  building?: boolean;
};

/** What a set of corridors is: the network's, or the speed view's (one line a corridor, coloured by its limit). */
export type TransitKind = "network" | "speeds";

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

type Program = { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null>; attributes: Record<string, number> };
type Range = { first: number; count: number };
type Region = {
  /** Its corner on the world, which its points are from (in `units` a pixel at zoom 0). */
  origin: [number, number];
  /** Its corridors' extent on the world. */
  box: [number, number, number, number];
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  indexType: number;
  /** By group (a mode; in the speed view, a mode's running lines or those being built): its casings, and its strands slot by slot. */
  ranges: Map<string, { casing: Range; strands: Range[] }>;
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

/** How a set's corridors are grouped and drawn, bottom up: the network's by mode, with its slots; the speed view's, those being built under those running, by mode. */
function groupsOf(kind: TransitKind, edges: TransitEdge[]) {
  if (kind === "speeds")
    return [true, false].flatMap((building) =>
      speedModes.map((mode) => ({
        key: building ? `${mode}|building` : mode,
        edges: edges.filter((edge) => edge.mode === mode && Boolean(edge.building) === building),
        slots: 1,
        cap: building ? ("butt" as const) : ("round" as const),
      })),
    );
  return modes.map((mode) => ({
    key: mode as string,
    edges: edges.filter((edge) => edge.mode === mode),
    slots: transitSlots[mode],
    cap: transitDashes[mode] ? ("butt" as const) : ("round" as const),
  }));
}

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
    this.lit = gl.createTexture()!;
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
    const strands: number[] = [];
    const colors: number[] = [];
    const box: Region["box"] = [Infinity, Infinity, -Infinity, -Infinity];
    const shapes = new Map<TransitEdge, { xs: Float64Array; ys: Float64Array }>();
    for (const edge of edges) {
      const count = edge.points.length / 2;
      const xs = new Float64Array(count);
      const ys = new Float64Array(count);
      for (let i = 0; i < count; i++) {
        const x = edge.points[i * 2];
        const y = edge.points[i * 2 + 1];
        xs[i] = (x - origin[0]) * units;
        ys[i] = (y - origin[1]) * units;
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
      shapes.set(edge, { xs, ys });
    }
    const add = (edge: TransitEdge, at: number, color: string, cap: "round" | "butt") => {
      const before = strip.vertexCount;
      const { xs, ys } = shapes.get(edge)!;
      strip.add(xs, ys, "round", cap, 2, false);
      const rgb = hexRgb(color);
      for (let v = before; v < strip.vertexCount; v++) {
        strands.push(at, edge.strands.length, edge.id);
        colors.push(rgb[0], rgb[1], rgb[2], 255);
      }
    };
    const ranges: Region["ranges"] = new Map();
    for (const group of groupsOf(this.kind, edges)) {
      if (!group.edges.length) continue;
      const start = strip.indices.length;
      for (const edge of group.edges) add(edge, edge.shift, "#000000", "round");
      const casing = { first: start, count: strip.indices.length - start };
      const slots: Range[] = [];
      for (let slot = 0; slot < group.slots; slot++) {
        const first = strip.indices.length;
        for (const edge of group.edges) {
          const strand = edge.strands[slot];
          if (strand) add(edge, strand.at, strand.color, group.cap);
        }
        slots.push({ first, count: strip.indices.length - first });
      }
      ranges.set(group.key, { casing, strands: slots });
    }
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const a = this.program.attributes;
    const vertexBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, strip.vertices.done(), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(a.a_pos);
    gl.vertexAttribPointer(a.a_pos, 2, gl.FLOAT, false, floatLineStride, 0);
    gl.enableVertexAttribArray(a.a_extrude);
    gl.vertexAttribPointer(a.a_extrude, 4, gl.BYTE, false, floatLineStride, 8);
    gl.enableVertexAttribArray(a.a_distance);
    gl.vertexAttribPointer(a.a_distance, 1, gl.FLOAT, false, floatLineStride, 12);
    const strandBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, strandBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(strands), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(a.a_strand);
    gl.vertexAttribPointer(a.a_strand, 3, gl.FLOAT, false, 12, 0);
    const colorBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(colors), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(a.a_color);
    gl.vertexAttribPointer(a.a_color, 4, gl.UNSIGNED_BYTE, true, 4, 0);
    const indexBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    const wide = strip.vertexCount > 65536;
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, wide ? strip.indices.done() : Uint16Array.from(strip.indices.done()), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return {
      origin,
      box,
      vao,
      buffers: [vertexBuffer, strandBuffer, colorBuffer, indexBuffer],
      indexType: wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
      ranges,
    };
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
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }

  /** Draws the network in view, over the base map's shapes and under its labels. */
  draw(camera: Camera, px: [number, number], dpr: number) {
    const { shown, tone, quiet, dimmed } = this.look;
    if (!shown) return;
    const gl = this.gl;
    const { program, uniforms: u } = this.program;
    const zoom = camera.zoom;
    const scale = 2 ** zoom;
    const left = camera.x * scale - camera.width / 2;
    const top = camera.y * scale - camera.height / 2;
    // What's in view on the world, with room for the widest corridor.
    const margin = 64 / scale;
    const view = [left / scale - margin, top / scale - margin, (left + camera.width) / scale + margin, (top + camera.height) / scale + margin];
    const regions = this.regions.filter(({ box }) => box[2] >= view[0] && box[0] <= view[2] && box[3] >= view[1] && box[1] <= view[3]);
    if (!regions.length) return;
    const palette = transitPalette[tone];
    const paper = paperRgb[tone].map((c) => c / 255);
    const perUnit = scale / units;
    gl.useProgram(program);
    gl.uniform2fv(u.u_scale, [perUnit * px[0], perUnit * px[1]]);
    gl.uniform2fv(u.u_px, px);
    gl.uniform1f(u.u_per_unit, perUnit);
    gl.uniform1f(u.u_half_pixel, 0.5 / dpr);
    gl.uniform1f(u.u_blur, 1 / dpr);
    gl.uniform3fv(u.u_paper, paper);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.lit);
    gl.uniform1i(u.u_lit, 3);
    gl.activeTexture(gl.TEXTURE0);
    const each = (pick: (ranges: { casing: Range; strands: Range[] }) => Range | undefined, group: string) => {
      for (const region of regions) {
        const range = region.ranges.get(group);
        const part = range && pick(range);
        if (!part?.count) continue;
        gl.bindVertexArray(region.vao);
        gl.uniform2f(u.u_offset, (region.origin[0] * scale - left) * px[0] - 1, 1 + (region.origin[1] * scale - top) * px[1]);
        gl.drawElements(gl.TRIANGLES, part.count, region.indexType, part.first * (region.indexType === gl.UNSIGNED_INT ? 4 : 2));
      }
    };
    const set = (options: { width: number; spacing: number; casing: number; shifted: boolean; slot: number; color: number[] | null; keep: number; opacity: number; dashes: [number, number] }) => {
      gl.uniform1f(u.u_width, options.width);
      gl.uniform1f(u.u_spacing, options.spacing);
      gl.uniform1f(u.u_casing, options.casing);
      gl.uniform1f(u.u_shifted, options.shifted ? 1 : 0);
      gl.uniform1f(u.u_slot, options.slot);
      gl.uniform4fv(u.u_color, options.color ?? [0, 0, 0, 0]);
      gl.uniform1f(u.u_keep, options.keep);
      gl.uniform1f(u.u_opacity, options.opacity);
      gl.uniform2fv(u.u_dashes, options.dashes);
    };
    if (this.kind === "speeds") {
      // Those being built under those running, mode by mode.
      for (const building of [true, false])
        for (const mode of speedModes) {
          if (zoom < speedMinZoom[mode]) continue;
          const group = building ? `${mode}|building` : mode;
          const width = ladderAt(speedWidths[mode], zoom);
          if (zoom >= Math.max(speedMinZoom[mode], transitMinZoom.rail)) {
            set({ width, spacing: 0, casing: 2.4, shifted: false, slot: -1, color: unit(hexRgb(palette.casing)), keep: 1, opacity: building ? buildingCasingOpacity : 1, dashes: [0, 0] });
            each((ranges) => ranges.casing, group);
          }
          const dashes: [number, number] = building ? [buildingDashes[0] * width, buildingDashes[1] * width] : [0, 0];
          set({ width, spacing: 0, casing: -1, shifted: false, slot: -1, color: null, keep: quiet ? speedQuietStrength : 1, opacity: 1, dashes });
          each((ranges) => ranges.strands[0], group);
        }
      gl.bindVertexArray(null);
      return;
    }
    const keep = quiet ? quietStrength : 1;
    // Zoomed out, railways as one quiet line each.
    if (zoom < transitMinZoom.rail) {
      set({
        width: ladderAt(transitOverviewWidth, zoom),
        spacing: 0,
        casing: -1,
        shifted: false,
        slot: -1,
        color: unit(hexRgb(palette.overview)),
        keep,
        opacity: transitOverviewOpacity,
        dashes: [0, 0],
      });
      each((ranges) => ranges.casing, "rail");
    }
    for (const mode of modes) {
      if (zoom < transitMinZoom[mode]) continue;
      const width = ladderAt(transitStrandWidths[mode], zoom);
      const spacing = ladderAt(transitStrandSpacing(mode), zoom);
      const dashes = transitDashes[mode];
      set({
        width,
        spacing,
        casing: transitCasingMargin(mode),
        shifted: true,
        slot: -1,
        color: unit(hexRgb(palette.casing)),
        keep: 1,
        opacity: transitCasingOpacity(mode),
        dashes: [0, 0],
      });
      each((ranges) => ranges.casing, mode);
      const one = oneLineModes.has(mode) && palette.one[mode] ? unit(hexRgb(palette.one[mode]!)) : null;
      const strandDashes: [number, number] = dashes ? [dashes[0] * width, dashes[1] * width] : [0, 0];
      for (let slot = 0; slot < transitSlots[mode]; slot++) {
        set({ width, spacing, casing: -1, shifted: true, slot: -1, color: one, keep, opacity: dimmed ? faded : 1, dashes: strandDashes });
        each((ranges) => ranges.strands[slot], mode);
        // Its twin, only the brought-out lines', at full strength.
        if (!dimmed) continue;
        set({ width, spacing, casing: -1, shifted: true, slot, color: one, keep: 1, opacity: 1, dashes: strandDashes });
        each((ranges) => ranges.strands[slot], mode);
      }
    }
    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = this.gl;
    for (const region of this.regions) {
      gl.deleteVertexArray(region.vao);
      for (const buffer of region.buffers) gl.deleteBuffer(buffer);
    }
    this.regions = [];
    gl.deleteTexture(this.lit);
  }
}
