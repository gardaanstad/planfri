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
import { Indices, LineStrip, lineStride, type MeshData, roundLimit, Vertices } from "./line-strip";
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

/** What the files are written as: raised as that changes, so code doesn't read a bake made for another. */
export const bakeVersion = 5;

export type Manifest = {
  version: number;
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

export { atlasFile, lettersFile, streetFonts, streetsFile } from "./baked-files";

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
    /** By its index, the boxes a street's name takes along the street close in (vector/labels.ts's `Placed`). */
    chains?: Record<number, number[]>;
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
/** Text vertices: anchor x, y (i16), offset x, y (i16, 1/8 px at 24 px), atlas u, v (u16), label (u16), batch (u16). */
export const textStride = 16;
export const offsetScale = 8;

/** A line this many CSS pixels wide, or less, has its corners cut (`TileBuilder.thin`). */
const thinWidth = 2;
/** The zoom of the deepest tiles, OpenFreeMap's, drawn on to the map's deepest. */
const deepestTiles = 14;

/**
 * How many columns the deepest tiles' largest batches lie in, one after
 * another, and how many indices a batch has at least for it: such a tile is
 * drawn up to thirty times as wide as a phone, all of its houses and their
 * edges with it, and by its columns those in sight are still one draw. A
 * lesser batch is drawn whole, in one with those before and after it.
 */
export const tileColumns = 16;
const leastInColumns = 12_000;
/**
 * A batch's draw: a range of indices. `columns`, where it lies in columns:
 * for each, the first index of what reaches it or past it, then where what
 * begins in it or before it ends.
 */
export type DrawRange = { batch: number; first: number; count: number; columns?: Uint32Array };

/** The part of a draw in some of its tile's columns, from one to another. */
export function inColumns({ first, count, columns }: DrawRange, from: number, to: number): [first: number, count: number] {
  if (!columns) return [first, count];
  const start = columns[from * 2];
  return [start, Math.max(0, columns[to * 2 + 1] - start)];
}

/** Lays draws' triangles in columns, from left to right by where each begins. Within a batch, all of one look, it makes no difference which is over which. */
function layInColumns({ vertices, indices }: MeshData, stride: number, draws: DrawRange[], extent: number) {
  const places = new Int16Array(vertices);
  const step = stride / 2;
  const columnOf = (x: number) => Math.max(0, Math.min(tileColumns - 1, Math.floor((x / extent) * tileColumns)));
  for (const draw of draws) {
    const { first, count } = draw;
    if (count < leastInColumns) continue;
    const triangles = count / 3;
    const begins = new Uint8Array(triangles);
    /** By column, how many triangles begin in it, and how far right any of them reaches. */
    const [counts, reaches] = [new Uint32Array(tileColumns), new Uint8Array(tileColumns)];
    for (let t = 0, i = first; t < triangles; t++, i += 3) {
      const a = places[indices[i] * step];
      const b = places[indices[i + 1] * step];
      const c = places[indices[i + 2] * step];
      const column = (begins[t] = columnOf(Math.min(a, b, c)));
      counts[column]++;
      reaches[column] = Math.max(reaches[column], columnOf(Math.max(a, b, c)));
    }
    const ends = new Uint32Array(tileColumns);
    const next = new Uint32Array(tileColumns);
    for (let column = 0, at = first; column < tileColumns; column++) {
      next[column] = at;
      ends[column] = at += counts[column] * 3;
    }
    const starts = next.slice();
    const before = indices.slice(first, first + count);
    for (let t = 0; t < triangles; t++) {
      const at = next[begins[t]];
      next[begins[t]] += 3;
      for (let k = 0; k < 3; k++) indices[at + k] = before[t * 3 + k];
    }
    draw.columns = new Uint32Array(tileColumns * 2);
    for (let column = 0; column < tileColumns; column++) {
      let from = 0;
      while (from < column && (!counts[from] || reaches[from] < column)) from++;
      draw.columns[column * 2] = starts[from];
      draw.columns[column * 2 + 1] = ends[column];
    }
  }
}

export type DecodedTile = {
  header: TileHeader;
  fill: MeshData & { draws: DrawRange[] };
  line: MeshData & { draws: DrawRange[] };
  steps: (MeshData & { draws: DrawRange[] })[];
};

/** The buffers a decoded tile is made of, to hand over to another thread rather than copy. */
export const tileBuffers = (tile: DecodedTile): Transferable[] =>
  [tile.fill, tile.line, ...tile.steps].flatMap((mesh) => [mesh.vertices, mesh.indices.buffer as ArrayBuffer]);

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
    const fill = { vertices: fills.done(), indices: this.fillIndices.done(fills.length / fillStride), draws: this.fillDraws };
    const line = { ...strip.done(), draws: this.lineDraws };
    if (this.z >= deepestTiles) {
      layInColumns(fill, fillStride, fill.draws, header.extent);
      layInColumns(line, lineStride, line.draws, header.extent);
    }
    return { header, fill, line, steps: this.steps };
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
