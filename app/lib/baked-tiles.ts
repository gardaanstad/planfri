/**
 * The baked overview's files, as scripts/bake.ts writes them and the map's
 * own renderer reads them: a manifest of what's drawn and how, a glyph
 * atlas, and one file per tile.
 *
 * A tile file: "PFT3", the header's length (u32), the header (JSON, see
 * `TileHeader`), then its streams: varints, signed ones zigzagged, points as
 * deltas from the one before. Polygons come triangulated (triangles.ts);
 * lines come as their points, extruded into strips with their joins and caps
 * as they're decoded (`decodeTile`), which is a few milliseconds of work
 * where strips would be several times the bytes; labels come shaped and
 * placed for each half zoom step, their letters by number
 * (`Manifest.letters`).
 */
import { readTriangles } from "./triangles";


/** How many samples a zoom-dependent value has per zoom (see `BatchDef`). */
export const samplesPerZoom = 4;
/** The deepest zoom values are sampled to (MapLibre's zooms): the map's deepest, past where roads and their names still grow. */
export const maxSampledZoom = 19;

export type Tone = "light" | "dark";

/** A style layer's values, sampled across zooms, or one for them all: [r, g, b, a] colours or numbers. */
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
  version: 3;
  /** The source tiles' version, which the street map's deeper ones are read at too (tile-worker.ts). */
  source: string;
  minZoom: number;
  maxZoom: number;
  /** Tiles there are, as "z/x/y". */
  tiles: string[];
  batches: BatchDef[];
  atlas: { file: string; width: number; height: number };
  /** Where each letter lies in the atlas, by the number tiles know it by: x, y, width and height in turn. */
  letters: number[];
  /** The street map's style (`StreetStyle`), for the tile worker to make the zooms past `maxZoom` from. */
  streets?: string;
};

/** The letters' atlas, as an image without loss: half the bytes it takes as a PNG. */
export const atlasFile = "glyphs.webp";
/** A font's letters for the street map's names (scripts/bake/glyphs.ts's `streetLetters`), gzipped as the tiles are. */
export const lettersFile = (font: string) => `letters/${font.toLowerCase().replaceAll(" ", "-")}.pft`;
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

/** Reads what `StreamWriter` wrote: 32 bits at most. */
class StreamReader {
  at = 0;
  constructor(private data: Uint8Array) {}
  uint() {
    const { data } = this;
    let byte = data[this.at++];
    let result = byte & 0x7f;
    for (let shift = 7; byte & 0x80; shift += 7) {
      byte = data[this.at++];
      result |= (byte & 0x7f) << shift;
    }
    return result >>> 0;
  }
  int() {
    const v = this.uint();
    return (v >>> 1) ^ -(v & 1);
  }
}

/** "PFT3". */
const magic = 0x33544650;

export function writeTileFile(header: TileHeader, payload: number[]) {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(8 + json.length + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, magic, true);
  view.setUint32(4, json.length, true);
  out.set(json, 8);
  out.set(payload, 8 + json.length);
  return out;
}

// ---------------------------------------------------------------------------
// What the GPU draws. Each vertex carries its batch, so a tile's lines (or
// fills, or a step's letters) are drawn a run of batches at a time, each
// batch's look read from a table (components/gl-map/looks.ts): a draw a batch
// a tile was hundreds a frame, most of the GPU's time.

/** Fill vertices: x, y (i16), batch (u16), pad. */
export const fillStride = 8;
/**
 * Line vertices: x, y (i16), extrusion x, y (i8, 1/63 of a half-width),
 * side across and side along (i8: a round cap's end, past the line's, is 1
 * along, so its corners fade into a circle), distance along (u16, wrapping),
 * batch (u16).
 */
export const lineStride = 12;
/**
 * The same for the projects' and the transit layer's lines: x, y (f32),
 * extrusion and side as `lineStride`'s but 16-bit, as a mitre may be longer
 * than 8 bits hold, and the distance along (f32), as a line can run farther
 * than 16 bits hold.
 */
export const floatLineStride = 20;
/** Text vertices: anchor x, y (i16), offset x, y (i16, 1/8 px at 24 px), atlas u, v (u16), label (u16), batch (u16). */
export const textStride = 16;
export const extrusionScale = 63;
export const offsetScale = 8;

/** A batch's draw: a range of indices. */
export type DrawRange = { batch: number; first: number; count: number };

/** Vertices and the triangles between them. */
export type MeshData = { vertices: ArrayBuffer; indices: Uint16Array | Uint32Array };

export type DecodedTile = {
  header: TileHeader;
  fill: MeshData & { draws: DrawRange[] };
  line: MeshData & { draws: DrawRange[] };
  steps: (MeshData & { draws: DrawRange[] })[];
};

/** The buffers a decoded tile is made of, to hand over to another thread rather than copy. */
export const tileBuffers = (tile: DecodedTile): Transferable[] =>
  [tile.fill, tile.line, ...tile.steps].flatMap((mesh) => [mesh.vertices, mesh.indices.buffer as ArrayBuffer]);

/** Indices as they come, kept as small as they fit. */
class Indices {
  length = 0;
  array: Uint32Array;
  constructor(size: number) {
    this.array = new Uint32Array(size);
  }
  reserve(more: number) {
    if (this.length + more <= this.array.length) return;
    const next = new Uint32Array(Math.max(this.array.length * 2, this.length + more));
    next.set(this.array.subarray(0, this.length));
    this.array = next;
  }
  triangle(a: number, b: number, c: number) {
    if (this.length + 3 > this.array.length) this.reserve(3);
    this.array[this.length++] = a;
    this.array[this.length++] = b;
    this.array[this.length++] = c;
  }
  done(vertexCount: number) {
    const used = this.array.subarray(0, this.length);
    return vertexCount <= 65536 ? new Uint16Array(used) : used.slice();
  }
}

/** Vertices as they come: one growing buffer, written as the types its attributes have. */
class Vertices {
  /** Bytes written. */
  length = 0;
  i8!: Int8Array;
  i16!: Int16Array;
  u16!: Uint16Array;
  f32!: Float32Array;
  constructor(size: number) {
    this.use(new ArrayBuffer(size));
  }
  private use(buffer: ArrayBuffer) {
    this.i8 = new Int8Array(buffer);
    this.i16 = new Int16Array(buffer);
    this.u16 = new Uint16Array(buffer);
    this.f32 = new Float32Array(buffer);
  }
  reserve(more: number) {
    if (this.length + more <= this.i8.length) return;
    const before = this.i8;
    // Room in whole vertices of any stride: their common multiple.
    this.use(new ArrayBuffer(Math.ceil(Math.max(before.length * 2, this.length + more) / 240) * 240));
    this.i8.set(before.subarray(0, this.length));
  }
  done() {
    return this.i8.buffer.slice(0, this.length) as ArrayBuffer;
  }
}

/**
 * A tile put together for the GPU, batch by batch in the style's order: from
 * a tile file (`decodeTile`), or straight from a vector tile's features (the
 * tile worker's, components/gl-map/vector/tile.ts).
 */
export class TileBuilder {
  private fills = new Vertices(24000);
  private fillIndices = new Indices(8192);
  private fillDraws: DrawRange[] = [];
  private strip = new LineStrip();
  private lineDraws: DrawRange[] = [];
  private steps: DecodedTile["steps"] = [];

  /** `z`: the tile's zoom. */
  constructor(
    private batches: readonly BatchDef[],
    private z: number,
  ) {}

  /**
   * Whether a batch's lines stay thin at the zooms the tile's drawn at (to
   * the next, the deepest's on to the map's): a corner cut there is a
   * fraction of a pixel from a round one, and a fan each was half of what
   * the whole of Norway drew, its boundaries' hairlines turning at every bay.
   */
  private thin({ paint }: BatchDef) {
    const last = this.z < deepestTiles ? this.z + 1 : maxSampledZoom;
    return Math.max(sampleAt(paint.light["line-width"] as number[], this.z), sampleAt(paint.light["line-width"] as number[], last)) <= thinWidth;
  }

  /** A batch's polygons, triangulated: their points and the indices into them, as many of each as said. */
  fill(batch: number, points: ArrayLike<number>, values: number, indices: ArrayLike<number>, indexCount: number) {
    const { fills, fillIndices } = this;
    const first = fills.length / fillStride;
    fills.reserve((values / 2) * fillStride);
    let o = fills.length / 2;
    for (let i = 0; i < values; i += 2) {
      fills.i16[o] = points[i];
      fills.i16[o + 1] = points[i + 1];
      fills.u16[o + 2] = batch;
      o += fillStride / 2;
    }
    fills.length = o * 2;
    fillIndices.reserve(indexCount);
    const start = fillIndices.length;
    for (let i = 0; i < indexCount; i++) fillIndices.array[start + i] = first + indices[i];
    fillIndices.length += indexCount;
    this.fillDraws.push({ batch, first: start, count: indexCount });
  }

  /** A batch's lines: `add` is given what adds each, its points and whether it closes on itself. */
  lines(batch: number, add: (line: (points: ArrayLike<number>, values: number, closed: boolean) => void) => void) {
    const { strip } = this;
    const { cap = "butt", ...def } = this.batches[batch];
    const thin = def.join === "round" && this.thin(this.batches[batch]);
    const join = thin ? "bevel" : (def.join ?? "miter");
    const miterLimit = thin ? roundLimit : (def.miterLimit ?? 2);
    const first = strip.indices.length;
    strip.batch = batch;
    add((points, values, closed) => strip.add(points, values, join, cap, miterLimit, closed));
    this.lineDraws.push({ batch, first, count: strip.indices.length - first });
  }

  /**
   * A step's letters, by batch: `add` is given what adds each, its label, the
   * label's anchor, its four corners from there (`offsetScale`) and its place
   * in the atlas.
   */
  step(texts: { batch: number; add: (letter: AddLetter) => void }[]) {
    const vertices = new Vertices(4800);
    const indices = new Indices(1536);
    const draws: DrawRange[] = [];
    for (const { batch, add } of texts) {
      const first = indices.length;
      add((label, ax, ay, x0, y0, x1, y1, x2, y2, x3, y3, u, v, w, h) => {
        vertices.reserve(4 * textStride);
        const at = vertices.length / textStride;
        const corner = (x: number, y: number, tx: number, ty: number) => {
          const o = vertices.length / 2;
          vertices.i16[o] = ax;
          vertices.i16[o + 1] = ay;
          vertices.i16[o + 2] = x;
          vertices.i16[o + 3] = y;
          vertices.u16[o + 4] = tx;
          vertices.u16[o + 5] = ty;
          vertices.u16[o + 6] = label;
          vertices.u16[o + 7] = batch;
          vertices.length += textStride;
        };
        corner(x0, y0, u, v);
        corner(x1, y1, u + w, v);
        corner(x2, y2, u, v + h);
        corner(x3, y3, u + w, v + h);
        indices.triangle(at, at + 1, at + 2);
        indices.triangle(at + 1, at + 3, at + 2);
      });
      draws.push({ batch, first, count: indices.length - first });
    }
    this.steps.push({ vertices: vertices.done(), indices: indices.done(vertices.length / textStride), draws });
  }

  done(header: TileHeader): DecodedTile {
    const { fills, strip } = this;
    return {
      header,
      fill: { vertices: fills.done(), indices: this.fillIndices.done(fills.length / fillStride), draws: this.fillDraws },
      line: { ...strip.done(), draws: this.lineDraws },
      steps: this.steps,
    };
  }
}

/** Adds a letter: its label, the label's anchor, its corners (top left, top right, bottom left, bottom right), its place in the atlas. */
export type AddLetter = (
  label: number,
  ax: number,
  ay: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  u: number,
  v: number,
  w: number,
  h: number,
) => void;

export function decodeTile(data: ArrayBuffer, { batches, letters }: Pick<Manifest, "batches" | "letters">): DecodedTile {
  const view = new DataView(data);
  if (view.getUint32(0, true) !== magic) throw new Error("Not a baked tile");
  const length = view.getUint32(4, true);
  const bytes = new Uint8Array(data);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as TileHeader;
  const base = 8 + length;
  const reader = new StreamReader(bytes);
  const tile = new TileBuilder(batches, header.z);
  // What each batch or line is read into, before it's built.
  let points = new Int32Array(8192);
  let indices = new Int32Array(8192);

  for (const ref of header.fills) {
    reader.at = base + ref.at;
    const values = reader.uint() * 2;
    if (points.length < values) points = new Int32Array(values);
    let x = 0;
    let y = 0;
    for (let i = 0; i < values; i += 2) {
      points[i] = x += reader.int();
      points[i + 1] = y += reader.int();
    }
    // A polygon has two triangles fewer than points, and two more for each hole: never two a point.
    if (indices.length < values * 3) indices = new Int32Array(values * 3);
    let indexCount = 0;
    readTriangles(
      () => reader.uint(),
      (a, b, c) => {
        indices[indexCount++] = a;
        indices[indexCount++] = b;
        indices[indexCount++] = c;
      },
    );
    tile.fill(ref.batch, points, values, indices, indexCount);
  }

  for (const ref of header.lines) {
    reader.at = base + ref.at;
    tile.lines(ref.batch, (line) => {
      const count = reader.uint();
      let x = 0;
      let y = 0;
      for (let p = 0; p < count; p++) {
        const head = reader.uint();
        const values = (head >>> 1) * 2;
        if (points.length < values) points = new Int32Array(values);
        for (let i = 0; i < values; i += 2) {
          points[i] = x += reader.int();
          points[i + 1] = y += reader.int();
        }
        line(points, values, (head & 1) === 1);
      }
    });
  }

  for (const step of header.steps)
    // Layer by layer, as MapLibre draws them.
    tile.step(
      [...step.texts]
        .sort((a, b) => batches[a.batch].order - batches[b.batch].order)
        .map((ref) => ({
          batch: ref.batch,
          add: (letter) => {
            reader.at = base + ref.at;
            const count = reader.uint();
            let ax = 0;
            let ay = 0;
            for (let i = 0; i < count; i++) {
              const label = reader.uint();
              const head = reader.uint();
              const upright = (head & 1) === 1;
              let x = 0;
              let y = 0;
              for (let l = head >>> 1; l > 0; l--) {
                // Upright, a label's letters share its anchor, and each is its own size.
                if (!upright || l === head >>> 1) {
                  ax += reader.int();
                  ay += reader.int();
                }
                const at = reader.uint() * 4;
                const u = letters[at];
                const v = letters[at + 1];
                const w = letters[at + 2];
                const h = letters[at + 3];
                if (!upright) {
                  letter(label, ax, ay, reader.int(), reader.int(), reader.int(), reader.int(), reader.int(), reader.int(), reader.int(), reader.int(), u, v, w, h);
                  continue;
                }
                x += reader.int();
                y += reader.int();
                const right = x + w * offsetScale;
                const bottom = y + h * offsetScale;
                letter(label, ax, ay, x, y, right, y, x, bottom, right, bottom, u, v, w, h);
              }
            }
          },
        })),
    );
  return tile.done(header);
}

// ---------------------------------------------------------------------------
// Lines into strips.

/** Up to this long a round join is drawn as a miter (MapLibre's roundLimit). */
const roundLimit = 1.05;
/** A line this many CSS pixels wide, or less, has its corners cut (`TileBuilder.thin`). */
const thinWidth = 2;
/** The zoom of the deepest tiles, OpenFreeMap's, drawn on to the map's deepest. */
const deepestTiles = 14;
/** The longest extrusion 8 bits hold. */
const longestMiter = 127 / extrusionScale;

/** A line being added: its points, and each segment's direction and length. Kept between lines, so adding one makes no arrays. */
const scratch = { x: new Float64Array(1024), y: new Float64Array(1024), dx: new Float64Array(1024), dy: new Float64Array(1024), length: new Float64Array(1024) };
function scratchFor(points: number) {
  if (scratch.x.length < points) for (const key of ["x", "y", "dx", "dy", "length"] as const) scratch[key] = new Float64Array(points * 2);
  return scratch;
}

/**
 * Lines as strips of quads, a pair of vertices either side at each point,
 * joined as their layer says (a miter longer than its limit bevelled), their
 * ends capped. Round joins are fans of a few triangles. Each vertex carries
 * its extrusion (in half-widths) and its side's distance from the middle,
 * for the edges' antialiasing.
 */
export class LineStrip {
  private vertices = new Vertices(1 << 16);
  readonly indices = new Indices(1 << 14);
  vertexCount = 0;
  /** The batch the lines added are in (a tile's). */
  batch = 0;
  private x = 0;
  private y = 0;
  private distance = 0;
  /** A vertex's bytes: tiles' positions are 16-bit; the projects' (`float`), 32-bit floats. */
  readonly stride: number;

  constructor(private float = false) {
    this.stride = float ? floatLineStride : lineStride;
  }

  done(): MeshData {
    return { vertices: this.vertices.done(), indices: this.indices.done(this.vertexCount) };
  }

  private vertex(ex: number, ey: number, side: number, along = 0) {
    const { vertices, stride } = this;
    vertices.reserve(stride);
    const o = vertices.length;
    if (this.float) {
      const { f32, i16 } = vertices;
      const f = o / 4;
      const s = o / 2;
      f32[f] = this.x;
      f32[f + 1] = this.y;
      i16[s + 4] = Math.round(ex * extrusionScale);
      i16[s + 5] = Math.round(ey * extrusionScale);
      i16[s + 6] = side;
      i16[s + 7] = along;
      f32[f + 4] = this.distance;
    } else {
      const { i8, i16, u16 } = vertices;
      const s = o / 2;
      i16[s] = this.x;
      i16[s + 1] = this.y;
      i8[o + 4] = Math.round(ex * extrusionScale);
      i8[o + 5] = Math.round(ey * extrusionScale);
      i8[o + 6] = side;
      i8[o + 7] = along;
      u16[s + 4] = Math.round(this.distance) & 0xffff;
      u16[s + 5] = this.batch;
    }
    vertices.length += stride;
    return this.vertexCount++;
  }

  /**
   * A round join at the current point: a fan from angle `from` turning by
   * `sweep`, between two vertices made already, and what's between them and
   * the corner's inside.
   */
  private arc(from: number, sweep: number, fromIndex: number, toIndex: number, inside: number) {
    const center = this.vertex(0, 0, 0);
    this.indices.triangle(inside, fromIndex, center);
    this.indices.triangle(inside, center, toIndex);
    const steps = Math.max(1, Math.min(6, Math.ceil(Math.abs(sweep) / (Math.PI / 4))));
    let last = fromIndex;
    for (let s = 1; s < steps; s++) {
      const angle = from + (sweep * s) / steps;
      const index = this.vertex(Math.cos(angle), Math.sin(angle), 1);
      this.indices.triangle(center, last, index);
      last = index;
    }
    this.indices.triangle(center, last, toIndex);
  }

  /** Adds a line: `values` numbers of `points`, x and y in turn. */
  add(points: ArrayLike<number>, values: number, join: "miter" | "bevel" | "round", cap: "butt" | "round" | "square", miterLimit: number, closed: boolean) {
    const { x: px, y: py, dx, dy, length: lengths } = scratchFor(values / 2);
    // Repeated points out.
    let count = 0;
    for (let i = 0; i < values; i += 2)
      if (!count || points[i] !== px[count - 1] || points[i + 1] !== py[count - 1]) {
        px[count] = points[i];
        py[count++] = points[i + 1];
      }
    if (closed && count > 3 && px[0] === px[count - 1] && py[0] === py[count - 1]) count--;
    else closed = false;
    if (count < 2) return;
    const segments = closed ? count : count - 1;
    for (let i = 0; i < segments; i++) {
      const j = i + 1 === count ? 0 : i + 1;
      const ddx = px[j] - px[i];
      const ddy = py[j] - py[i];
      const length = Math.sqrt(ddx * ddx + ddy * ddy);
      dx[i] = ddx / length;
      dy[i] = ddy / length;
      lengths[i] = length;
    }
    const { indices } = this;
    // No longer than the vertices can say.
    const longest = this.float ? miterLimit : Math.min(miterLimit, longestMiter);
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
          indices.triangle(capLeft, capRight, left);
          indices.triangle(capRight, right, left);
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
        const bl = Math.sqrt(bx * bx + by * by);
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
        if (dot > 0.97 || (round ? miter < roundLimit : miter <= longest)) {
          const left = this.vertex(ux * miter, uy * miter, 1);
          const right = this.vertex(-ux * miter, -uy * miter, -1);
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
          if (round) {
            const from = Math.atan2(sign * n0y, sign * n0x);
            let sweep = Math.atan2(sign * n1y, sign * n1x) - from;
            while (sweep > Math.PI) sweep -= 2 * Math.PI;
            while (sweep < -Math.PI) sweep += 2 * Math.PI;
            this.arc(from, sweep, outIn, outOut, innerIndex);
          } else indices.triangle(innerIndex, outIn, outOut);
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
        indices.triangle(fromLeft, fromRight, endLeft);
        indices.triangle(fromRight, endRight, endLeft);
      }
      if (i === 0) {
        firstLeft = endLeft;
        firstRight = endRight;
      }
      fromLeft = startLeft;
      fromRight = startRight;
    }
    if (closed) {
      indices.triangle(fromLeft, fromRight, firstLeft);
      indices.triangle(fromRight, firstRight, firstLeft);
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
