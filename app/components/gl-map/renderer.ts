/**
 * The map's own renderer: the baked overview (app/lib/baked-tiles.ts) drawn
 * with WebGL2, a handful of small programs and no style to read: each
 * tile's polygons, lines and placed labels uploaded as they come, drawn in
 * the style's order with colours sampled for the zoom and the tone. Works
 * on a page's canvas or in a worker's OffscreenCanvas alike.
 */
import earcut from "earcut";
import {
  type BatchDef,
  colorAt,
  type DecodedTile,
  decodeTile,
  type DrawRange,
  type TileHeader,
  floatLineStride,
  LineStrip,
  lineStride,
  type Manifest,
  sampleAt,
  textStride,
  type Tone,
} from "../../lib/baked-tiles";
import { type Band, bandWidth } from "./band";
import { type Camera, keyOf, pointOfWorld, type TileKey, tileTransform, tilesFor, worldOfPoint } from "./camera";
import { GroundDashes } from "./dashes";
import type { AtlasUpload } from "./glyphs";
import * as shaders from "./shaders";
import { type TransitEdge, type TransitKind, type TransitLook, TransitLines } from "./transit";
import { ImageLayer, type ImagePlacement, type MapImage } from "./images";
import type { FromTiles, ToTiles } from "./tile-worker";
import type { FromDecoder, ToDecoder } from "./decode-worker";
import { type NumberedRoad, type PlacedSign, placeSigns, roadSignId } from "../road-style";

/** OpenFreeMap's deepest tiles (MapLibre's zoom), drawn larger beyond. */
const streetMaxZoom = 14;
/** The street map's letters' atlas, as the tile worker packs it (tile-worker.ts). */
const streetAtlasSize = { width: 1024, height: 1024 };
/** The road plates' atlas. */
const plateAtlasSize = { width: 1024, height: 512 };
/** Room kept round a plate, as MapLibre's `icon-padding`. */
const platePadding = 4;
/**
 * The labels the plates are placed after, as the style orders them: over
 * the names of suburbs and villages, under those of towns and cities
 * (road-style.ts's `withRoadSignsOrdered`).
 */
const platesUnder = "place_town";

/** A road plate's image, drawn by the page (which has the fonts): at `ratio` pixels a CSS pixel. */
export type PlateImage = { id: string; bitmap: ImageBitmap; ratio: number };

type Program = { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null>; attributes: Record<string, number> };

type Box = [number, number, number, number];

type GpuMesh = { vao: WebGLVertexArrayObject; indexType: number; buffers: WebGLBuffer[]; count: number };

type GpuTile = {
  key: TileKey;
  /** What's kept of it once on the GPU: its header and its labels' draws, not its vertices. */
  decoded: { header: TileHeader; steps: { draws: DrawRange[] }[] };
  /** What its draws' batches are: the baked overview's, or the street map's as the tile worker made them. */
  batches: BatchDef[];
  /** Where it came from: baked, or made by a tile worker, its labels' letters in that worker's atlas. */
  source: TileSource;
  fill: GpuMesh | null;
  line: GpuMesh | null;
  steps: { mesh: GpuMesh | null; labels: WebGLTexture }[];
  /**
   * Each step's labels as the map's groups leave them: shown (1) or hidden
   * (0), and moved to another anchor by (x, y, 24px units); four floats a label.
   */
  shown: Float32Array[];
  /** Draws merged in the style's order. */
  draws: { kind: "fill" | "line"; batch: number; first: number; count: number }[];
  used: number;
  /** Not drawn yet: its first draw uploads its buffers on the GPU. */
  fresh: boolean;
  /** The step whose labels show, the one fading out, and since when (labels fade as MapLibre's do). */
  labelStep: { current: number; previous: number | null; since: number } | null;
};

/** Where a tile came from: baked, or made by the street map's tile worker (tile-worker.ts). */
type TileSource = "baked" | "streets";
/** The tile worker: the tiles waited for from it, and the batches and letters (in an atlas of its own) it has sent. */
type Maker = {
  worker: Worker;
  /** By the number each tile was asked for under: one asked for again after it was let go is a new ask. */
  waiting: Map<number, (tile: DecodedTile | null, retry: boolean) => void>;
  batches: BatchDef[];
  atlas: WebGLTexture | null;
};

/** The ground with no base map (the specs' builds), in each tone: the overview's land. */
const plainGround: Record<Tone, number[]> = { light: [0.949, 0.949, 0.937, 1], dark: [0.067, 0.071, 0.071, 1] };

/** Whether the renderer runs on the page's thread, rather than in a worker. */
const onPage = typeof document !== "undefined";

/** How long labels take to fade in or out, in milliseconds. */
let labelFade = 200;

/** A colour, each part from 0 to 1, alpha not multiplied in. */
type Rgba = [number, number, number, number];

/**
 * A project's shape: its points on the world (zoom 0's pixels, x and y in
 * turn), an area's ring closed on itself. `key` names it: a key's points are
 * uploaded once, and drawn by the strokes naming it.
 */
export type Geometry = { key: string; area: boolean; points: number[] };

/** One stroke or fill of a project's shape, in the order drawn (project-paint.ts). */
export type ProjectStroke = {
  key: string;
  fill: boolean;
  color: Rgba;
  opacity: number;
  /** In CSS pixels; a district band's follows the zoom (`band`). */
  width: number;
  /** On and off in CSS pixels, held to the ground between whole zooms (dashes.ts). */
  dashes?: [number, number];
  join: "round" | "miter";
  cap: "round" | "butt";
  /** A district's band: its width and its offset inward follow the zoom. */
  band?: Band;
};

/** A project's dot, as MapLibre's circles: a disc ringed by its stroke, at its place on the world. */
export type ProjectDot = {
  x: number;
  y: number;
  color: Rgba;
  opacity: number;
  radius: number;
  strokeColor: Rgba;
  strokeOpacity: number;
  strokeWidth: number;
};

/**
 * A project's shape on the GPU, its points from an origin in 65536ths of
 * zoom 0's pixel: its fill, and its lines by their joins and caps, made as
 * they're first drawn.
 */
type GpuShape = {
  origin: [number, number];
  /** Its extent on the world (zoom 0's pixels): what lies out of the view isn't drawn. */
  box: [number, number, number, number];
  xs: Float64Array;
  ys: Float64Array;
  area: boolean;
  strips: Map<string, GpuMesh | null>;
  fill: GpuMesh | null;
};
const shapeUnits = 65536;

/**
 * Something the base map's labels keep clear of, the map's groups and dots:
 * where it stands on the world (zoom 0's pixels), and its box round that
 * point on screen, in CSS pixels.
 */
export type Mark = [x: number, y: number, x1: number, y1: number, x2: number, y2: number];

/** The deepest of a tile's label steps at or above the view's zoom (MapLibre's): its own, its half step, and the deepest tiles' on past them. */
function stepAt(header: TileHeader, glZoom: number) {
  let at = 0;
  header.steps.forEach((step, index) => {
    if (step.zoom <= glZoom + 1e-6) at = index;
  });
  return at;
}

const premultiply = ([r, g, b, a]: number[], opacity = 1): [number, number, number, number] => {
  const alpha = a * opacity;
  return [r * alpha, g * alpha, b * alpha, alpha];
};

/**
 * A file of the baked map's, read whole, asked for again after a failure
 * (twice at most), past the cache.
 */
async function read<T>(url: string, body: (response: Response) => Promise<T>, tries = 3): Promise<T> {
  try {
    const response = await fetch(url, tries < 3 ? { cache: "no-cache" } : undefined);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return await body(response);
  } catch (error) {
    if (tries <= 1) throw error;
    await new Promise((resolve) => setTimeout(resolve, 200));
    return read(url, body, tries - 1);
  }
}

/** The baked map's manifest and glyph atlas. */
export function readBase(base: string) {
  return Promise.all([
    read(`${base}manifest.json`, (response) => response.json() as Promise<Manifest>),
    // Read as bytes, not as a blob: Chromium fails a blob read of a response
    // the page's preload of it (server/production.ts) is still bringing in,
    // as that comes in ("Failed to fetch"), and the atlas then came again
    // over the network: on a phone, the map's code is often in first.
    read(`${base}glyphs.png`, (response) =>
      response
        .arrayBuffer()
        .then((bytes) => createImageBitmap(new Blob([bytes]), { premultiplyAlpha: "none", colorSpaceConversion: "none" })),
    ),
  ]);
}

/** A tile there's none of: not baked, or none in the source there (the open sea). */
class NoTile extends Error {}

/**
 * Uniforms set only as their values change, for a stretch of drawing in
 * which nothing else sets them: the base map's tiles set the same few
 * hundreds of times a frame.
 */
class Uniforms {
  private last = new Map<WebGLUniformLocation, number[]>();
  constructor(private gl: WebGL2RenderingContext) {}
  private same(at: WebGLUniformLocation, a: number, b: number, c: number, d: number) {
    const values = this.last.get(at);
    if (values && values[0] === a && values[1] === b && values[2] === c && values[3] === d) return true;
    if (values) {
      values[0] = a;
      values[1] = b;
      values[2] = c;
      values[3] = d;
    } else this.last.set(at, [a, b, c, d]);
    return false;
  }
  f1(at: WebGLUniformLocation | null, a: number) {
    if (at && !this.same(at, a, 0, 0, 0)) this.gl.uniform1f(at, a);
  }
  f2(at: WebGLUniformLocation | null, a: number, b: number) {
    if (at && !this.same(at, a, b, 0, 0)) this.gl.uniform2f(at, a, b);
  }
  f4(at: WebGLUniformLocation | null, a: number, b: number, c: number, d: number) {
    if (at && !this.same(at, a, b, c, d)) this.gl.uniform4f(at, a, b, c, d);
  }
}

/** Boxes placed, found by the grid cells they cover. */
class BoxGrid {
  private cells = new Map<number, Box[]>();
  private keys(box: Box) {
    const keys: number[] = [];
    const size = 128;
    for (let x = Math.floor(box[0] / size); x <= Math.floor(box[2] / size); x++)
      for (let y = Math.floor(box[1] / size); y <= Math.floor(box[3] / size); y++) keys.push(x * 1_000_003 + y);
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

export class GlRenderer {
  private gl: WebGL2RenderingContext;
  private programs!: Record<"fill" | "line" | "text" | "dot" | "icon" | "raster" | "transit" | "image", Program>;
  private manifest: Manifest | null = null;
  private atlas: WebGLTexture | null = null;
  private tiles = new Map<string, GpuTile>();
  /** Tiles being fetched or made, each with what stops it once the view no longer needs it. */
  private loading = new Map<string, { source: TileSource; cancel: () => void }>();
  private missing = new Set<string>();
  private queue: TileKey[] = [];
  /**
   * Loads under way from each source: the street map's tiles, slow to
   * fetch and make, don't hold up the baked overview's, which the map
   * falls back on as it zooms out.
   */
  private inFlight: Record<TileSource, number> = { baked: 0, streets: 0 };
  private tone: Tone = "light";
  private camera: Camera = { x: 128, y: 128, zoom: 4, width: 1, height: 1 };
  private dpr = 1;
  /** Dashed lines' patterns, held to the ground as the map zooms. */
  private groundDashes = new GroundDashes();
  private dots: { buffer: WebGLBuffer; vao: WebGLVertexArrayObject; count: number } | null = null;
  private dotCount = 0;
  private hiddenNames = new Set<string>();
  private marks: Mark[] = [];
  private labelsStale = true;
  /** Whether the view has been drawn whole once. */
  private shownOnce = false;
  /** Whether the programs are made (and the base map's manifest and letters read, if it has one). */
  private started = false;
  private frameCount = 0;
  /** Called when something new can be drawn (a tile in). */
  onChange: () => void = () => {};
  /** Its context is lost: it draws no more. */
  onLost: () => void = () => {};

  /** `base` is where the baked base map is served; null draws none (the specs' builds). */
  constructor(
    private canvas: HTMLCanvasElement | OffscreenCanvas,
    private base: string | null,
  ) {
    const gl = canvas.getContext("webgl2", {
      antialias: true,
      alpha: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error("No WebGL2");
    this.gl = gl;
    // The browser took the context (a driver reset, a phone short of
    // memory), and all that was drawn with: whoever made this puts another
    // map in its place.
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.onLost();
    });
  }

  /**
   * The manifest and the glyph atlas read (or as given, read by the page for
   * a worker; null with no base map), the programs compiled in parallel.
   */
  async init(given?: { manifest: Manifest; atlas: ImageBitmap } | null) {
    // Compiled together: the driver can work on all of them at once.
    const pending = {
      fill: this.compile(shaders.fillVertex, shaders.fillFragment),
      line: this.compile(shaders.lineVertex, shaders.lineFragment),
      text: this.compile(shaders.textVertex, shaders.textFragment),
      dot: this.compile(shaders.dotVertex, shaders.dotFragment),
      icon: this.compile(shaders.iconVertex, shaders.iconFragment),
      raster: this.compile(shaders.rasterVertex, shaders.rasterFragment),
      transit: this.compile(shaders.transitVertex, shaders.transitFragment),
      image: this.compile(shaders.imageVertex, shaders.imageFragment),
    };
    const read = given !== undefined ? given : this.base ? await readBase(this.base).then(([manifest, atlas]) => ({ manifest, atlas })) : null;
    this.programs = Object.fromEntries(Object.entries(pending).map(([name, make]) => [name, make()])) as never;
    if (read) this.useBase(read.manifest, read.atlas);
    if (this.pendingGeometries) this.setGeometries(this.pendingGeometries);
    this.pendingGeometries = null;
    if (this.pendingDraws) this.setProjectDraws(this.pendingDraws.strokes, this.pendingDraws.dots);
    this.pendingDraws = null;
    for (const [kind, edges] of Object.entries(this.pendingTransit)) this.setTransit(edges ?? null, kind as TransitKind);
    this.pendingTransit = {};
    if (this.pendingImages.images.length) this.addImages(this.pendingImages.images);
    if (this.pendingImages.placement) this.placeImages(this.pendingImages.placement);
    this.pendingImages = { images: [], placement: null };
    this.started = true;
  }

  private useBase(manifest: Manifest, atlas: ImageBitmap) {
    const gl = this.gl;
    this.manifest = manifest;
    this.startDecoder(manifest);
    this.atlas = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, atlas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    atlas.close();
  }

  /** Starts compiling a program; the returned function links it once needed. */
  private compile(vertex: string, fragment: string): () => Program {
    const gl = this.gl;
    const program = gl.createProgram()!;
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    return () => {
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Link failed");
      const uniforms: Program["uniforms"] = {};
      const attributes: Program["attributes"] = {};
      for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
        const name = gl.getActiveUniform(program, i)!.name;
        uniforms[name] = gl.getUniformLocation(program, name);
      }
      for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_ATTRIBUTES); i++) {
        const name = gl.getActiveAttrib(program, i)!.name;
        attributes[name] = gl.getAttribLocation(program, name);
      }
      return { program, uniforms, attributes };
    };
  }

  get ready() {
    return this.started;
  }

  /** Whether it draws the street map past the baked overview (the bake wrote its style). */
  get streetsDrawn() {
    return Boolean(this.manifest?.streets);
  }

  /** Stops the tile worker; the canvas and its context go with the page's own. */
  destroy() {
    this.streetMaker?.worker.terminate();
    this.streetMaker = null;
    this.decoder?.worker.terminate();
    this.decoder = null;
  }

  setTone(tone: Tone) {
    if (tone === this.tone) return;
    this.tone = tone;
    // The plates in the tone's colours.
    this.signsVersion++;
    this.labelsStale = true;
  }

  /** Labels appear at once where motion is reduced. */
  setReducedMotion(reduced: boolean) {
    labelFade = reduced ? 0 : 200;
    this.groundDashes.fade = reduced ? 0 : 300;
  }

  setSize(width: number, height: number, dpr: number) {
    this.dpr = dpr;
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  setCamera(camera: Camera) {
    // Labels and marks move together as the map pans: only a zoom moves them apart.
    if (camera.zoom !== this.camera.zoom) this.labelsStale = true;
    this.camera = camera;
  }

  /** City labels the map's groups name, and boxes its groups and dots take: labels under them hide. */
  setHidden(names: Set<string>, marks: Mark[]) {
    this.hiddenNames = names;
    this.marks = marks;
    this.marksVersion++;
    this.labelsStale = true;
  }
  private marksVersion = 0;
  /** The tiles drawn last frame, by key. */
  private drawnKey = "";

  // -------------------------------------------------------------------------
  // Tiles.

  /**
   * MapLibre's zoom the view's tiles are at: the baked overview's, and past
   * its deepest the street map's, made as they're needed. Drawn larger past
   * the deepest of those.
   */
  private tileZoom() {
    const manifest = this.manifest!;
    const z = Math.floor(this.camera.zoom - 1);
    if (manifest.streets && z > manifest.maxZoom) return Math.min(streetMaxZoom, z);
    return Math.max(manifest.minZoom, Math.min(manifest.maxZoom, z));
  }

  private want(key: TileKey) {
    const name = keyOf(key);
    if (this.tiles.has(name) || this.loading.has(name) || this.missing.has(name)) return;
    if ((this.retryAt.get(name) ?? 0) > performance.now()) return;
    if (!this.queue.some((other) => keyOf(other) === name)) this.queue.push(key);
    this.pump();
  }

  /**
   * The tiles the view needs, and the coarse ones kept under it to fall
   * back on: those queued or loading for an earlier view and no longer
   * needed are let go.
   */
  private needed = new Set<string>();
  /** Tiles that failed for a while (not for want of one), and when to ask for them again. */
  private retryAt = new Map<string, number>();

  /**
   * The view's tiles, and the coarse tiles under them, made ready first
   * and kept, so a zoom out or a pan past what's loaded shows a blurred
   * map rather than none: the baked overview's deepest under the street
   * map, else three zooms up. MapLibre keeps parents and children likewise.
   */
  private wanted() {
    const manifest = this.manifest!;
    const z = this.tileZoom();
    const ideal = tilesFor(this.camera, z, 32);
    const coarseZoom = z > manifest.maxZoom ? manifest.maxZoom : Math.max(manifest.minZoom, z - 3);
    const coarse = coarseZoom < z ? tilesFor(this.camera, coarseZoom, 32) : [];
    this.needed = new Set([...ideal, ...coarse].map(keyOf));
    // Loads for an earlier view stop, making room for this one's.
    let cancelled = false;
    for (const [name, load] of this.loading)
      if (!this.needed.has(name)) {
        load.cancel();
        cancelled = true;
      }
    if (cancelled) this.pump();
    return { ideal, coarse };
  }

  private pump() {
    for (let i = 0; i < this.queue.length; ) {
      const key = this.queue[i];
      const name = keyOf(key);
      if (!this.needed.has(name) || this.tiles.has(name) || this.loading.has(name)) {
        this.queue.splice(i, 1);
        continue;
      }
      const source: TileSource = key.z > this.manifest!.maxZoom ? "streets" : "baked";
      if (this.inFlight[source] >= 6) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      this.start(key, source);
    }
  }

  private start(key: TileKey, source: TileSource) {
    const name = keyOf(key);
    const controller = new AbortController();
    let settled = false;
    const release = () => {
      if (settled) return false;
      settled = true;
      this.inFlight[source]--;
      this.loading.delete(name);
      return true;
    };
    this.inFlight[source]++;
    this.loading.set(name, {
      source,
      cancel: () => {
        release();
        controller.abort();
      },
    });
    void this.load(key, controller.signal)
      .then(
        () => {
          this.retryAt.delete(name);
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          if (error instanceof NoTile) {
            this.missing.add(name);
            return;
          }
          // Asked for again in a while, the map drawn again then.
          this.retryAt.set(name, performance.now() + 2000);
          setTimeout(() => this.onChange(), 2100);
        },
      )
      .finally(() => {
        if (!release()) return;
        this.pump();
        this.onChange();
      });
  }

  private async load(key: TileKey, signal: AbortSignal) {
    const name = keyOf(key);
    if (key.z > this.manifest!.maxZoom) return this.make(key, signal);
    if (!this.manifest!.tiles.includes(name)) throw new NoTile();
    if (this.decoder?.ready) return this.decodeApart(key, this.decoder, signal);
    const response = await fetch(`${this.base}tiles/${name}.pft`, { signal });
    if (response.status >= 400 && response.status < 500) throw new NoTile();
    if (!response.ok || !response.body) throw new Error(`${name}: ${response.status}`);
    const data = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    signal.throwIfAborted();
    this.upload(key, decodeTile(data, this.manifest!.batches), this.manifest!.batches, "baked");
  }

  // -------------------------------------------------------------------------
  // The baked overview's tiles decoded in a worker of their own, once it's
  // up (decode-worker.ts): before then, here.

  private decoder: { worker: Worker; ready: boolean; waiting: Map<number, (message: Extract<FromDecoder, { type: "tile" }>) => void> } | null = null;
  private decodeId = 0;

  private startDecoder(manifest: Manifest) {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./decode-worker.ts", import.meta.url), { type: "module" });
    } catch {
      return;
    }
    const decoder = { worker, ready: false, waiting: new Map<number, (message: Extract<FromDecoder, { type: "tile" }>) => void>() };
    worker.onmessage = (event: MessageEvent<FromDecoder>) => {
      const message = event.data;
      if (message.type === "ready") decoder.ready = true;
      else {
        decoder.waiting.get(message.id)?.(message);
        decoder.waiting.delete(message.id);
      }
    };
    // Its code failing to load or run: the tiles waited for are asked for
    // again later, decoded here.
    worker.onerror = () => {
      worker.terminate();
      if (this.decoder === decoder) this.decoder = null;
      for (const done of decoder.waiting.values()) done({ type: "tile", id: 0, tile: null });
      decoder.waiting.clear();
    };
    worker.postMessage({ type: "init", batches: manifest.batches } satisfies ToDecoder);
    this.decoder = decoder;
  }

  private decodeApart(key: TileKey, decoder: NonNullable<GlRenderer["decoder"]>, signal: AbortSignal) {
    const id = ++this.decodeId;
    const url = new URL(`${this.base}tiles/${keyOf(key)}.pft`, location.href).href;
    return new Promise<void>((resolve, reject) => {
      decoder.waiting.set(id, ({ tile, none }) => {
        if (!tile) return reject(none ? new NoTile() : new Error(`${keyOf(key)}: failed`));
        this.upload(key, tile, this.manifest!.batches, "baked");
        resolve();
      });
      signal.addEventListener(
        "abort",
        () => {
          if (!decoder.waiting.delete(id)) return;
          decoder.worker.postMessage({ type: "cancel", id } satisfies ToDecoder);
          reject(signal.reason);
        },
        { once: true },
      );
      decoder.worker.postMessage({ type: "tile", id, url } satisfies ToDecoder);
    });
  }

  // -------------------------------------------------------------------------
  // The street map's tiles past the overview, made in a worker as they're
  // needed, with its own batches and letters.

  private streetMaker: Maker | null = null;

  /** The street map's tile worker, started as its tiles are first needed. */
  private maker() {
    if (this.streetMaker) return this.streetMaker;
    const worker = new Worker(new URL("./tile-worker.ts", import.meta.url), { type: "module" });
    const maker: Maker = { worker, waiting: new Map(), batches: [], atlas: null };
    worker.onmessage = (event: MessageEvent<FromTiles>) => {
      const message = event.data;
      // Its batches and letters first: the tile's draws name them.
      maker.batches.push(...message.batches);
      if (message.glyphs.length) this.uploadGlyphs(maker, message.glyphs);
      maker.waiting.get(message.id)?.(message.tile, message.retry ?? false);
      maker.waiting.delete(message.id);
    };
    // Its code failing to load or run: the tiles waited for are asked for
    // again later, from a worker started afresh.
    worker.onerror = () => {
      for (const done of maker.waiting.values()) done(null, true);
      maker.waiting.clear();
      worker.terminate();
      if (maker.atlas) this.gl.deleteTexture(maker.atlas);
      if (this.streetMaker === maker) this.streetMaker = null;
    };
    worker.postMessage({ type: "init", style: new URL(`${this.base}${this.manifest!.streets!}`, location.href).href } satisfies ToTiles);
    this.streetMaker = maker;
    return maker;
  }

  private makeId = 0;

  private make(key: TileKey, signal: AbortSignal) {
    const maker = this.maker();
    const id = ++this.makeId;
    return new Promise<void>((resolve, reject) => {
      maker.waiting.set(id, (tile, retry) => {
        if (!tile) return reject(retry ? new Error(`${keyOf(key)}: failed`) : new NoTile());
        this.upload(key, tile, maker.batches, "streets");
        resolve();
      });
      // No longer needed: the worker stops on it (its fetch), and its answer, if one still comes, is let be.
      signal.addEventListener(
        "abort",
        () => {
          if (!maker.waiting.delete(id)) return;
          maker.worker.postMessage({ type: "cancel", id } satisfies ToTiles);
          reject(signal.reason);
        },
        { once: true },
      );
      maker.worker.postMessage({ type: "make", id, ...key } satisfies ToTiles);
    });
  }

  /** Letters a tile worker packed, into its atlas at their places. */
  private uploadGlyphs(maker: Maker, uploads: AtlasUpload[]) {
    const gl = this.gl;
    if (!maker.atlas) {
      maker.atlas = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, maker.atlas);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, streetAtlasSize.width, streetAtlasSize.height, 0, gl.RED, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D, maker.atlas);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    for (const { x, y, bitmap } of uploads)
      if (bitmap.width && bitmap.height)
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, bitmap.width, bitmap.height, gl.RED, gl.UNSIGNED_BYTE, bitmap.data);
  }

  private mesh(attributes: (gl: WebGL2RenderingContext) => void, vertices: ArrayBufferView | ArrayBuffer, indices: Uint16Array | Uint32Array): GpuMesh | null {
    if (!indices.length) return null;
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vertexBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    attributes(gl);
    const indexBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, indexType: indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, buffers: [vertexBuffer, indexBuffer], count: indices.length };
  }

  private upload(key: TileKey, decoded: DecodedTile, batches: BatchDef[], source: TileSource) {
    const { fill, line, text } = this.programs;
    const fillMesh = this.mesh(
      (gl) => {
        gl.enableVertexAttribArray(fill.attributes.a_pos);
        gl.vertexAttribPointer(fill.attributes.a_pos, 2, gl.SHORT, false, 4, 0);
      },
      decoded.fill.vertices,
      decoded.fill.indices,
    );
    const lineMesh = this.mesh(
      (gl) => {
        gl.enableVertexAttribArray(line.attributes.a_pos);
        gl.vertexAttribPointer(line.attributes.a_pos, 2, gl.SHORT, false, lineStride, 0);
        gl.enableVertexAttribArray(line.attributes.a_extrude);
        gl.vertexAttribPointer(line.attributes.a_extrude, 4, gl.BYTE, false, lineStride, 4);
        gl.enableVertexAttribArray(line.attributes.a_distance);
        gl.vertexAttribPointer(line.attributes.a_distance, 1, gl.UNSIGNED_SHORT, false, lineStride, 8);
      },
      decoded.line.vertices,
      decoded.line.indices,
    );
    const gl = this.gl;
    const steps = decoded.steps.map((step) => {
      const mesh = this.mesh(
        (gl) => {
          gl.enableVertexAttribArray(text.attributes.a_anchor);
          gl.vertexAttribPointer(text.attributes.a_anchor, 2, gl.SHORT, false, textStride, 0);
          gl.enableVertexAttribArray(text.attributes.a_offset);
          gl.vertexAttribPointer(text.attributes.a_offset, 2, gl.SHORT, false, textStride, 4);
          gl.enableVertexAttribArray(text.attributes.a_tex);
          gl.vertexAttribPointer(text.attributes.a_tex, 2, gl.UNSIGNED_SHORT, false, textStride, 8);
          gl.enableVertexAttribArray(text.attributes.a_label);
          gl.vertexAttribPointer(text.attributes.a_label, 1, gl.UNSIGNED_SHORT, false, textStride, 12);
        },
        step.vertices,
        step.indices,
      );
      const labels = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, labels);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const count = Math.max(1, decoded.header.labels.length);
      const values = new Float32Array(count * 4);
      for (let i = 0; i < values.length; i += 4) values[i] = 1;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, count, 1, 0, gl.RGBA, gl.FLOAT, values);
      return { mesh, labels };
    });
    const draws = [
      ...decoded.fill.draws.map((draw) => ({ kind: "fill" as const, ...draw })),
      ...decoded.line.draws.map((draw) => ({ kind: "line" as const, ...draw })),
    ].sort((a, b) => batches[a.batch].order - batches[b.batch].order);
    if (decoded.header.roads) this.signsStale = true;
    this.tiles.set(keyOf(key), {
      key,
      decoded: { header: decoded.header, steps: decoded.steps.map((step) => ({ draws: step.draws })) },
      batches,
      source,
      fill: fillMesh,
      line: lineMesh,
      steps,
      shown: decoded.header.steps.map(() => {
        const values = new Float32Array(Math.max(1, decoded.header.labels.length) * 4);
        for (let i = 0; i < values.length; i += 4) values[i] = 1;
        return values;
      }),
      draws,
      used: this.frameCount,
      fresh: true,
      labelStep: null,
    });
    this.cameIn.add(keyOf(key));
    this.labelsStale = true;
  }

  private evict() {
    if (this.tiles.size <= 96) return;
    const old = [...this.tiles.values()].sort((a, b) => a.used - b.used).slice(0, this.tiles.size - 64);
    for (const tile of old) this.dropTile(tile);
  }

  private dropTile(tile: GpuTile) {
    const gl = this.gl;
    for (const mesh of [tile.fill, tile.line, ...tile.steps.map((step) => step.mesh)]) {
      if (!mesh) continue;
      gl.deleteVertexArray(mesh.vao);
      for (const buffer of mesh.buffers) gl.deleteBuffer(buffer);
    }
    for (const step of tile.steps) gl.deleteTexture(step.labels);
    this.tiles.delete(keyOf(tile.key));
  }

  /** Asks for the view's tiles now, without drawing. */
  prefetch() {
    if (!this.manifest) return;
    const { ideal, coarse } = this.wanted();
    for (const key of [...ideal, ...coarse]) this.want(key);
  }

  /** The nearest loaded tile above one, to draw while it loads. */
  private ancestor(key: TileKey) {
    for (let z = key.z - 1; z >= 0; z--) {
      const d = key.z - z;
      const tile = this.tiles.get(`${z}/${key.x >> d}/${key.y >> d}`);
      if (tile) return tile;
    }
    return null;
  }

  /** How many zooms down loaded tiles stand in for one loading, as MapLibre's do. */
  private static coverDepth = 3;
  /**
   * The tiles the last frame drew, and those come in since: the only ones
   * that stand in for tiles above them, as MapLibre's do. Others kept from
   * further back would be dozens of a street map's tiles drawn small, at
   * the cost of drawing them all.
   */
  private lastDrawn = new Set<string>();
  private cameIn = new Set<string>();
  private standsIn = (name: string) => this.lastDrawn.has(name) || this.cameIn.has(name);

  /** The tiles with tiles that may stand in for them under them, within `coverDepth` zooms. */
  private aboveLoaded() {
    const above = new Set<string>();
    for (const [name, { key }] of this.tiles) {
      if (!this.standsIn(name)) continue;
      for (let d = 1; d <= GlRenderer.coverDepth && d <= key.z; d++) above.add(`${key.z - d}/${key.x >> d}/${key.y >> d}`);
    }
    return above;
  }

  // -------------------------------------------------------------------------
  // Labels the map's groups hide.

  private static cityLayers = new Set(["place_city", "place_city_large", "place_town"]);

  /**
   * Which labels show, at each drawn tile's step: none the map's groups name,
   * none under its groups and dots, unless another of its anchors is clear
   * of them and of the labels shown, as MapLibre would move it.
   */
  private updateLabels(drawn: GpuTile[]) {
    if (!this.labelsStale) return;
    this.labelsStale = false;
    const gl = this.gl;
    const camera = this.camera;
    const scale = 2 ** camera.zoom;
    const left = camera.x * scale - camera.width / 2;
    const top = camera.y * scale - camera.height / 2;
    const glZoom = camera.zoom - 1;
    // The marks by where they lie: the transit layer's lines take thousands.
    const markGrid = new BoxGrid();
    for (const mark of this.marks) {
      const mx = mark[0] * scale - left;
      const my = mark[1] * scale - top;
      markGrid.add([mx + mark[2], my + mark[3], mx + mark[4], my + mark[5]]);
    }
    const marks = { onMark: (box: Box) => !markGrid.free(box) };
    const hits = (box: Box, boxes: Box[] | typeof marks) =>
      Array.isArray(boxes) ? boxes.some((other) => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]) : boxes.onMark(box);
    type Entry = { tile: GpuTile; s: number; index: number; ax: number; ay: number; at: number; placed: number[] };
    const shown: Box[] = [];
    const moving: Entry[] = [];
    const changed = new Set<string>();
    const set = (tile: GpuTile, s: number, index: number, visible: boolean, dx = 0, dy = 0) => {
      const values = tile.shown[s];
      const o = index * 4;
      const v = visible ? 1 : 0;
      if (values[o] === v && values[o + 1] === dx && values[o + 2] === dy) return;
      values[o] = v;
      values[o + 1] = dx;
      values[o + 2] = dy;
      changed.add(`${keyOf(tile.key)}|${s}`);
    };
    for (const tile of drawn) {
      const { header } = tile.decoded;
      if (header.placeInView) continue;
      const t = tileTransform(camera, tile.key, header.extent);
      const active = stepAt(header, glZoom);
      for (const [s, step] of header.steps.entries()) {
        const placed = step.placed;
        for (let i = 0; i < placed.length; ) {
          const index = placed[i];
          const others = placed[i + 5];
          const at = i;
          i += 6 + others * 6;
          const label = header.labels[index];
          if (GlRenderer.cityLayers.has(label.layer) && this.hiddenNames.has(label.name)) {
            set(tile, s, index, false);
            continue;
          }
          const ax = t.x + label.x * t.perUnit;
          const ay = t.y + label.y * t.perUnit;
          const box: Box = [ax + placed[at + 1], ay + placed[at + 2], ax + placed[at + 3], ay + placed[at + 4]];
          if (!hits(box, marks)) {
            set(tile, s, index, true);
            if (s === active) shown.push(box);
          } else if (s === active && others) moving.push({ tile, s, index, ax, ay, at, placed });
          else set(tile, s, index, false);
        }
      }
    }
    // Those under the map's marks try their other anchors, clear of the marks
    // and of the labels shown.
    for (const { tile, s, index, ax, ay, at, placed } of moving) {
      const others = placed[at + 5];
      let moved = false;
      for (let k = 0; k < others && !moved; k++) {
        const o = at + 6 + k * 6;
        const box: Box = [ax + placed[o + 2], ay + placed[o + 3], ax + placed[o + 4], ay + placed[o + 5]];
        if (hits(box, marks) || hits(box, shown)) continue;
        set(tile, s, index, true, placed[o], placed[o + 1]);
        shown.push(box);
        moved = true;
      }
      if (!moved) set(tile, s, index, false);
    }
    const streets = drawn.filter((tile) => tile.decoded.header.placeInView);
    if (streets.length) this.placeStreetLabels(streets, set);
    else {
      // The overview's plates, after its labels, clear of them and of the marks.
      const plates: { id: string; x: number; y: number }[] = [];
      for (const sign of this.signs) {
        const plate = this.plateOf(sign);
        if (!plate) continue;
        const [x, y] = sign.world;
        const sx = x * scale - left;
        const sy = y * scale - top;
        const box: Box = [sx - plate.w / 2 - platePadding, sy - plate.h / 2 - platePadding, sx + plate.w / 2 + platePadding, sy + plate.h / 2 + platePadding];
        if (hits(box, marks) || hits(box, shown)) continue;
        shown.push(box);
        plates.push({ id: plate.id, x, y });
      }
      this.setShownPlates(plates);
    }
    for (const tile of drawn)
      for (const [s, step] of tile.steps.entries()) {
        if (!changed.has(`${keyOf(tile.key)}|${s}`)) continue;
        const values = tile.shown[s];
        gl.bindTexture(gl.TEXTURE_2D, step.labels);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, values.length / 4, 1, gl.RGBA, gl.FLOAT, values);
      }
  }

  /** What the street labels were last placed for: their step, the tiles, the marks. */
  private streetPlaced = "";
  /** The street labels shown at the last placing, kept first at the next, so labels stay put as tiles come and go. */
  private streetShown = new Set<string>();

  /**
   * The street map's labels, placed in the view: those of every tile drawn,
   * at their step, most important first (labels shown before ahead of the
   * rest), each kept clear of those placed and of the map's groups and
   * dots; a point label tries its other anchors where its first is taken.
   * Placed on the world at the step's size, so placing again is only needed
   * as the step, the tiles or the marks change, not as the map zooms within
   * a step or pans.
   */
  private placeStreetLabels(tiles: GpuTile[], set: (tile: GpuTile, s: number, index: number, visible: boolean, dx?: number, dy?: number) => void) {
    if (!tiles.length) return;
    const glZoom = this.camera.zoom - 1;
    // Every tile of a zoom has the same steps.
    const s = stepAt(tiles[0].decoded.header, glZoom);
    const stepZoom = tiles[0].decoded.header.steps[s].zoom;
    const placedFor = `${stepZoom}|${tiles.map((tile) => keyOf(tile.key)).sort().join(",")}|${this.marksVersion}|${this.signsVersion}`;
    if (placedFor === this.streetPlaced) return;
    this.streetPlaced = placedFor;
    // The world in pixels at the step: a tile is 512 of them at its zoom.
    const tileScale = (tile: GpuTile) => (512 * 2 ** (stepZoom - tile.key.z)) / tile.decoded.header.extent;
    const markScale = 2 ** (stepZoom + 1);
    const grid = new BoxGrid();
    for (const mark of this.marks) {
      const mx = mark[0] * markScale;
      const my = mark[1] * markScale;
      grid.add([mx + mark[2], my + mark[3], mx + mark[4], my + mark[5]]);
    }
    /** `layer`: the style's layer it's placed in, from the top (the plates between two). */
    type Entry = { tile: GpuTile; index: number; at: number; layer: number; order: number; id: string; ax: number; ay: number; plate?: { id: string; w: number; h: number; x: number; y: number } };
    const entries: Entry[] = [];
    // The plates, after the towns' and cities' names, before every other's.
    const batches = this.streetMaker?.batches ?? [];
    const under = batches.find((batch) => batch.layer === platesUnder);
    const plateLayer = under ? 1000 - Math.floor(under.order / 1000) + 0.5 : -1;
    for (const sign of this.signs) {
      const plate = this.plateOf(sign);
      if (!plate) continue;
      const [x, y] = sign.world;
      entries.push({
        tile: tiles[0],
        index: -1,
        at: -1,
        layer: plateLayer,
        order: sign.rank,
        id: `plate|${plate.id}|${x}|${y}`,
        ax: x * markScale,
        ay: y * markScale,
        plate: { id: plate.id, w: plate.w, h: plate.h, x, y },
      });
    }
    for (const tile of tiles) {
      const { header } = tile.decoded;
      const placed = header.steps[s]?.placed ?? [];
      const unit = tileScale(tile);
      const extent = header.extent;
      for (let i = 0; i < placed.length; ) {
        const index = placed[i];
        const others = placed[i + 5];
        const label = header.labels[index];
        entries.push({
          tile,
          index,
          at: i,
          layer: Math.floor((label.order ?? 0) / 1e7),
          order: label.order ?? 0,
          id: `${keyOf(tile.key)}|${index}`,
          ax: (tile.key.x * extent + label.x) * unit,
          ay: (tile.key.y * extent + label.y) * unit,
        });
        i += 6 + others * 6;
      }
    }
    // Labels of layers not shown at this zoom take no room.
    const textLayers = new Map(batches.filter((batch) => batch.kind === "text").map((batch) => [batch.layer, batch]));
    const shownAt = (layer: string) => {
      const batch = textLayers.get(layer);
      return !batch || (glZoom >= batch.minzoom && glZoom < batch.maxzoom);
    };
    const before = this.streetShown;
    // Layer by layer; within one, those shown before first, so labels stay
    // put as tiles come and go.
    entries.sort((a, b) => a.layer - b.layer || Number(before.has(b.id)) - Number(before.has(a.id)) || a.order - b.order || (a.id < b.id ? -1 : 1));
    const shown = new Set<string>();
    const plates: { id: string; x: number; y: number }[] = [];
    for (const { tile, index, at, id, ax, ay, plate } of entries) {
      if (plate) {
        const box: Box = [ax - plate.w / 2 - platePadding, ay - plate.h / 2 - platePadding, ax + plate.w / 2 + platePadding, ay + plate.h / 2 + platePadding];
        if (!grid.free(box)) continue;
        grid.add(box);
        plates.push({ id: plate.id, x: plate.x, y: plate.y });
        shown.add(id);
        continue;
      }
      const { header } = tile.decoded;
      const placed = header.steps[s].placed;
      const label = header.labels[index];
      if ((GlRenderer.cityLayers.has(label.layer) && this.hiddenNames.has(label.name)) || !shownAt(label.layer)) {
        set(tile, s, index, false);
        continue;
      }
      // Its first anchor, then its others.
      const others = placed[at + 5];
      let done = false;
      for (let k = -1; k < others && !done; k++) {
        const o = k < 0 ? at + 1 : at + 6 + k * 6 + 2;
        const box: Box = [ax + placed[o], ay + placed[o + 1], ax + placed[o + 2], ay + placed[o + 3]];
        if (!grid.free(box)) continue;
        grid.add(box);
        if (k < 0) set(tile, s, index, true);
        else set(tile, s, index, true, placed[at + 6 + k * 6], placed[at + 6 + k * 6 + 1]);
        shown.add(id);
        done = true;
      }
      if (!done) set(tile, s, index, false);
    }
    this.streetShown = shown;
    this.setShownPlates(plates);
  }

  // -------------------------------------------------------------------------
  // Road plates: placed on the roads in view once the map is still (as
  // road-style.ts places them for MapLibre), their images drawn by the page,
  // which has the fonts, and packed into an atlas of their own.

  private moving = false;
  private signsStale = true;
  /** The plates placed on the roads, before the labels have their say; their places on the world (zoom 0's pixels). */
  private signs: (PlacedSign & { world: [number, number] })[] = [];
  private signsBefore = new Map<string, GeoJSON.Position[]>();
  private signsVersion = 0;
  private plates = new Map<string, { x: number; y: number; w: number; h: number; pw: number; ph: number }>();
  private platesWanted = new Set<string>();
  private plateRequests: string[] = [];
  private plateAtlas: WebGLTexture | null = null;
  private plateShelf = { x: 0, y: 0, h: 0 };
  private shownPlates: { id: string; x: number; y: number }[] = [];
  private plateMesh: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer; count: number } | null = null;
  private plateKey = "";
  /** Asks the page for plates' images (`addPlates` brings them). */
  onPlates: (ids: string[]) => void = () => {};

  /** The hand, a flight or a throw is moving the map: plates are placed again once it's still. */
  setMoving(moving: boolean) {
    this.moving = moving;
    if (!moving) this.signsStale = true;
  }

  /** A sign's plate, once its image is in (asked for if it isn't). */
  private plateOf(sign: PlacedSign) {
    const id = roadSignId(this.tone, sign.abroad, sign.ref);
    const plate = this.plates.get(id);
    if (plate) return { id, ...plate };
    if (!this.platesWanted.has(id)) {
      this.platesWanted.add(id);
      // Asked for together, once this placing is done.
      if (!this.plateRequests.length) queueMicrotask(() => this.onPlates(this.plateRequests.splice(0)));
      this.plateRequests.push(id);
    }
    return null;
  }

  /** The roads' plates for the view, worked out from the tiles drawn. */
  private updateSigns(drawn: GpuTile[]) {
    this.signsStale = false;
    const roads: NumberedRoad[] = [];
    for (const tile of drawn) {
      const { header } = tile.decoded;
      if (!header.roads) continue;
      const tileWorld = 256 / 2 ** tile.key.z;
      const unit = tileWorld / header.extent;
      const ox = tile.key.x * tileWorld;
      const oy = tile.key.y * tileWorld;
      for (const road of header.roads)
        roads.push({
          ref: road.ref,
          roadClass: road.class,
          network: road.network,
          lines: road.lines.map((line) => {
            const out: GeoJSON.Position[] = [];
            for (let i = 0; i < line.length; i += 2) {
              const [lat, lng] = pointOfWorld(ox + line[i] * unit, oy + line[i + 1] * unit);
              out.push([lng, lat]);
            }
            return out;
          }),
        });
    }
    const placed = placeSigns(roads, this.camera.zoom - 1, this.signsBefore);
    this.signsBefore = new Map();
    for (const sign of placed) this.signsBefore.set(sign.ref, [...(this.signsBefore.get(sign.ref) ?? []), sign.at]);
    this.signs = placed.map((sign) => ({ ...sign, world: worldOfPoint(sign.at[1], sign.at[0]) }));
    this.signsVersion++;
    this.labelsStale = true;
  }

  /** Plates' images the page drew, packed into the atlas. */
  addPlates(images: PlateImage[]) {
    const gl = this.gl;
    if (!this.plateAtlas) {
      this.plateAtlas = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.plateAtlas);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, plateAtlasSize.width, plateAtlasSize.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D, this.plateAtlas);
    for (const { id, bitmap, ratio } of images) {
      const shelf = this.plateShelf;
      // Shelves as tall as their first plate; a full atlas starts again.
      if (shelf.x + bitmap.width + 1 > plateAtlasSize.width) {
        shelf.x = 0;
        shelf.y += shelf.h + 1;
        shelf.h = 0;
      }
      if (shelf.y + bitmap.height > plateAtlasSize.height) {
        this.plates.clear();
        this.platesWanted.clear();
        this.plateShelf = { x: 0, y: 0, h: 0 };
        bitmap.close();
        continue;
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, shelf.x, shelf.y, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      this.plates.set(id, { x: shelf.x, y: shelf.y, w: bitmap.width / ratio, h: bitmap.height / ratio, pw: bitmap.width, ph: bitmap.height });
      shelf.x += bitmap.width + 1;
      shelf.h = Math.max(shelf.h, bitmap.height);
      bitmap.close();
    }
    this.signsVersion++;
    this.labelsStale = true;
    this.onChange();
  }

  /** The plates shown, into the buffer they're drawn from, when they change. */
  private setShownPlates(plates: { id: string; x: number; y: number }[]) {
    const key = plates.map((plate) => `${plate.id}@${plate.x},${plate.y}`).join("|");
    if (key === this.plateKey) return;
    this.plateKey = key;
    this.shownPlates = plates;
    const gl = this.gl;
    const program = this.programs.icon;
    // Six vertices a plate: world x, y; corner x, y (CSS pixels); atlas u, v.
    const data = new Float32Array(plates.length * 6 * 6);
    let o = 0;
    for (const { id, x, y } of plates) {
      const plate = this.plates.get(id);
      if (!plate) continue;
      const corners = [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      for (const [cx, cy] of corners) {
        data[o++] = x;
        data[o++] = y;
        data[o++] = (cx * plate.w) / 2;
        data[o++] = (cy * plate.h) / 2;
        data[o++] = plate.x + (cx > 0 ? plate.pw : 0);
        data[o++] = plate.y + (cy > 0 ? plate.ph : 0);
      }
    }
    if (!this.plateMesh) {
      const vao = gl.createVertexArray()!;
      const buffer = gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const a = program.attributes;
      gl.enableVertexAttribArray(a.a_world);
      gl.vertexAttribPointer(a.a_world, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(a.a_corner);
      gl.vertexAttribPointer(a.a_corner, 2, gl.FLOAT, false, 24, 8);
      gl.enableVertexAttribArray(a.a_tex);
      gl.vertexAttribPointer(a.a_tex, 2, gl.FLOAT, false, 24, 16);
      gl.bindVertexArray(null);
      this.plateMesh = { vao, buffer, count: 0 };
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.plateMesh.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, o), gl.DYNAMIC_DRAW);
    this.plateMesh.count = o / 6;
  }

  private drawPlates(px: [number, number]) {
    if (!this.plateMesh?.count || !this.plateAtlas) return;
    const gl = this.gl;
    const camera = this.camera;
    const scale = 2 ** camera.zoom;
    const left = camera.x * scale - camera.width / 2;
    const top = camera.y * scale - camera.height / 2;
    const program = this.programs.icon;
    gl.useProgram(program.program);
    gl.bindVertexArray(this.plateMesh.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.plateAtlas);
    gl.uniform1i(program.uniforms.u_icons, 0);
    gl.uniform2f(program.uniforms.u_atlas_size, plateAtlasSize.width, plateAtlasSize.height);
    // On whole pixels, as MapLibre draws its icons at rest.
    gl.uniform2f(program.uniforms.u_scale, scale * px[0], scale * px[1]);
    gl.uniform2f(program.uniforms.u_offset, -Math.round(left) * px[0] - 1, 1 - Math.round(top) * px[1]);
    gl.uniform2fv(program.uniforms.u_px, px);
    gl.drawArrays(gl.TRIANGLES, 0, this.plateMesh.count);
  }

  // -------------------------------------------------------------------------
  // The projects: their shapes uploaded once, drawn by the strokes given,
  // their dots over them.

  private shapeMeshes = new Map<string, GpuShape>();
  private strokes: ProjectStroke[] = [];
  private pendingGeometries: Geometry[] | null = null;
  private pendingDraws: { strokes: ProjectStroke[]; dots: ProjectDot[] } | null = null;

  /** The shapes there are: new keys are uploaded, keys no longer named let go. */
  setGeometries(geometries: Geometry[]) {
    if (!this.programs) {
      this.pendingGeometries = geometries;
      return;
    }
    const wanted = new Set(geometries.map((geometry) => geometry.key));
    for (const [key, mesh] of this.shapeMeshes)
      if (!wanted.has(key)) {
        for (const part of [...mesh.strips.values(), mesh.fill]) this.dropMesh(part);
        this.shapeMeshes.delete(key);
      }
    for (const geometry of geometries) {
      if (this.shapeMeshes.has(geometry.key) || geometry.points.length < 4) continue;
      const origin: [number, number] = [geometry.points[0], geometry.points[1]];
      const count = geometry.points.length / 2;
      let xs = new Float64Array(count);
      let ys = new Float64Array(count);
      for (let i = 0; i < count; i++) {
        xs[i] = (geometry.points[i * 2] - origin[0]) * shapeUnits;
        ys[i] = (geometry.points[i * 2 + 1] - origin[1]) * shapeUnits;
      }
      // Rings turn clockwise on screen, as MapLibre's tiler turns them: a
      // district's band, offset to the right, lies inside.
      if (geometry.area) {
        let sum = 0;
        for (let i = 0, j = count - 1; i < count; j = i++) sum += xs[j] * ys[i] - xs[i] * ys[j];
        if (sum < 0) {
          xs = xs.reverse();
          ys = ys.reverse();
        }
      }
      let fill: GpuMesh | null = null;
      if (geometry.area && count >= 3) {
        const flat = new Float32Array(count * 2);
        for (let i = 0; i < count; i++) {
          flat[i * 2] = xs[i];
          flat[i * 2 + 1] = ys[i];
        }
        const program = this.programs.fill;
        fill = this.mesh(
          (gl) => {
            gl.enableVertexAttribArray(program.attributes.a_pos);
            gl.vertexAttribPointer(program.attributes.a_pos, 2, gl.FLOAT, false, 8, 0);
          },
          flat,
          Uint32Array.from(earcut(Array.from(flat), undefined, 2)),
        );
      }
      const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < geometry.points.length; i += 2) {
        box[0] = Math.min(box[0], geometry.points[i]);
        box[1] = Math.min(box[1], geometry.points[i + 1]);
        box[2] = Math.max(box[2], geometry.points[i]);
        box[3] = Math.max(box[3], geometry.points[i + 1]);
      }
      this.shapeMeshes.set(geometry.key, { origin, box, xs, ys, area: geometry.area, strips: new Map(), fill });
    }
  }

  private dropMesh(mesh: GpuMesh | null) {
    if (!mesh) return;
    this.gl.deleteVertexArray(mesh.vao);
    for (const buffer of mesh.buffers) this.gl.deleteBuffer(buffer);
  }

  /** A shape's line with its joins and caps, made as it's first drawn. */
  private stripOf(shape: GpuShape, join: ProjectStroke["join"], cap: ProjectStroke["cap"]) {
    const key = `${join}|${cap}`;
    if (shape.strips.has(key)) return shape.strips.get(key)!;
    const strip = new LineStrip(true);
    // Mitred as MapLibre mitres the districts' bands: with no limit to speak of.
    strip.add(shape.xs, shape.ys, join, cap, join === "miter" ? 100 : 2, shape.area);
    const line = this.programs.line;
    const mesh = this.mesh(
      (gl) => {
        gl.enableVertexAttribArray(line.attributes.a_pos);
        gl.vertexAttribPointer(line.attributes.a_pos, 2, gl.FLOAT, false, floatLineStride, 0);
        gl.enableVertexAttribArray(line.attributes.a_extrude);
        gl.vertexAttribPointer(line.attributes.a_extrude, 4, gl.BYTE, false, floatLineStride, 8);
        gl.enableVertexAttribArray(line.attributes.a_distance);
        gl.vertexAttribPointer(line.attributes.a_distance, 1, gl.FLOAT, false, floatLineStride, 12);
      },
      strip.vertices.done(),
      strip.indices.done(),
    );
    shape.strips.set(key, mesh);
    return mesh;
  }

  /** What's drawn of the projects, lowest first: their strokes and fills, then their dots. */
  setProjectDraws(strokes: ProjectStroke[], dots: ProjectDot[]) {
    const program = this.programs?.dot;
    if (!program) {
      this.pendingDraws = { strokes, dots };
      return;
    }
    this.strokes = strokes;
    const gl = this.gl;
    // Six vertices a dot: world x, y; corner x, y; colour; stroke colour;
    // radius, stroke width, opacity, stroke opacity.
    const floats = 16;
    const data = new Float32Array(dots.length * 6 * floats);
    const corners = [-1, -1, 1, -1, -1, 1, 1, -1, 1, 1, -1, 1];
    let o = 0;
    for (const dot of dots)
      for (let c = 0; c < 6; c++) {
        data[o++] = dot.x;
        data[o++] = dot.y;
        data[o++] = corners[c * 2];
        data[o++] = corners[c * 2 + 1];
        for (const value of dot.color) data[o++] = value;
        for (const value of dot.strokeColor) data[o++] = value;
        data[o++] = dot.radius;
        data[o++] = dot.strokeWidth;
        data[o++] = dot.opacity;
        data[o++] = dot.strokeOpacity;
      }
    if (!this.dots) {
      const vao = gl.createVertexArray()!;
      const buffer = gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const stride = floats * 4;
      const a = program.attributes;
      gl.enableVertexAttribArray(a.a_world);
      gl.vertexAttribPointer(a.a_world, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(a.a_corner);
      gl.vertexAttribPointer(a.a_corner, 2, gl.FLOAT, false, stride, 8);
      gl.enableVertexAttribArray(a.a_color);
      gl.vertexAttribPointer(a.a_color, 4, gl.FLOAT, false, stride, 16);
      gl.enableVertexAttribArray(a.a_stroke);
      gl.vertexAttribPointer(a.a_stroke, 4, gl.FLOAT, false, stride, 32);
      gl.enableVertexAttribArray(a.a_style);
      gl.vertexAttribPointer(a.a_style, 4, gl.FLOAT, false, stride, 48);
      gl.bindVertexArray(null);
      this.dots = { vao, buffer, count: 0 };
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dots.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    this.dots.count = dots.length * 6;
    this.dotCount = dots.length;
  }

  private drawProjects(px: [number, number]) {
    const gl = this.gl;
    const camera = this.camera;
    const scale = 2 ** camera.zoom;
    const left = camera.x * scale - camera.width / 2;
    const top = camera.y * scale - camera.height / 2;
    const perUnit = scale / shapeUnits;
    const glZoom = camera.zoom - 1;
    const unitScale: [number, number] = [perUnit * px[0], perUnit * px[1]];
    // The view on the world, wide enough for the widest stroke past a shape's edge.
    const margin = 32 / scale;
    const view = [left / scale - margin, top / scale - margin, (left + camera.width) / scale + margin, (top + camera.height) / scale + margin];
    // Programs switched only where the strokes' kind changes: hundreds a frame otherwise.
    let current: Program | null = null;
    const switchTo = (program: Program) => {
      if (current === program) return false;
      current = program;
      gl.useProgram(program.program);
      return true;
    };
    for (const stroke of this.strokes) {
      const shape = this.shapeMeshes.get(stroke.key);
      if (!shape) continue;
      const { box } = shape;
      if (box[2] < view[0] || box[0] > view[2] || box[3] < view[1] || box[1] > view[3]) continue;
      const offset: [number, number] = [(shape.origin[0] * scale - left) * px[0] - 1, 1 + (shape.origin[1] * scale - top) * px[1]];
      if (stroke.fill) {
        if (!shape.fill) continue;
        const program = this.programs.fill;
        if (switchTo(program)) gl.uniform2fv(program.uniforms.u_scale, unitScale);
        gl.bindVertexArray(shape.fill.vao);
        gl.uniform2fv(program.uniforms.u_offset, offset);
        gl.uniform4fv(program.uniforms.u_color, premultiply(stroke.color, stroke.opacity));
        gl.drawElements(gl.TRIANGLES, shape.fill.count, shape.fill.indexType, 0);
        continue;
      }
      const width = stroke.band ? bandWidth(stroke.band, 1, glZoom) : stroke.width;
      if (width <= 0) continue;
      const strip = this.stripOf(shape, stroke.join, stroke.cap);
      if (!strip) continue;
      const program = this.programs.line;
      if (switchTo(program)) {
        gl.uniform2fv(program.uniforms.u_scale, unitScale);
        gl.uniform2fv(program.uniforms.u_px, px);
        gl.uniform1f(program.uniforms.u_blur, 1 / this.dpr);
        gl.uniform1f(program.uniforms.u_per_unit, perUnit);
      }
      gl.bindVertexArray(strip.vao);
      gl.uniform2fv(program.uniforms.u_offset, offset);
      gl.uniform1f(program.uniforms.u_outset, width / 2 + 0.5 / this.dpr);
      gl.uniform1f(program.uniforms.u_line_offset, stroke.band ? bandWidth(stroke.band, 0.5, glZoom) : 0);
      this.groundDashes.set(gl, program.uniforms, stroke.dashes);
      gl.uniform1f(program.uniforms.u_round, stroke.cap === "round" ? 1 : 0);
      gl.uniform4fv(program.uniforms.u_color, premultiply(stroke.color, stroke.opacity));
      gl.drawElements(gl.TRIANGLES, strip.count, strip.indexType, 0);
    }
  }

  // -------------------------------------------------------------------------
  // A raster base map (OpenStreetMap's own), its 256-pixel tiles drawn as
  // images, in place of the vector one, while it's chosen.

  private raster: string | null = null;
  private rasterTiles = new Map<string, { texture: WebGLTexture; used: number }>();
  private rasterLoading = new Set<string>();
  /** Those that failed, and when to ask for them again. */
  private rasterRetryAt = new Map<string, number>();
  private rasterQuad: WebGLVertexArrayObject | null = null;

  // -------------------------------------------------------------------------
  // The transit layer's network (transit.ts): its corridors, made into
  // meshes once, and how it shows.

  private transitSets: Partial<Record<TransitKind, TransitLines>> = {};
  private pendingTransit: Partial<Record<TransitKind, TransitEdge[] | null>> = {};
  private transitLook: TransitLook | null = null;
  /** What's drawn of the transit layer now: the speed view's corridors while it's on, else the network's. */
  private get transit() {
    return (this.transitLook?.speeds ? this.transitSets.speeds : this.transitSets.network) ?? null;
  }
  /** The railways being built, under what runs, in either view; then what runs. */
  private drawTransit(camera: Camera, px: [number, number], dpr: number) {
    this.transitSets.building?.draw(camera, px, dpr, this.groundDashes);
    this.transit?.draw(camera, px, dpr, this.groundDashes);
  }

  // Images the page places (the transit layer's stations, names and
  // badges): over the base map and its labels, under the projects.
  private images: ImageLayer | null = null;
  private pendingImages: { images: MapImage[]; placement: ImagePlacement | null } = { images: [], placement: null };
  /** The page's images were let go (the atlas filled): it sends them again. */
  onImagesLost: () => void = () => {};

  private imageLayer() {
    if (!this.images) {
      this.images = new ImageLayer(this.gl, this.programs.image);
      this.images.onLost = () => this.onImagesLost();
    }
    return this.images;
  }

  addImages(images: MapImage[]) {
    if (!this.programs) {
      this.pendingImages.images.push(...images);
      return;
    }
    this.imageLayer().addImages(images);
  }

  placeImages(placement: ImagePlacement) {
    if (!this.programs) {
      this.pendingImages.placement = placement;
      return;
    }
    this.imageLayer().place(placement);
  }

  /** The transit network's corridors (or the speed view's, `kind`), or null to draw none. */
  setTransit(edges: TransitEdge[] | null, kind: TransitKind = "network") {
    if (!this.programs) {
      this.pendingTransit[kind] = edges;
      return;
    }
    this.transitSets[kind]?.destroy();
    const made = edges ? new TransitLines(this.gl, this.programs.transit, edges, kind) : null;
    if (made) this.transitSets[kind] = made;
    else delete this.transitSets[kind];
    if (made && this.transitLook) made.setLook(this.transitLook);
  }

  setTransitLook(look: TransitLook) {
    this.transitLook = look;
    for (const set of Object.values(this.transitSets)) set.setLook(look);
  }

  /** The raster tiles' address (`{z}/{x}/{y}`), or null for the vector map. */
  setRaster(template: string | null) {
    if (template === this.raster) return;
    this.raster = template;
    this.dropRasters();
  }

  /** Lets go of raster tiles no longer drawn. */
  private dropRasters() {
    const gl = this.gl;
    for (const [name, tile] of this.rasterTiles)
      if (name.slice(0, name.lastIndexOf("|")) !== this.raster) {
        gl.deleteTexture(tile.texture);
        this.rasterTiles.delete(name);
      }
    this.rasterRetryAt.clear();
  }

  private loadRaster(template: string, key: TileKey) {
    const name = `${template}|${keyOf(key)}`;
    if (this.rasterTiles.has(name) || this.rasterLoading.has(name) || this.rasterLoading.size >= 8) return;
    if ((this.rasterRetryAt.get(name) ?? 0) > performance.now()) return;
    this.rasterLoading.add(name);
    const url = template.replace("{z}", `${key.z}`).replace("{x}", `${key.x}`).replace("{y}", `${key.y}`);
    void fetch(url)
      .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(`${url}: ${response.status}`))))
      .then((blob) => createImageBitmap(blob))
      .then(
        (bitmap) => {
          // A layer changed meanwhile: not this map's tile any more.
          if (template !== this.raster) return bitmap.close();
          const gl = this.gl;
          const texture = gl.createTexture()!;
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          bitmap.close();
          this.rasterTiles.set(name, { texture, used: this.frameCount });
          this.rasterRetryAt.delete(name);
        },
        () => {
          if (template !== this.raster) return;
          // Asked for again in a while, the map drawn again then.
          this.rasterRetryAt.set(name, performance.now() + 5000);
          setTimeout(() => this.onChange(), 5100);
        },
      )
      .finally(() => {
        this.rasterLoading.delete(name);
        this.onChange();
      });
  }

  /** A unit square's two triangles, for the raster program. */
  private quad() {
    const gl = this.gl;
    if (!this.rasterQuad) {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(this.programs.raster.attributes.a_unit);
      gl.vertexAttribPointer(this.programs.raster.attributes.a_unit, 2, gl.FLOAT, false, 8, 0);
      gl.bindVertexArray(null);
      this.rasterQuad = vao;
    }
    return this.rasterQuad;
  }

  /** The raster map (OpenStreetMap's own) in place of the vector one. */
  private drawRaster(template: string) {
    this.clear([0.95, 0.94, 0.91, 1]);
    return this.drawRasterTiles(template, 19);
  }

  /**
   * A raster's tiles, 256 pixels each (their zoom is the app's), up to its
   * deepest: each tile the view needs, or while it loads the nearest above
   * it, the part of it standing for it.
   */
  private drawRasterTiles(template: string, maxZoom: number) {
    const gl = this.gl;
    const camera = this.camera;
    const z = Math.max(0, Math.min(maxZoom, Math.round(camera.zoom)));
    const needed = tilesFor(camera, z, 0);
    const program = this.programs.raster;
    gl.useProgram(program.program);
    gl.bindVertexArray(this.quad());
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(program.uniforms.u_image, 0);
    let complete = true;
    let drawn = 0;
    const scale = 2 ** camera.zoom;
    const left = camera.x * scale - camera.width / 2;
    const top = camera.y * scale - camera.height / 2;
    for (const key of needed) {
      let found = this.rasterTiles.get(`${template}|${keyOf(key)}`);
      let uv = [0, 0, 1, 1];
      if (!found) {
        if (!this.rasterRetryAt.has(`${template}|${keyOf(key)}`)) complete = false;
        this.loadRaster(template, key);
        for (let up = 1; up <= key.z && !found; up++) {
          found = this.rasterTiles.get(`${template}|${key.z - up}/${key.x >> up}/${key.y >> up}`);
          if (found) {
            const parts = 2 ** up;
            uv = [(key.x % parts) / parts, (key.y % parts) / parts, 1 / parts, 1 / parts];
          }
        }
        if (!found) continue;
      } else drawn++;
      found.used = this.frameCount;
      const size = (256 / 2 ** key.z) * scale;
      const x = key.x * size - left;
      const y = key.y * size - top;
      gl.bindTexture(gl.TEXTURE_2D, found.texture);
      gl.uniform4f(program.uniforms.u_rect, (x / camera.width) * 2 - 1, 1 - (y / camera.height) * 2, (size / camera.width) * 2, (-size / camera.height) * 2);
      gl.uniform4f(program.uniforms.u_uv, uv[0], uv[1], uv[2], uv[3]);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    // Only the latest few hundred tiles are kept.
    if (this.rasterTiles.size > 160)
      for (const [name, tile] of [...this.rasterTiles].sort((a, b) => a[1].used - b[1].used).slice(0, this.rasterTiles.size - 120)) {
        gl.deleteTexture(tile.texture);
        this.rasterTiles.delete(name);
      }
    return { complete: complete && this.rasterLoading.size === 0, drawn, covered: 1, fading: false };
  }

  // -------------------------------------------------------------------------
  // Drawing.

  /** A tile's labels at one of its steps, faded by `fade`. */
  private drawLabels(
    tile: GpuTile,
    s: number,
    fade: number,
    glZoom: number,
    clip: (t: ReturnType<typeof tileTransform>) => { scale: [number, number]; offset: [number, number] },
    color: (batch: BatchDef, name: string) => [number, number, number, number],
    paint: (batch: BatchDef, name: string) => number[],
    visibleAt: (batch: BatchDef) => boolean,
    edgeGamma: number,
  ) {
    const gl = this.gl;
    const text = this.programs.text;
    const batches = tile.batches;
    const step = tile.steps[s];
    if (!step?.mesh || fade <= 0) return;
    const { header } = tile.decoded;
    const t = tileTransform(this.camera, tile.key, header.extent);
    const { scale, offset } = clip(t);
    gl.bindVertexArray(step.mesh.vao);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, step.labels);
    gl.uniform2fv(text.uniforms.u_scale, scale);
    gl.uniform2fv(text.uniforms.u_offset, offset);
    for (const draw of tile.decoded.steps[s].draws) {
      const batch = batches[draw.batch];
      if (!visibleAt(batch)) continue;
      const size = sampleAt(paint(batch, "text-size"), glZoom);
      const fontScale = size / 24;
      gl.uniform1f(text.uniforms.u_font_scale, fontScale);
      const opacity = sampleAt(paint(batch, "text-opacity"), glZoom) * fade;
      const haloWidth = sampleAt(paint(batch, "text-halo-width"), glZoom);
      const offsetBytes = draw.first * (step.mesh.indexType === gl.UNSIGNED_INT ? 4 : 2);
      if (haloWidth > 0) {
        const haloBlur = sampleAt(paint(batch, "text-halo-blur"), glZoom);
        gl.uniform4fv(text.uniforms.u_color, premultiply(color(batch, "text-halo-color"), opacity));
        gl.uniform1f(text.uniforms.u_buff, (6 - haloWidth / fontScale) / 8);
        gl.uniform1f(text.uniforms.u_gamma, (haloBlur * 1.19 / 8 + edgeGamma) / fontScale);
        gl.drawElements(gl.TRIANGLES, draw.count, step.mesh.indexType, offsetBytes);
      }
      gl.uniform4fv(text.uniforms.u_color, premultiply(color(batch, "text-color"), opacity));
      gl.uniform1f(text.uniforms.u_buff, (256 - 64) / 256);
      gl.uniform1f(text.uniforms.u_gamma, edgeGamma / fontScale);
      gl.drawElements(gl.TRIANGLES, draw.count, step.mesh.indexType, offsetBytes);
    }
  }

  /**
   * Draws the view; says whether all it needs is in (`complete`), so the map
   * can say it's idle, and whether it's still fading labels or dashes (`animating`).
   */
  draw(): { complete: boolean; tiles: number; covered: number; dots: number; animating: boolean } {
    const gl = this.gl;
    this.frameCount++;
    if (!this.started) return { complete: false, tiles: 0, covered: 0, dots: 0, animating: false };
    const camera = this.camera;
    const dpr = this.dpr;
    const px: [number, number] = [2 / camera.width, -2 / camera.height];
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.groundDashes.update(camera, performance.now());
    // OpenStreetMap's own map where chosen; else the vector map, or without
    // one (the specs' builds) the ground in its tone.
    // The transit network over the base map's shapes: under the vector
    // map's labels (drawBase), over the raster map or the bare ground.
    const base = this.raster
      ? this.drawRaster(this.raster)
      : this.manifest
        ? this.drawBase(this.manifest, px)
        : (this.clear(plainGround[this.tone]), { complete: true, drawn: 0, covered: 1, fading: false });
    if (this.raster || !this.manifest) this.drawTransit(camera, px, dpr);
    this.images?.draw(camera, px);
    // The projects' shapes, then their dots, over the base map.
    if (this.strokes.length) this.drawProjects(px);
    if (this.dots?.count) {
      const program = this.programs.dot;
      gl.useProgram(program.program);
      gl.bindVertexArray(this.dots.vao);
      const scale = 2 ** camera.zoom;
      const left = camera.x * scale - camera.width / 2;
      const top = camera.y * scale - camera.height / 2;
      gl.uniform2f(program.uniforms.u_scale, scale * px[0], scale * px[1]);
      gl.uniform2f(program.uniforms.u_offset, -left * px[0] - 1, 1 - top * px[1]);
      gl.uniform2fv(program.uniforms.u_px, px);
      gl.uniform1f(program.uniforms.u_dpr, dpr);
      gl.drawArrays(gl.TRIANGLES, 0, this.dots.count);
    }
    gl.bindVertexArray(null);
    this.evict();
    return {
      complete: base.complete,
      tiles: base.drawn,
      covered: base.covered,
      dots: this.dotCount + this.strokes.length,
      animating: base.fading || this.groundDashes.fading,
    };
  }

  private clear(ground: number[]) {
    const gl = this.gl;
    gl.clearColor(ground[0], ground[1], ground[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** The base map: its tiles (or, while they load, the nearest above them), then their labels. */
  private drawBase(manifest: Manifest, px: [number, number]) {
    const gl = this.gl;
    const camera = this.camera;
    const dpr = this.dpr;
    const width = this.canvas.width;
    const height = this.canvas.height;
    const glZoom = camera.zoom - 1;
    const batches = manifest.batches;
    const tone = this.tone;
    const paint = (batch: BatchDef, name: string) => batch.paint[tone][name] as number[];
    const color = (batch: BatchDef, name: string) => colorAt(batch.paint[tone][name] as number[][], glZoom);
    const visibleAt = (batch: BatchDef) => glZoom >= batch.minzoom && glZoom < batch.maxzoom;
    // The ground, in the tone.
    const background = batches.find((batch) => batch.kind === "background");
    this.clear(background ? premultiply(color(background, "background-color"), sampleAt(paint(background, "background-opacity"), glZoom)) : [1, 1, 1, 1]);

    // The tiles the view needs, each drawn as itself or, while it loads, as
    // the loaded tiles under it (the view zoomed out from) and the nearest
    // above it, each clipped to where it stands in.
    const { ideal: needed, coarse } = this.wanted();
    let complete = true;
    const drawn: GpuTile[] = [];
    const clip = (t: ReturnType<typeof tileTransform>) => ({
      scale: [t.perUnit * px[0], t.perUnit * px[1]] as [number, number],
      offset: [t.x * px[0] - 1, 1 + t.y * px[1]] as [number, number],
    });
    const visits: { tile: GpuTile; scissor: [number, number, number, number]; scale: [number, number]; offset: [number, number]; perUnit: number }[] = [];
    /** Draws a tile clipped to where another (`at`, itself or one it stands in for) lies. */
    const visit = (tile: GpuTile, at: TileKey) => {
      tile.used = this.frameCount;
      // In device pixels.
      const own = tileTransform(camera, at, 1);
      const sx = Math.max(0, Math.floor(own.x * dpr));
      const sy = Math.max(0, Math.floor((camera.height - own.y - own.size) * dpr));
      const ex = Math.min(width, Math.ceil((own.x + own.size) * dpr));
      const ey = Math.min(height, Math.ceil((camera.height - own.y) * dpr));
      if (ex <= sx || ey <= sy) return;
      const t = tileTransform(camera, tile.key, tile.decoded.header.extent);
      visits.push({ tile, scissor: [sx, sy, ex - sx, ey - sy], ...clip(t), perUnit: t.perUnit });
    };
    let above: Set<string> | null = null;
    /** A tile loading: its quarters drawn from what's loaded under them, the rest from the tile above. */
    const cover = (key: TileKey, depth: number, fallback: GpuTile | null) => {
      const tile = depth > 0 && this.standsIn(keyOf(key)) ? this.tiles.get(keyOf(key)) : undefined;
      if (tile) return visit(tile, key);
      above ??= this.aboveLoaded();
      if (depth < GlRenderer.coverDepth && above.has(keyOf(key))) {
        for (let dy = 0; dy < 2; dy++)
          for (let dx = 0; dx < 2; dx++) cover({ z: key.z + 1, x: key.x * 2 + dx, y: key.y * 2 + dy }, depth + 1, fallback);
        return;
      }
      if (fallback) visit(fallback, key);
    };
    for (const key of needed) {
      const tile = this.tiles.get(keyOf(key));
      if (tile) {
        drawn.push(tile);
        visit(tile, key);
        continue;
      }
      // A tile that failed for now counts as in, as MapLibre counts an
      // errored tile, until it's asked for again.
      if (!this.missing.has(keyOf(key)) && !this.retryAt.has(keyOf(key))) complete = false;
      if (!this.missing.has(keyOf(key))) this.want(key);
      cover(key, 0, this.ancestor(key));
    }
    // The coarse tiles after: kept, and asked for if they aren't in.
    for (const key of coarse) {
      const tile = this.tiles.get(keyOf(key));
      if (tile) tile.used = this.frameCount;
      else if (!this.missing.has(keyOf(key))) this.want(key);
    }
    // The tiles' shapes in the style's order. Each batch's look is worked
    // out once a frame, not once a tile; programs and vertex arrays are
    // switched, and uniforms set, only where they change.
    const railsBack = Boolean(this.transit && this.transitLook?.shown);
    type Look = { color: Rgba; outset: number; blur: number; dashes: [number, number, number, number, number]; round: number };
    const looks = new Map<BatchDef, Look>();
    const lookOf = (batch: BatchDef, kind: "fill" | "line") => {
      let look = looks.get(batch);
      if (look) return look;
      if (kind === "fill") look = { color: premultiply(color(batch, "fill-color"), sampleAt(paint(batch, "fill-opacity"), glZoom)), outset: 0, blur: 0, dashes: [0, 0, 0, 0, 0], round: 0 };
      else {
        const widths = paint(batch, "line-width");
        // The base map's own railways step back while the transit layer draws them.
        const stepBack = railsBack && /rail/.test(batch.layer) ? 0.35 : 1;
        look = {
          color: premultiply(color(batch, "line-color"), sampleAt(paint(batch, "line-opacity"), glZoom) * stepBack),
          outset: sampleAt(widths, glZoom) / 2 + 0.5 / dpr,
          blur: sampleAt(paint(batch, "line-blur"), glZoom) + 1 / dpr,
          // Dashes in widths, a width no less than a pixel.
          dashes: this.groundDashes.values(batch.dashes, batch.dashes && ((at) => Math.max(sampleAt(widths, at - 1), 1))),
          round: batch.cap === "round" ? 1 : 0,
        };
      }
      looks.set(batch, look);
      return look;
    };
    const { fill, line } = this.programs;
    const uniforms = new Uniforms(gl);
    let program: Program | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    const bind = (next: Program, array: WebGLVertexArrayObject) => {
      if (program !== next) gl.useProgram((program = next).program);
      if (vao !== array) gl.bindVertexArray((vao = array));
    };
    gl.enable(gl.SCISSOR_TEST);
    for (const { tile, scissor, scale, offset, perUnit } of visits) {
      // Drawn on the page's thread, a tile's first draws go to the GPU on
      // their own: in one stretch with the rest at the frame's end they
      // held the page's own frames back, for up to half a second as a pan
      // began. Flushing after every tile doubled the GPU's time a frame;
      // from a worker they don't hold it back at all.
      const flush = onPage && tile.fresh;
      tile.fresh = false;
      if (flush) gl.flush();
      gl.scissor(scissor[0], scissor[1], scissor[2], scissor[3]);
      for (const draw of tile.draws) {
        const batch = tile.batches[draw.batch];
        if (!visibleAt(batch)) continue;
        if (draw.kind === "fill") {
          if (!tile.fill) continue;
          bind(fill, tile.fill.vao);
          const u = fill.uniforms;
          uniforms.f2(u.u_scale, scale[0], scale[1]);
          uniforms.f2(u.u_offset, offset[0], offset[1]);
          const c = lookOf(batch, "fill").color;
          uniforms.f4(u.u_color, c[0], c[1], c[2], c[3]);
          gl.drawElements(gl.TRIANGLES, draw.count, tile.fill.indexType, draw.first * (tile.fill.indexType === gl.UNSIGNED_INT ? 4 : 2));
        } else {
          if (!tile.line) continue;
          bind(line, tile.line.vao);
          const u = line.uniforms;
          const look = lookOf(batch, "line");
          uniforms.f2(u.u_scale, scale[0], scale[1]);
          uniforms.f2(u.u_offset, offset[0], offset[1]);
          uniforms.f2(u.u_px, px[0], px[1]);
          uniforms.f1(u.u_per_unit, perUnit);
          uniforms.f1(u.u_line_offset, 0);
          uniforms.f1(u.u_outset, look.outset);
          uniforms.f1(u.u_blur, look.blur);
          const d = look.dashes;
          uniforms.f4(u.u_dashes, d[0], d[1], d[2], d[3]);
          uniforms.f1(u.u_dash_fade, d[4]);
          uniforms.f1(u.u_round, look.round);
          const c = look.color;
          uniforms.f4(u.u_color, c[0], c[1], c[2], c[3]);
          gl.drawElements(gl.TRIANGLES, draw.count, tile.line.indexType, draw.first * (tile.line.indexType === gl.UNSIGNED_INT ? 4 : 2));
        }
      }
      if (flush) gl.flush();
    }
    gl.disable(gl.SCISSOR_TEST);
    // Labels are placed again as tiles come into the view or leave it, as
    // well as when they come in new.
    const drawnKey = drawn.map((tile) => keyOf(tile.key)).join(",");
    if (drawnKey !== this.drawnKey) {
      this.drawnKey = drawnKey;
      this.labelsStale = true;
    }

    // The roads' plates once the map is still and all its tiles are in;
    // then labels, each tile's at its step, over every tile's shapes.
    if (!this.moving && complete && this.signsStale) this.updateSigns(drawn);
    this.drawTransit(camera, px, dpr);
    this.updateLabels(drawn);
    const text = this.programs.text;
    gl.useProgram(text.program);
    gl.uniform1i(text.uniforms.u_atlas, 0);
    gl.uniform1i(text.uniforms.u_labels, 1);
    gl.uniform2fv(text.uniforms.u_px, px);
    // The baked overview's letters, or a tile worker's.
    let bound: TileSource | null = null;
    const bindAtlas = (source: TileSource, atlas: WebGLTexture) => {
      if (bound === source) return;
      bound = source;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, atlas);
      if (source !== "baked") gl.uniform2f(text.uniforms.u_atlas_size, streetAtlasSize.width, streetAtlasSize.height);
      else gl.uniform2f(text.uniforms.u_atlas_size, manifest.atlas.width, manifest.atlas.height);
    };
    const edgeGamma = 0.105 / dpr;
    const now = performance.now();
    let fading = false;
    for (const tile of drawn) {
      const { header } = tile.decoded;
      // The step at or below the view's zoom; a new one fades in as the
      // one before fades out.
      const active = stepAt(header, glZoom);
      // The first view's labels come at once, with it; a tile's coming in later fade in.
      if (!tile.labelStep) tile.labelStep = { current: active, previous: null, since: this.shownOnce ? now : -Infinity };
      else if (tile.labelStep.current !== active) tile.labelStep = { current: active, previous: tile.labelStep.current, since: now };
      const t = labelFade ? Math.min(1, (now - tile.labelStep.since) / labelFade) : 1;
      if (t < 1) fading = true;
      else tile.labelStep.previous = null;
      const showing: [number, number][] = [[tile.labelStep.current, t]];
      if (tile.labelStep.previous !== null && t < 1) showing.push([tile.labelStep.previous, 1 - t]);
      const atlas = tile.source === "baked" ? this.atlas : this.streetMaker?.atlas;
      if (!atlas) continue;
      bindAtlas(tile.source, atlas);
      for (const [s, fade] of showing) this.drawLabels(tile, s, fade, glZoom, clip, color, paint, visibleAt, edgeGamma);
    }
    this.drawPlates(px);
    if (complete) this.shownOnce = true;
    this.lastDrawn = new Set(visits.map((visit) => keyOf(visit.tile.key)));
    this.cameIn.clear();
    let area = 0;
    for (const { scissor } of visits) area += scissor[2] * scissor[3];
    return { complete: complete && !fading, drawn: drawn.length, covered: Math.min(1, area / (width * height)), fading };
  }
}

