/**
 * The baked overview's files, as scripts/bake.ts writes them and the map's
 * own renderer reads them: a manifest of what's drawn and how, a glyph
 * atlas, and one file per tile.
 *
 * A tile file: "PFT2", the header's length (u32), the header (JSON, see
 * `TileHeader`), then its streams: varints, signed ones zigzagged, points as
 * deltas from the one before. Polygons come triangulated; lines come as
 * their points, extruded into strips with their joins and caps as they're
 * decoded (`decodeTile`), which is a few milliseconds of work where strips
 * would be several times the bytes; labels come shaped and placed for each
 * half zoom step.
 */

/** How many samples a zoom-dependent value has per zoom (see `BatchDef`). */
export const samplesPerZoom = 4;
/** The deepest zoom values are sampled to (MapLibre's zooms): the map's deepest, past where roads and their names still grow. */
export const maxSampledZoom = 19;
export const sampleCount = maxSampledZoom * samplesPerZoom + 1;

export type Tone = "light" | "dark";

/** A style layer's values, sampled across zooms: [r, g, b, a] colours or numbers. */
export type Sampled = number[] | number[][];

/**
 * What draws alike: a layer, or a part of one whose features share their
 * paint (the roads' colours by class, say), in the order it draws in.
 */
export type BatchDef = {
  layer: string;
  kind: "background" | "fill" | "line" | "text";
  /** Draw order: the layer's place in the style, then the features' sort key. */
  order: number;
  paint: Record<Tone, Record<string, Sampled>>;
  /** A line's dashes, in line widths. */
  dashes?: number[];
  /** A line's joins and ends. */
  join?: "miter" | "bevel" | "round";
  cap?: "butt" | "round" | "square";
  miterLimit?: number;
  /** The zooms its layer shows at (MapLibre's). */
  minzoom: number;
  maxzoom: number;
};

export type Manifest = {
  version: 2;
  /** The source tiles' version. */
  source: string;
  minZoom: number;
  maxZoom: number;
  /** Tiles there are, as "z/x/y". */
  tiles: string[];
  batches: BatchDef[];
  atlas: { file: string; width: number; height: number };
  /** The street map's style (`StreetStyle`), for the tile worker to make the zooms past `maxZoom` from. */
  streets?: string;
};

/** Where the bake writes the street map's style. */
export const streetsFile = "streets.json";

export type StreamRef = { batch: number; at: number; length: number };

export type TileHeader = {
  z: number;
  x: number;
  y: number;
  /** The tile's coordinates run from 0 to this. */
  extent: number;
  fills: StreamRef[];
  lines: StreamRef[];
  /** Labels shown at each of the tile's zoom steps. */
  steps: {
    zoom: number;
    texts: StreamRef[];
    /**
     * Per label placed: its index in `labels`, its box on screen from its
     * anchor (x1, y1, x2, y2) at the step's size, then how many other
     * anchors it has and each one's shift from the one placed (x, y, in
     * 24px units) and box.
     */
    placed: number[];
  }[];
  /**
   * Each label's name, layer and anchor: the map hides those its groups
   * name, and those under its marks. In a tile laid out for the map to
   * place (`placeInView`), also its importance: lower first.
   */
  labels: { name: string; layer: string; x: number; y: number; order?: number }[];
  /**
   * Whether its steps' labels are every one laid out rather than those
   * placed at bake time: the street map's, made in the tile worker, which
   * the map places in the view it shows.
   */
  placeInView?: boolean;
  /**
   * Its numbered roads (motorways to secondary roads with a number), for the
   * map to put their plates on (road-style.ts's `placeSigns`): each one's
   * number, class, network (`route_1_network`) and lines, in tile units.
   */
  roads?: { ref: string; class: string; network?: string; lines: number[][] }[];
};

// ---------------------------------------------------------------------------
// Varints.

export class StreamWriter {
  bytes: number[] = [];
  uint(value: number) {
    let v = value >>> 0;
    while (v >= 0x80) {
      this.bytes.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    this.bytes.push(v);
  }
  int(value: number) {
    this.uint(value >= 0 ? value * 2 : -value * 2 - 1);
  }
}

class StreamReader {
  constructor(
    private data: Uint8Array,
    public at: number,
  ) {}
  uint() {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = this.data[this.at++];
      result += (byte & 0x7f) * 2 ** shift;
      shift += 7;
    } while (byte & 0x80);
    return result;
  }
  int() {
    const v = this.uint();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }
}

export function writeTileFile(header: TileHeader, payload: number[]) {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(8 + json.length + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x32544650, true);
  view.setUint32(4, json.length, true);
  out.set(json, 8);
  out.set(payload, 8 + json.length);
  return out;
}

// ---------------------------------------------------------------------------
// Decoding, into what the GPU draws.

/**
 * Line vertices: x, y (i16), extrusion x, y (i8, 1/63 of a half-width),
 * side across and side along (i8: a round cap's end, past the line's, is 1
 * along, so its corners fade into a circle), distance along (u16, wrapping).
 */
export const lineStride = 12;
/**
 * The same with 32-bit float positions (the projects' lines): x, y (f32),
 * extrusion and side as `lineStride`'s, pad, and the distance along as a
 * float (f32): a project's line can run far, past what 16 bits hold.
 */
export const floatLineStride = 16;
/** Text vertices: anchor x, y (i16), offset x, y (i16, 1/8 px at 24 px), atlas u, v (u16), label (u16), pad. */
export const textStride = 16;
export const extrusionScale = 63;
export const offsetScale = 8;

/** A batch's draw: a range of indices. */
export type DrawRange = { batch: number; first: number; count: number };

export type DecodedTile = {
  header: TileHeader;
  fill: { vertices: Int16Array; indices: Uint16Array | Uint32Array; draws: DrawRange[] };
  line: { vertices: ArrayBuffer; indices: Uint16Array | Uint32Array; draws: DrawRange[] };
  steps: { vertices: ArrayBuffer; indices: Uint16Array | Uint32Array; draws: DrawRange[] }[];
};

/** The buffers a decoded tile is made of, to hand over to another thread rather than copy. */
export function tileBuffers(tile: DecodedTile): Transferable[] {
  const buffers = new Set<ArrayBufferLike>([
    tile.fill.vertices.buffer,
    tile.fill.indices.buffer,
    tile.line.vertices,
    tile.line.indices.buffer,
    ...tile.steps.flatMap((step) => [step.vertices, step.indices.buffer]),
  ]);
  return [...buffers] as Transferable[];
}

/** A growing typed array. */
class Growing<T extends Int16Array | Uint32Array | Uint8Array> {
  length = 0;
  constructor(
    public array: T,
    private make: (size: number) => T,
  ) {}
  reserve(more: number) {
    if (this.length + more <= this.array.length) return;
    const next = this.make(Math.max(this.array.length * 2, this.length + more));
    next.set(this.array.subarray(0, this.length) as never);
    this.array = next;
  }
  done() {
    return this.array.subarray(0, this.length) as T;
  }
}

const indicesOf = (values: Uint32Array, vertexCount: number) =>
  vertexCount <= 65536 ? Uint16Array.from(values) : values;

export function decodeTile(data: ArrayBuffer, batches: BatchDef[]): DecodedTile {
  const view = new DataView(data);
  if (view.getUint32(0, true) !== 0x32544650) throw new Error("Not a baked tile");
  const length = view.getUint32(4, true);
  const bytes = new Uint8Array(data);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as TileHeader;
  const base = 8 + length;

  // Fills: vertices and indices as they were triangulated.
  const fillVertices = new Growing(new Int16Array(4096), (n) => new Int16Array(n));
  const fillIndices = new Growing(new Uint32Array(4096), (n) => new Uint32Array(n));
  const fillDraws: DrawRange[] = [];
  for (const ref of header.fills) {
    const reader = new StreamReader(bytes, base + ref.at);
    const vertexCount = reader.uint();
    const indexCount = reader.uint();
    const first = fillVertices.length / 2;
    fillVertices.reserve(vertexCount * 2);
    let x = 0;
    let y = 0;
    for (let i = 0; i < vertexCount; i++) {
      x += reader.int();
      y += reader.int();
      fillVertices.array[fillVertices.length++] = x;
      fillVertices.array[fillVertices.length++] = y;
    }
    fillIndices.reserve(indexCount);
    const start = fillIndices.length;
    let index = 0;
    for (let i = 0; i < indexCount; i++) {
      index += reader.int();
      fillIndices.array[fillIndices.length++] = first + index;
    }
    fillDraws.push({ batch: ref.batch, first: start, count: indexCount });
  }

  // Lines: extruded here.
  const strip = new LineStrip();
  const lineDraws: DrawRange[] = [];
  for (const ref of header.lines) {
    const batch = batches[ref.batch];
    const reader = new StreamReader(bytes, base + ref.at);
    const count = reader.uint();
    const start = strip.indices.length;
    let x = 0;
    let y = 0;
    for (let p = 0; p < count; p++) {
      const head = reader.uint();
      const points = head >>> 1;
      const closed = (head & 1) === 1;
      const xs = new Int32Array(points);
      const ys = new Int32Array(points);
      for (let i = 0; i < points; i++) {
        x += reader.int();
        y += reader.int();
        xs[i] = x;
        ys[i] = y;
      }
      strip.add(xs, ys, batch.join ?? "miter", batch.cap ?? "butt", batch.miterLimit ?? 2, closed);
    }
    lineDraws.push({ batch: ref.batch, first: start, count: strip.indices.length - start });
  }

  // Labels: each step's glyph quads.
  const steps = header.steps.map((step) => {
    const vertices = new Growing(new Uint8Array(4096), (n) => new Uint8Array(n));
    const indices = new Growing(new Uint32Array(1024), (n) => new Uint32Array(n));
    const draws: DrawRange[] = [];
    let vertexCount = 0;
    for (const ref of step.texts) {
      const reader = new StreamReader(bytes, base + ref.at);
      const glyphs = reader.uint();
      const start = indices.length;
      vertices.reserve(glyphs * 4 * textStride);
      indices.reserve(glyphs * 6);
      const out = new DataView(vertices.array.buffer);
      let ax = 0;
      let ay = 0;
      for (let g = 0; g < glyphs; g++) {
        const label = reader.uint();
        ax += reader.int();
        ay += reader.int();
        const corners = [reader.int(), reader.int(), reader.int(), reader.int(), reader.int(), reader.int(), reader.int(), reader.int()];
        const tx = reader.uint();
        const ty = reader.uint();
        const tw = reader.uint();
        const th = reader.uint();
        const uvs = [tx, ty, tx + tw, ty, tx, ty + th, tx + tw, ty + th];
        for (let c = 0; c < 4; c++) {
          const o = vertices.length;
          out.setInt16(o, ax, true);
          out.setInt16(o + 2, ay, true);
          out.setInt16(o + 4, corners[c * 2], true);
          out.setInt16(o + 6, corners[c * 2 + 1], true);
          out.setUint16(o + 8, uvs[c * 2], true);
          out.setUint16(o + 10, uvs[c * 2 + 1], true);
          out.setUint16(o + 12, label, true);
          vertices.length += textStride;
        }
        const v = vertexCount;
        indices.array.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], indices.length);
        indices.length += 6;
        vertexCount += 4;
      }
      draws.push({ batch: ref.batch, first: start, count: indices.length - start });
    }
    // Layer by layer, as MapLibre draws them.
    draws.sort((a, b) => batches[a.batch].order - batches[b.batch].order);
    return {
      vertices: vertices.done().slice().buffer,
      indices: indicesOf(indices.done(), vertexCount),
      draws,
    };
  });

  const fillVertexCount = fillVertices.length / 2;
  return {
    header,
    fill: { vertices: fillVertices.done(), indices: indicesOf(fillIndices.done(), fillVertexCount), draws: fillDraws },
    line: {
      vertices: strip.vertices.done().slice().buffer,
      indices: indicesOf(strip.indices.done(), strip.vertexCount),
      draws: lineDraws,
    },
    steps,
  };
}

// ---------------------------------------------------------------------------
// Lines into strips.

/** Up to this long a round join is drawn as a miter (MapLibre's roundLimit). */
const roundLimit = 1.05;

/**
 * Lines as strips of quads, a pair of vertices either side at each point,
 * joined as their layer says (a miter longer than its limit bevelled), their
 * ends capped. Round joins and caps are fans of a few triangles: lines on
 * the overview are thin. Each vertex carries its extrusion (in half-widths)
 * and its side's distance from the middle, for the edges' antialiasing.
 */
export class LineStrip {
  vertices = new Growing(new Uint8Array(1 << 16), (n) => new Uint8Array(n));
  indices = new Growing(new Uint32Array(1 << 14), (n) => new Uint32Array(n));
  vertexCount = 0;
  private view = new DataView(this.vertices.array.buffer);
  private x = 0;
  private y = 0;
  private distance = 0;
  /** A vertex's bytes: tiles' positions are 16-bit; the projects' (`float`), 32-bit floats. */
  readonly stride: number;

  constructor(private float = false) {
    this.stride = float ? floatLineStride : lineStride;
  }

  private vertex(ex: number, ey: number, side: number, along = 0) {
    const stride = this.stride;
    if (this.vertices.length + stride > this.vertices.array.length) {
      this.vertices.reserve(stride * 1024);
      this.view = new DataView(this.vertices.array.buffer);
    }
    let o = this.vertices.length;
    const view = this.view;
    if (this.float) {
      view.setFloat32(o, this.x, true);
      view.setFloat32(o + 4, this.y, true);
      o += 4;
    } else {
      view.setInt16(o, this.x, true);
      view.setInt16(o + 2, this.y, true);
    }
    view.setInt8(o + 4, Math.round(ex * extrusionScale));
    view.setInt8(o + 5, Math.round(ey * extrusionScale));
    view.setInt8(o + 6, side);
    view.setInt8(o + 7, along);
    if (this.float) view.setFloat32(o + 8, this.distance, true);
    else view.setUint16(o + 8, Math.round(this.distance) & 0xffff, true);
    this.vertices.length += stride;
    return this.vertexCount++;
  }

  private triangle(a: number, b: number, c: number) {
    if (this.indices.length + 3 > this.indices.array.length) this.indices.reserve(4096);
    const array = this.indices.array;
    array[this.indices.length++] = a;
    array[this.indices.length++] = b;
    array[this.indices.length++] = c;
  }

  /** A fan round the current point, from angle `from` turning by `sweep`, between two vertices made already. */
  private arc(from: number, sweep: number, fromIndex: number, toIndex: number) {
    const center = this.vertex(0, 0, 0);
    const steps = Math.max(1, Math.min(6, Math.ceil(Math.abs(sweep) / (Math.PI / 4))));
    let last = fromIndex;
    for (let s = 1; s < steps; s++) {
      const angle = from + (sweep * s) / steps;
      const index = this.vertex(Math.cos(angle), Math.sin(angle), 1);
      this.triangle(center, last, index);
      last = index;
    }
    this.triangle(center, last, toIndex);
  }

  add(xs: Int32Array | Float64Array, ys: Int32Array | Float64Array, join: "miter" | "bevel" | "round", cap: "butt" | "round" | "square", miterLimit: number, closed: boolean) {
    // Repeated points out.
    let count = 0;
    const px = this.float ? new Float64Array(xs.length) : new Int32Array(xs.length);
    const py = this.float ? new Float64Array(ys.length) : new Int32Array(ys.length);
    for (let i = 0; i < xs.length; i++)
      if (!count || xs[i] !== px[count - 1] || ys[i] !== py[count - 1]) {
        px[count] = xs[i];
        py[count++] = ys[i];
      }
    if (closed && count > 3 && px[0] === px[count - 1] && py[0] === py[count - 1]) count--;
    else closed = false;
    if (count < 2) return;
    const segments = closed ? count : count - 1;
    const dx = new Float64Array(segments);
    const dy = new Float64Array(segments);
    const lengths = new Float64Array(segments);
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % count;
      const ddx = px[j] - px[i];
      const ddy = py[j] - py[i];
      const length = Math.hypot(ddx, ddy);
      dx[i] = ddx / length;
      dy[i] = ddy / length;
      lengths[i] = length;
    }
    this.distance = 0;
    let fromLeft = -1;
    let fromRight = -1;
    let firstLeft = -1;
    let firstRight = -1;
    for (let i = 0; i < count; i++) {
      this.x = px[i];
      this.y = py[i];
      if (i > 0) this.distance += lengths[i - 1];
      const hasIn = i > 0 || closed;
      const hasOut = i < segments;
      const inIndex = i > 0 ? i - 1 : segments - 1;
      let endLeft: number;
      let endRight: number;
      let startLeft: number;
      let startRight: number;
      if (!hasIn || !hasOut) {
        // An open line's end: its pair, then its cap.
        const ix = hasOut ? dx[i] : dx[inIndex];
        const iy = hasOut ? dy[i] : dy[inIndex];
        // The left normal, y down.
        const nx = iy;
        const ny = -ix;
        const back = hasOut ? -1 : 1;
        const sx = cap === "square" ? back * ix : 0;
        const sy = cap === "square" ? back * iy : 0;
        const left = this.vertex(nx + sx, ny + sy, 1);
        const right = this.vertex(-nx + sx, -ny + sy, -1);
        if (cap === "round") {
          // As MapLibre caps them: the line goes on half a width past its
          // end, and the shader rounds that off (its corners are past the
          // circle), two vertices where a fan would be several.
          const capLeft = this.vertex(nx + back * ix, ny + back * iy, 1, 1);
          const capRight = this.vertex(-nx + back * ix, -ny + back * iy, -1, 1);
          this.triangle(capLeft, capRight, left);
          this.triangle(capRight, right, left);
        }
        endLeft = startLeft = left;
        endRight = startRight = right;
      } else {
        const n0x = dy[inIndex];
        const n0y = -dx[inIndex];
        const n1x = dy[i];
        const n1y = -dx[i];
        const bx = n0x + n1x;
        const by = n0y + n1y;
        const bl = Math.hypot(bx, by);
        const cross = dx[inIndex] * dy[i] - dy[inIndex] * dx[i];
        const dot = dx[inIndex] * dx[i] + dy[inIndex] * dy[i];
        const miter = bl > 1e-6 ? 2 / bl : Infinity;
        const ux = bl > 1e-6 ? bx / bl : n0x;
        const uy = bl > 1e-6 ? by / bl : n0y;
        // As MapLibre joins them (line_bucket.ts): a round join is a miter
        // until the miter would be 1.05 widths long (about 35°), a bevel one
        // until it reaches the limit, a miter one past the limit a bevel.
        // Most of a road's turns are slight: fans there are triangles drawn
        // twice for nothing to see.
        const round = join === "round";
        if (dot > 0.97 || (round ? miter < roundLimit : miter <= miterLimit)) {
          const m = Math.min(miter, miterLimit);
          const left = this.vertex(ux * m, uy * m, 1);
          const right = this.vertex(-ux * m, -uy * m, -1);
          endLeft = startLeft = left;
          endRight = startRight = right;
        } else {
          // The inside meets at a miter (short where the turn is sharp),
          // the outside steps from one normal to the other.
          const inner = Math.min(miter, 2);
          const sign = cross > 0 ? 1 : -1;
          const innerIndex = this.vertex(-sign * ux * inner, -sign * uy * inner, -sign);
          const outIn = this.vertex(sign * n0x, sign * n0y, sign);
          const outOut = this.vertex(sign * n1x, sign * n1y, sign);
          if (join === "round") {
            const from = Math.atan2(sign * n0y, sign * n0x);
            let sweep = Math.atan2(sign * n1y, sign * n1x) - from;
            while (sweep > Math.PI) sweep -= 2 * Math.PI;
            while (sweep < -Math.PI) sweep += 2 * Math.PI;
            this.arc(from, sweep, outIn, outOut);
          } else this.triangle(innerIndex, outIn, outOut);
          if (sign > 0) {
            endLeft = outIn;
            startLeft = outOut;
            endRight = startRight = innerIndex;
          } else {
            endRight = outIn;
            startRight = outOut;
            endLeft = startLeft = innerIndex;
          }
        }
      }
      if (fromLeft >= 0) {
        this.triangle(fromLeft, fromRight, endLeft);
        this.triangle(fromRight, endRight, endLeft);
      }
      if (i === 0) {
        firstLeft = endLeft;
        firstRight = endRight;
      }
      fromLeft = startLeft;
      fromRight = startRight;
    }
    if (closed) {
      this.triangle(fromLeft, fromRight, firstLeft);
      this.triangle(fromRight, firstRight, firstLeft);
    }
  }
}

// ---------------------------------------------------------------------------

/** A sampled value at a zoom, between its samples. */
export function sampleAt(values: number[], zoom: number) {
  const at = Math.max(0, Math.min(values.length - 1, zoom * samplesPerZoom));
  const i = Math.floor(at);
  const t = at - i;
  return i + 1 < values.length ? values[i] + (values[i + 1] - values[i]) * t : values[i];
}

/** A sampled colour at a zoom. */
export function colorAt(values: number[][], zoom: number): [number, number, number, number] {
  const at = Math.max(0, Math.min(values.length - 1, zoom * samplesPerZoom));
  const i = Math.floor(at);
  const t = at - i;
  const a = values[i];
  const b = values[Math.min(values.length - 1, i + 1)];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
}
