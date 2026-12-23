/**
 * The transit layer's lines, bottom up by mode: the edge of every strand in
 * the map's tone, then the strands side by side, each in its lines' colour.
 * A strand is one band from junction to junction, its place in the bundle
 * told at each point of the way (whole.ts), so it moves over in a curve; how
 * far apart strands are is the zoom's, so the band is worked out from that
 * as it's drawn (shaders.ts). All of them are one mesh, made once and kept by region,
 * and all in view are one draw: the regions about the view are put together
 * in drawing order on the GPU, anew as the view leaves them, and what
 * differs by mode (widths, dashes, whether it's come in at the zoom) is in
 * arrays the vertices pick from. While some are brought out, the rest fade back and those are drawn
 * once more on top.
 *
 * Three sets are drawn so: the network as its lines run, the same with each
 * corridor one line (coloured by how often or how fast it runs), and the
 * railways being built; and a project's track, a band under them.
 */
import type { TransitMode } from "../../../lib/transit";
import type { Camera } from "../camera";
import { cornerOf } from "../camera";
import type { GroundDashes } from "../dashes";
import { describe, type Layout, type Program, type Px, setPlaces } from "../gl";
import { modeOrder } from "./look";
import type { Place, Way } from "./whole";

/** A line to draw: a corridor, its strands left to right. */
export type DrawnLine = {
  id: number;
  mode: TransitMode;
  way: Way;
  /** Each strand's colour (`#rrggbb`) and place. */
  strands: { color: string; at: Place }[];
  /** How wide it is, to its mode's own width. */
  weight?: number;
  /** A band alone, no strands on it: how many strands it's as wide as, and where its middle lies. */
  band?: { across: number; at: number };
  /** When it opened, and when it closed (`yearsFrom`): not told, or still open, without. */
  opened?: number;
  closed?: number;
};

/** Years are drawn as so many from here, in a byte: up to 2105. */
export const yearsFrom = 1850;
const yearByte = (year: number) => Math.max(1, Math.min(254, year - yearsFrom));

/** How a set shows for a frame. */
export type LinesLook = {
  width: (mode: TransitMode, zoom: number) => number;
  spacing: (mode: TransitMode) => number;
  /** The edge's margin, both sides together; 0 for none. */
  edge: (mode: TransitMode) => number;
  /** How much of the mode shows, 0 to 1. */
  shows: (mode: TransitMode) => number;
  /** The colour all its lines share, if they do. */
  one: (mode: TransitMode) => Rgb | null;
  dashes: (mode: TransitMode) => readonly [number, number] | undefined;
  edgeColor: Rgb;
  paper: Rgb;
  /** How much of a colour is kept, mixed toward the paper. */
  keep: number;
  /** Dark colours lifted to read on a dark map. */
  lift: number;
  /** How far all but what's brought out is faded back. */
  dim: number;
  /** Only what's brought out is drawn, over another set. */
  litOnly?: boolean;
  opacity: number;
  /** The year shown, on its way there from the last; what's not told when it opened shows in any. */
  year: number;
  /** What a line new in that year is drawn in, and for how many years it's new. */
  fresh: { color: Rgb; years: number } | null;
};

export type Rgb = readonly [number, number, number];
export const rgbOf = (hex: string): Rgb => {
  const value = Number.parseInt(hex.slice(1, 7), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
};

/** Four regions across a pixel of zoom 0: some 40 km each at Oslo. */
const perPixel = 4;
/** Points are in 65536ths of zoom 0's pixel from their region's corner. */
const units = 65536;
/** An extrusion's numbers to a half-width, and a place's to a strand. */
const extrusionScale = 1024;
const placeScale = 256;
/** What a vertex is of (shaders.ts): a strand, a band, a strand's edge, or the gap about one where it crosses others. */
const [strandKind, bandKind, edgeKind, gapKind] = [0, 1, 2, 3];
const vertexStride = 44;
const vertexLayout: Layout = {
  stride: vertexStride,
  attributes: {
    a_pos: [2, "FLOAT", 0],
    a_extrude: [4, "SHORT", 8],
    a_distance: [1, "FLOAT", 16],
    a_lean: [1, "FLOAT", 20],
    a_corner: [2, "SHORT", 24],
    a_place: [2, "SHORT", 28],
    a_id: [1, "UNSIGNED_SHORT", 32],
    a_years: [2, "UNSIGNED_BYTE", 34],
    a_part: [4, "UNSIGNED_BYTE", 36],
    a_color: [4, "UNSIGNED_BYTE", 40, true],
  },
};
/** How near a junction lines may cross, in pixels of zoom 0: some 200 m. */
const crossing = 0.0026;
/** At a corner a band reaches this many half-widths out at most: they're rounded (whole.ts), so none is sharp. */
const longestMiter = 1.6;

type Box = [number, number, number, number];
type Region = {
  box: Box;
  /** Its vertices, of the whole mesh's. */
  first: number;
  count: number;
  /** Its triangles, by where in the drawing order they come. */
  parts: { order: number; first: number; count: number }[];
};

/** A band's vertices: a pair at each point of its way, and one past either end for its cap. */
type Laid = { first: number; points: number };

/** Bands as they come: a pair of vertices at each point of a way, either side, and the triangles between. */
class Bands {
  private bytes = new Uint8Array(vertexStride << 15);
  private f32 = new Float32Array(this.bytes.buffer);
  private i16 = new Int16Array(this.bytes.buffer);
  private indices = new Uint32Array(1 << 17);
  count = 0;
  indexCount = 0;
  /** The way being laid: its left at each point, half a width long, mitred. */
  private left = new Float32Array(1 << 12);

  private roomFor(vertices: number) {
    let size = this.bytes.byteLength;
    if ((this.count + vertices) * vertexStride <= size) return;
    while ((this.count + vertices) * vertexStride > size) size *= 2;
    const more = new Uint8Array(size);
    more.set(this.bytes);
    this.bytes = more;
    this.f32 = new Float32Array(more.buffer);
    this.i16 = new Int16Array(more.buffer);
  }

  /** Lays a line's strands, or its band; each one's vertices. */
  lay(line: DrawnLine, corner: readonly number[]): Laid[] {
    const { way, strands, band } = line;
    const { points, along, sets } = way;
    const last = along.length - 1;
    if (this.left.length < (last + 1) * 2) this.left = new Float32Array((last + 1) * 4);
    const { left } = this;
    let ix = 0;
    let iy = 0;
    for (let i = 0; i <= last; i++) {
      let ox = ix;
      let oy = iy;
      if (i < last) {
        const step = along[i + 1] - along[i];
        ox = (points[i * 2 + 2] - points[i * 2]) / step;
        oy = (points[i * 2 + 3] - points[i * 2 + 1]) / step;
      }
      let tx = ix + ox;
      let ty = iy + oy;
      if (!i) [tx, ty] = sets[0] ?? [ox, oy];
      else if (i === last) [tx, ty] = sets[1] ? [-sets[1][0], -sets[1][1]] : [ix, iy];
      const length = Math.sqrt(tx * tx + ty * ty) || 1;
      const miter = i && i < last ? Math.min(longestMiter, 2 / length) : 1;
      // Its left, y down.
      left[i * 2] = (ty / length) * miter;
      left[i * 2 + 1] = (-tx / length) * miter;
      ix = ox;
      iy = oy;
    }
    const weight = Math.round((line.weight ?? 1) * 64);
    const mode = modeOrder.indexOf(line.mode);
    const opened = line.opened ? yearByte(line.opened) : 0;
    const closed = line.closed ? yearByte(line.closed) : 255;
    return Array.from({ length: band ? 1 : strands.length }, (_, slot) => {
      const count = (last + 3) * 2;
      this.roomFor(count);
      const { bytes, f32, i16 } = this;
      const first = this.count;
      this.count += count;
      const at = band ? band.at : strands[slot].at;
      const [r, g, b] = band ? [0, 0, 0] : rgbOf(strands[slot].color);
      const places = typeof at === "number" ? null : at;
      // -1 and one past the last are the caps', half a width on past the ends, which the shader rounds off.
      for (let k = -1; k <= last + 1; k++) {
        const i = k < 0 ? 0 : k > last ? last : k;
        const past = k < 0 ? -1 : k > last ? 1 : 0;
        const nx = left[i * 2];
        const ny = left[i * 2 + 1];
        const x = (points[i * 2] - corner[0] / perPixel) * units;
        const y = (points[i * 2 + 1] - corner[1] / perPixel) * units;
        const place = Math.round((places ? places.at[i] : (at as number)) * placeScale);
        const lean = places ? places.lean[i] : 0;
        for (let side = 1; side >= -1; side -= 2) {
          const v = first + (k + 1) * 2 + (side < 0 ? 1 : 0);
          const f = v * (vertexStride / 4);
          const h = f * 2;
          const o = f * 4;
          f32[f] = x;
          f32[f + 1] = y;
          // On along the way, from its left.
          i16[h + 4] = Math.round((nx * side - ny * past) * extrusionScale);
          i16[h + 5] = Math.round((ny * side + nx * past) * extrusionScale);
          i16[h + 6] = side;
          i16[h + 7] = past ? 1 : 0;
          f32[f + 4] = along[i] * units;
          f32[f + 5] = lean;
          i16[h + 12] = corner[0];
          i16[h + 13] = corner[1];
          i16[h + 14] = place;
          i16[h + 15] = weight;
          i16[h + 16] = line.id;
          bytes[o + 34] = opened;
          bytes[o + 35] = closed;
          bytes[o + 36] = mode;
          bytes[o + 37] = band ? bandKind : strandKind;
          bytes[o + 38] = slot;
          bytes[o + 39] = band ? band.across : strands.length;
          bytes[o + 40] = r * 255;
          bytes[o + 41] = g * 255;
          bytes[o + 42] = b * 255;
          bytes[o + 43] = 255;
        }
      }
      return { first, points: last + 1 };
    });
  }

  /** The same band again, as something else of its strand. */
  as(kind: number, { first, points }: Laid): Laid {
    const count = (points + 2) * 2;
    this.roomFor(count);
    const to = this.count * vertexStride;
    this.bytes.copyWithin(to, first * vertexStride, (first + count) * vertexStride);
    for (let v = 0; v < count; v++) this.bytes[to + v * vertexStride + 37] = kind;
    this.count += count;
    return { first: this.count - count, points };
  }

  /** Draws a band next, whole and capped as its mode's are, or from one of its points to another. */
  draw({ first, points }: Laid, round: boolean, from = 0, to = points - 1) {
    const [start, end] = round ? [-1, points] : [from, to];
    if ((this.indexCount + (end - start) * 6) > this.indices.length) {
      const more = new Uint32Array(Math.max(this.indices.length * 2, this.indexCount + (end - start) * 6));
      more.set(this.indices);
      this.indices = more;
    }
    const { indices } = this;
    let at = this.indexCount;
    for (let k = start; k < end; k++) {
      const v = first + (k + 1) * 2;
      indices[at++] = v;
      indices[at++] = v + 1;
      indices[at++] = v + 2;
      indices[at++] = v + 1;
      indices[at++] = v + 3;
      indices[at++] = v + 2;
    }
    this.indexCount = at;
  }

  done() {
    return { vertices: this.bytes.subarray(0, this.count * vertexStride), indices: this.indices.subarray(0, this.indexCount) };
  }
}

export class Lines {
  private regions: Region[] = [];
  private vao: WebGLVertexArrayObject;
  private buffers: { vertices: WebGLBuffer; indices: WebGLBuffer };
  /**
   * The mesh, on this side of the GPU: only what's about the view is put on
   * it. Drawn from a buffer with all of Norway in it, the tenth of it over
   * a city took four times as long.
   */
  private mesh: { vertices: Uint8Array; indices: Uint32Array };
  private drawn: { regions: Set<Region>; count: number } = { regions: new Set(), count: 0 };

  /**
   * `weaves`: the modes whose strands are of many colours. One's all go over
   * another's, wherever they cross, a gap between them; those of one colour
   * merge where they meet.
   */
  constructor(
    private gl: WebGL2RenderingContext,
    private program: Program,
    lines: DrawnLine[],
    weaves: (mode: TransitMode) => boolean = () => false,
  ) {
    const bands = new Bands();
    // A line belongs to the region it starts in.
    const byRegion = new Map<string, DrawnLine[]>();
    for (const line of lines) {
      const { points } = line.way;
      if (points.length < 4) continue;
      const key = `${Math.floor(points[0] * perPixel)} ${Math.floor(points[1] * perPixel)}`;
      const list = byRegion.get(key);
      if (list) list.push(line);
      else byRegion.set(key, [line]);
    }
    // Each woven mode's colours, the longest way first: the rarer go over.
    const layers = new Map<TransitMode, Map<string, number>>();
    for (const mode of modeOrder) {
      if (!weaves(mode)) continue;
      const lengths = new Map<string, number>();
      for (const line of lines) if (line.mode === mode) for (const { color } of line.strands) lengths.set(color, (lengths.get(color) ?? 0) + line.way.along[line.way.along.length - 1]);
      layers.set(mode, new Map([...lengths].sort((a, b) => b[1] - a[1]).map(([color], i) => [color, Math.min(i, 30)])));
    }
    for (const [key, own] of byRegion) {
      const corner = key.split(" ").map(Number);
      const region: Region = { box: [Infinity, Infinity, -Infinity, -Infinity], first: bands.count, count: 0, parts: [] };
      for (const { way } of own)
        for (let i = 0; i < way.points.length; i += 2) {
          const [x, y] = [way.points[i], way.points[i + 1]];
          region.box[0] = Math.min(region.box[0], x);
          region.box[1] = Math.min(region.box[1], y);
          region.box[2] = Math.max(region.box[2], x);
          region.box[3] = Math.max(region.box[3], y);
        }
      for (const [place, mode] of modeOrder.entries()) {
        const inMode = own.filter((line) => line.mode === mode);
        if (!inMode.length) continue;
        const round = mode !== "ferry" && mode !== "cable";
        const part = (order: number, draw: () => void) => {
          const first = bands.indexCount;
          draw();
          if (bands.indexCount > first) region.parts.push({ order: place * 64 + order, first, count: bands.indexCount - first });
        };
        const laid = inMode.map((line) => ({ line, strands: bands.lay(line, corner) }));
        part(0, () => {
          for (const { line, strands } of laid)
            // Boats go on open water: their lines have no edges.
            if (line.band) bands.draw(strands[0], round);
            else if (mode !== "ferry") for (const strand of strands) bands.draw(bands.as(edgeKind, strand), round);
        });
        const colors = layers.get(mode);
        if (!colors) {
          part(1, () => {
            for (const { line, strands } of laid) if (!line.band) for (const strand of strands) bands.draw(strand, round);
          });
          continue;
        }
        for (const layer of new Set(colors.values())) {
          const own = laid.flatMap(({ line, strands }) => strands.flatMap((strand, slot) => (colors.get(line.strands[slot].color) === layer ? [{ line, strand }] : [])));
          part(1 + layer * 2, () => {
            for (const { line, strand } of own) {
              // Lines cross by the junctions at its ends.
              const { along } = line.way;
              const last = along.length - 1;
              let [from, to] = [0, last];
              while (from < last && along[from] < crossing) from++;
              while (to > 0 && along[last] - along[to] < crossing) to--;
              const gap = bands.as(gapKind, strand);
              if (from >= to) bands.draw(gap, false);
              else {
                bands.draw(gap, false, 0, from);
                bands.draw(gap, false, to, last);
              }
            }
          });
          part(2 + layer * 2, () => {
            for (const { strand } of own) bands.draw(strand, round);
          });
        }
      }
      region.count = bands.count - region.first;
      this.regions.push(region);
    }
    this.mesh = bands.done();
    this.vao = gl.createVertexArray()!;
    this.buffers = { vertices: gl.createBuffer()!, indices: gl.createBuffer()! };
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.vertices);
    describe(gl, program, vertexLayout);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.indices);
    gl.bindVertexArray(null);
  }

  /** The regions with anything in the view, or as far past it as `more` views. */
  private about(camera: Camera, more: number) {
    const { left, top, scale } = cornerOf(camera);
    // Room for the widest corridor.
    const [mx, my] = [(64 + camera.width * more) / scale, (64 + camera.height * more) / scale];
    const [x0, y0, x1, y1] = [left / scale - mx, top / scale - my, (left + camera.width) / scale + mx, (top + camera.height) / scale + my];
    return this.regions.filter(({ box }) => box[2] >= x0 && box[0] <= x1 && box[3] >= y0 && box[1] <= y1);
  }

  /** Puts together the regions about the view, bottom up, once some of it is in others; says how many of their triangles' corners there are. */
  private inView(camera: Camera) {
    const { drawn, gl, mesh } = this;
    const needed = this.about(camera, 0);
    // Those left far behind go too, once they're most of it.
    if (needed.every((region) => drawn.regions.has(region)) && drawn.regions.size <= 24 + needed.length * 4) return drawn.count;
    const regions = this.about(camera, 0.4);
    const size = regions.reduce((sum, { count }) => sum + count, 0);
    const vertices = new Uint8Array(size * vertexStride);
    const parts: { order: number; first: number; count: number; by: number }[] = [];
    let at = 0;
    for (const { first, count, parts: own } of regions) {
      vertices.set(mesh.vertices.subarray(first * vertexStride, (first + count) * vertexStride), at * vertexStride);
      for (const part of own) parts.push({ ...part, by: at - first });
      at += count;
    }
    const indices = new Uint32Array(parts.reduce((sum, { count }) => sum + count, 0));
    let to = 0;
    for (const { first, count, by } of parts.sort((a, b) => a.order - b.order)) for (let i = first; i < first + count; i++) indices[to++] = mesh.indices[i] + by;
    const put = (target: number, buffer: WebGLBuffer, data: Uint8Array<ArrayBuffer> | Uint32Array<ArrayBuffer>) => {
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, data, gl.STATIC_DRAW);
    };
    put(gl.ARRAY_BUFFER, this.buffers.vertices, vertices);
    put(gl.ELEMENT_ARRAY_BUFFER, this.buffers.indices, indices);
    this.drawn = { regions: new Set(regions), count: to };
    return to;
  }

  draw(camera: Camera, px: Px, dpr: number, groundDashes: GroundDashes, look: LinesLook) {
    if (look.opacity <= 0) return;
    const { gl } = this;
    gl.bindVertexArray(this.vao);
    const count = this.inView(camera);
    if (count) {
      const { program, uniforms: u } = this.program;
      const { zoom } = camera;
      gl.useProgram(program);
      setPlaces(gl, this.program, camera, px);
      gl.uniform1f(u.u_per_unit, 2 ** zoom / units);
      gl.uniform1f(u.u_half_pixel, 0.5 / dpr);
      gl.uniform1f(u.u_blur, 1 / dpr);
      gl.uniform4fv(u.u_modes, modeOrder.flatMap((mode) => [look.width(mode, zoom), look.spacing(mode), look.edge(mode), look.shows(mode)]));
      gl.uniform4fv(u.u_ones, modeOrder.flatMap((mode) => {
        const one = look.one(mode);
        return one ? [...one, 1] : [0, 0, 0, 0];
      }));
      const dashes = modeOrder.map((mode) => (look.shows(mode) > 0 ? groundDashes.values(look.dashes(mode), (at) => look.width(mode, at)) : [0, 0, 0, 0, 0]));
      gl.uniform4fv(u.u_dashes, dashes.flatMap((values) => values.slice(0, 4)));
      gl.uniform1fv(u.u_dash_fades, dashes.map((values) => values[4]));
      gl.uniform3fv(u.u_edge, look.edgeColor);
      gl.uniform3fv(u.u_paper, look.paper);
      gl.uniform1f(u.u_keep, look.keep);
      gl.uniform1f(u.u_lift, look.lift);
      gl.uniform1f(u.u_dim, look.dim);
      gl.uniform1f(u.u_opacity, look.opacity);
      gl.uniform1f(u.u_year, look.year - yearsFrom);
      gl.uniform4fv(u.u_fresh, look.fresh ? [...look.fresh.color, look.fresh.years] : [0, 0, 0, 0]);
      if (!look.litOnly) {
        gl.uniform1i(u.u_lit_only, 0);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
      }
      if (look.dim > 0) {
        gl.uniform1i(u.u_lit_only, 1);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
      }
    }
    gl.bindVertexArray(null);
  }

  destroy() {
    this.gl.deleteVertexArray(this.vao);
    for (const buffer of Object.values(this.buffers)) this.gl.deleteBuffer(buffer);
    this.regions = [];
  }
}
