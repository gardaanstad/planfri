/**
 * The base map's tiles: which the view needs, fetched and made ready on the
 * GPU, kept for a while, and stood in for while they load. The overview's
 * are baked (scripts/bake.ts), decoded in a worker of their own once it's up
 * (decode-worker.ts); the street map's past its deepest are made as they're
 * needed by another (tile-worker.ts), with its own batches and letters.
 */
import { type BatchDef, type DecodedTile, decodeTile, type DrawRange, fillStride, type Manifest, type TileHeader } from "../../lib/baked-tiles";
import { lineStride, type MeshData } from "../../lib/line-strip";
import { type Camera, keyOf, type TileKey, tilesFor } from "./camera";
import type { FromDecoder, ToDecoder } from "./decode-worker";
import { dropMesh, type Layout, makeMesh, type Mesh, newAtlas, type Program } from "./gl";
import type { AtlasUpload } from "./glyphs";
import { fetchBakedTile, streetAtlasSize, streetMaxZoom } from "./sources";
import type { FromTiles, ToTiles } from "./tile-worker";

/** Where a tile came from: baked, or made by the street map's worker, its letters in that one's atlas. */
export type TileSource = "baked" | "streets";

export type GpuTile = {
  key: TileKey;
  name: string;
  source: TileSource;
  header: TileHeader;
  fill: Mesh | null;
  line: Mesh | null;
  /** Its draws in the style's order, fills and lines among each other. */
  draws: (DrawRange & { kind: "fill" | "line" })[];
  /**
   * Its labels at each zoom step: the letters, here until the step is first
   * shown (a city's deepest tile has nine steps, more bytes than all its
   * shapes), then on the GPU (label-layer.ts).
   */
  steps: { letters: MeshData | null; draws: DrawRange[] }[];
  /** The frame it was last of use in. */
  used: number;
  /** Not drawn yet: its first draw uploads its buffers on the GPU. */
  fresh: boolean;
  /** Its streets' names repeated along them: asked for once the map is close in on it (`relabel`). */
  names?: "asked" | "in";
};

/** What stands where: a tile drawn over a place, its own or that of one still loading. */
export type Visit = { tile: GpuTile; at: TileKey };

/** What the view shows of the base map. */
export type TileView = {
  /** The tiles' zoom, and those of the ones needed that are in. */
  z: number;
  drawn: GpuTile[];
  /** Those needed and not in, each with the nearest tile above it that is. */
  pending: Map<string, GpuTile | null>;
  visits: Visit[];
  /** All that's needed is in, or can't be had now. */
  complete: boolean;
};

const fillLayout: Layout = { stride: fillStride, attributes: { a_pos: [2, "SHORT", 0], a_batch: [1, "UNSIGNED_SHORT", 4] } };
const lineLayout: Layout = {
  stride: lineStride,
  attributes: { a_pos: [2, "SHORT", 0], a_extrude: [4, "BYTE", 4], a_distance: [1, "UNSIGNED_SHORT", 8], a_batch: [1, "UNSIGNED_SHORT", 10] },
};

/**
 * MapLibre's zoom a view's tiles are at: the baked overview's, and past its
 * deepest the street map's, made as they're needed. Drawn larger past the
 * deepest of those.
 */
function tileZoom({ streets, minZoom, maxZoom }: Manifest, camera: Camera) {
  const z = Math.floor(camera.zoom - 1);
  return streets && z > maxZoom ? Math.min(streetMaxZoom, z) : Math.max(minZoom, Math.min(maxZoom, z));
}

/**
 * A view's tiles, at zoom `z`, and the coarse ones to keep under them: the
 * baked overview's deepest under the street map, else three zooms up.
 * `first` are those to ask for first as the map opens: the street map's
 * tiles take a while to make, and the overview stands in; the overview's
 * own on a slow line would take turns with tiles coarser yet.
 */
export function tilesOf(manifest: Manifest, camera: Camera) {
  const { minZoom, maxZoom } = manifest;
  const z = tileZoom(manifest, camera);
  const ideal = tilesFor(camera, z, 32);
  const coarseZoom = z > maxZoom ? maxZoom : Math.max(minZoom, z - 3);
  const coarse = coarseZoom < z ? tilesFor(camera, coarseZoom, 32) : [];
  return { z, ideal, coarse, first: z > maxZoom ? [...ideal, ...coarse] : ideal };
}

/** A tile there's none of: not baked, or none in the source there (the open sea). */
class NoTile extends Error {}

/** A worker asked for tiles by number: one asked for again after it was let go of is a new ask. */
class Asks<Answer> {
  private last = 0;
  private waiting = new Map<number, (answer: Answer) => void>();
  constructor(private worker: Worker) {}
  /** Asks, `answered` told; let go of as `signal` says, the worker stops on it. */
  ask(message: (id: number) => ToDecoder | ToTiles, signal: AbortSignal) {
    const id = ++this.last;
    return new Promise<Answer>((resolve, reject) => {
      this.waiting.set(id, resolve);
      signal.addEventListener(
        "abort",
        () => {
          if (!this.waiting.delete(id)) return;
          this.worker.postMessage({ type: "cancel", id } satisfies ToDecoder & ToTiles);
          reject(signal.reason);
        },
        { once: true },
      );
      this.worker.postMessage(message(id));
    });
  }
  answer(id: number, answer: Answer) {
    this.waiting.get(id)?.(answer);
    this.waiting.delete(id);
  }
  /** Every one waited for answered so, as the worker is gone. */
  end(answer: Answer) {
    for (const answered of this.waiting.values()) answered(answer);
    this.waiting.clear();
  }
}

/** Whether the reader asked their browser to spare them data: nothing's fetched ahead of need then. */
const savesData = () => Boolean((navigator as { connection?: { saveData?: boolean } }).connection?.saveData);

type Decoder = { worker: Worker; ready: boolean; asks: Asks<{ tile: DecodedTile | null; none?: boolean }> };
type Maker = { worker: Worker; asks: Asks<{ tile: DecodedTile | null; retry?: boolean }> };

/** How long a tile that failed is let be before it's asked for again, in milliseconds: doubled each time it fails, to the second number. */
const retryAfter = 2000;
const retryAtMost = 30_000;
/** Loads under way at most from each source: the street map's, slow to fetch and make, don't hold up the overview's, which the map falls back on. */
const atOnce: Record<TileSource, number> = { baked: 6, streets: 12 };
/** How many zooms down loaded tiles stand in for one loading, as MapLibre's do. */
const coverDepth = 3;
/** Tiles kept: past the first number, the oldest go until the second's left. */
const keptAtMost = 96;
const keptAtLeast = 64;

export class TileStore {
  private tiles = new Map<string, GpuTile>();
  private baked: Set<string>;
  /** Tiles being fetched or made, each with what stops it once the view no longer needs it. */
  private loading = new Map<string, () => void>();
  private inFlight: Record<TileSource, number> = { baked: 0, streets: 0 };
  private queue: TileKey[] = [];
  private missing = new Set<string>();
  /** Tiles that failed for a while (not for want of one): when to ask for them again, and how long that was put off. */
  private failed = new Map<string, { until: number; wait: number }>();
  /** The tiles the view needs, and the coarse ones kept under it to fall back on. */
  private needed = new Set<string>();
  /**
   * The tiles the last frame drew, and those come in since: the only ones
   * that stand in for tiles above them, as MapLibre's do. Others kept from
   * further back would be dozens of a street map's tiles drawn small, at
   * the cost of drawing them all.
   */
  private lastDrawn = new Set<string>();
  private decoder: Decoder | null = null;
  private maker: Maker | null = null;
  private frame = 0;
  private gone = false;
  /** A view has been whole: from then on, the coarse tiles are asked for along with the view's. */
  private opened = false;
  /** By source: what a tile's draws name, added to as tiles bring more. */
  readonly batches: Record<TileSource, BatchDef[]>;
  /** The street map's letters, as its worker has sent them. */
  streetAtlas: WebGLTexture | null = null;
  /** Called when something new can be drawn (a tile in). */
  onChange: () => void = () => {};
  /** Called as a tile is let go of. */
  onDrop: (tile: GpuTile) => void = () => {};
  /** Called as one with other labels takes a tile's place, its shapes with it. */
  onRelabel: (before: GpuTile) => void = () => {};

  constructor(
    private gl: WebGL2RenderingContext,
    private programs: { fill: Program; line: Program },
    private base: string,
    private manifest: Manifest,
    /** Tiles already asked for, by name (start.ts). */
    private opening: Map<string, Promise<ArrayBuffer | null>>,
  ) {
    this.batches = { baked: manifest.batches, streets: [] };
    this.baked = new Set(manifest.tiles);
    this.startDecoder();
    addEventListener("online", this.online);
  }

  /** The network's back: what failed without it is asked for at once. */
  private online = () => {
    this.failed.clear();
    this.onChange();
  };

  // -------------------------------------------------------------------------
  // Which tiles.

  /**
   * The view's tiles, and the coarse tiles under them, kept so a zoom out
   * or a pan past what's loaded shows a blurred map rather than none.
   * MapLibre keeps parents and children likewise.
   * And where the map is on its way somewhere (`heading`), that view's:
   * a flight is over before the tiles it passes would be in, and with its
   * end's asked for as it sets off, they're there as it lands.
   * Loads for an earlier view stop, making room for this one's.
   */
  private wanted(camera: Camera, heading: Camera | null) {
    const tiles = tilesOf(this.manifest, camera);
    const ahead = heading ? tilesFor(heading, tileZoom(this.manifest, heading), 32) : [];
    this.needed = new Set([...tiles.ideal, ...tiles.coarse, ...ahead].map(keyOf));
    let cancelled = false;
    for (const [name, cancel] of this.loading)
      if (!this.needed.has(name)) {
        cancel();
        cancelled = true;
      }
    if (cancelled) this.pump();
    // Before those of the view it's passing.
    for (const key of ahead) {
      const tile = this.tiles.get(keyOf(key));
      if (tile) tile.used = this.frame;
      else this.want(key);
    }
    return tiles;
  }

  /** Asks for the view's tiles now, without drawing. */
  prefetch(camera: Camera) {
    for (const key of this.wanted(camera, null).first) this.want(key);
  }

  /** The view's tiles, asked for where they aren't in, and what stands in for those; `heading`, the view the map is on its way to. */
  view(camera: Camera, heading: Camera | null): TileView {
    this.frame++;
    const { z, ideal, coarse } = this.wanted(camera, heading);
    // On its way through this zoom to another, what's in is drawn; street
    // tiles fetched for it would be in once it's gone.
    const passing = heading !== null && z > this.manifest.maxZoom && tileZoom(this.manifest, heading) !== z;
    const view: TileView = { z, drawn: [], pending: new Map(), visits: [], complete: true };
    const visit = (tile: GpuTile, at: TileKey) => {
      tile.used = this.frame;
      view.visits.push({ tile, at });
    };
    let above: Set<string> | null = null;
    /** A tile loading: its quarters drawn from what's loaded under them, the rest from the tile above. */
    const cover = (key: TileKey, depth: number, fallback: GpuTile | null) => {
      const name = keyOf(key);
      const tile = depth > 0 && this.lastDrawn.has(name) ? this.tiles.get(name) : undefined;
      if (tile) return visit(tile, key);
      above ??= this.aboveDrawn();
      if (depth < coverDepth && above.has(name)) {
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) cover({ z: key.z + 1, x: key.x * 2 + dx, y: key.y * 2 + dy }, depth + 1, fallback);
        return;
      }
      if (fallback) visit(fallback, key);
    };
    for (const key of ideal) {
      const name = keyOf(key);
      const tile = this.tiles.get(name);
      if (tile) {
        view.drawn.push(tile);
        visit(tile, key);
        continue;
      }
      // A tile that failed for now counts as in, as MapLibre counts an
      // errored tile, until it's asked for again.
      if (!this.missing.has(name) && !this.failed.has(name)) view.complete = false;
      if (!passing) this.want(key);
      const fallback = this.ancestor(key);
      view.pending.set(name, fallback);
      cover(key, 0, fallback);
    }
    // The coarse tiles after: kept, and asked for if they aren't in (as the
    // map opens on the overview, once its own are).
    const coarseNow = this.opened || view.complete || z > this.manifest.maxZoom;
    for (const key of coarse) {
      const tile = this.tiles.get(keyOf(key));
      if (tile) tile.used = this.frame;
      else if (coarseNow) this.want(key);
    }
    this.opened ||= view.complete;
    this.lastDrawn = new Set(view.visits.map(({ tile }) => tile.name));
    // The overview's in: the street map's worker is started, so it's up as the map is zoomed in.
    if (view.complete && !this.maker && this.manifest.streets && !savesData()) this.startMaker();
    return view;
  }

  /** Keeps a tile for another while: something of it still shows. */
  keep(tile: GpuTile) {
    tile.used = this.frame;
  }

  /** The nearest loaded tile above one, to draw while it loads. */
  private ancestor(key: TileKey) {
    for (let d = 1; d <= key.z; d++) {
      const tile = this.tiles.get(`${key.z - d}/${key.x >> d}/${key.y >> d}`);
      if (tile) return tile;
    }
    return null;
  }

  /** The places above tiles that may stand in for them, within `coverDepth` zooms. */
  private aboveDrawn() {
    const above = new Set<string>();
    for (const name of this.lastDrawn) {
      const key = this.tiles.get(name)?.key;
      if (key) for (let d = 1; d <= coverDepth && d <= key.z; d++) above.add(`${key.z - d}/${key.x >> d}/${key.y >> d}`);
    }
    return above;
  }

  // -------------------------------------------------------------------------
  // Loading them.

  private want(key: TileKey) {
    const name = keyOf(key);
    if (this.tiles.has(name) || this.loading.has(name) || this.missing.has(name)) return;
    if ((this.failed.get(name)?.until ?? 0) > performance.now()) return;
    if (!this.queue.some((other) => keyOf(other) === name)) this.queue.push(key);
    this.pump();
  }

  private pump() {
    for (let i = 0; i < this.queue.length; ) {
      const key = this.queue[i];
      const name = keyOf(key);
      if (!this.needed.has(name) || this.tiles.has(name) || this.loading.has(name)) {
        this.queue.splice(i, 1);
        continue;
      }
      const source: TileSource = key.z > this.manifest.maxZoom ? "streets" : "baked";
      if (this.inFlight[source] >= atOnce[source]) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      void this.start(key, name, source);
    }
  }

  private async start(key: TileKey, name: string, source: TileSource) {
    const controller = new AbortController();
    const { signal } = controller;
    let settled = false;
    const release = () => {
      if (settled) return false;
      settled = true;
      this.inFlight[source]--;
      this.loading.delete(name);
      return true;
    };
    this.inFlight[source]++;
    this.loading.set(name, () => {
      release();
      controller.abort();
    });
    try {
      const tile = await (source === "streets" ? this.make(key, signal) : this.fetchBaked(name, signal));
      signal.throwIfAborted();
      this.upload(key, name, tile, source);
      this.failed.delete(name);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof NoTile) this.missing.add(name);
      else {
        // Asked for again in a while, the map drawn again then.
        const wait = Math.min(retryAtMost, (this.failed.get(name)?.wait ?? retryAfter / 2) * 2);
        this.failed.set(name, { until: performance.now() + wait, wait });
        setTimeout(() => this.onChange(), wait + 100);
      }
    } finally {
      if (release()) {
        this.pump();
        this.onChange();
      }
    }
  }

  private async fetchBaked(name: string, signal: AbortSignal) {
    if (!this.baked.has(name)) throw new NoTile();
    const url = new URL(`${this.base}tiles/${name}.pft`, location.href).href;
    const early = await this.opening.get(name)?.catch(() => null);
    this.opening.delete(name);
    if (early) return decodeTile(early, this.manifest);
    if (this.decoder?.ready) {
      const { tile, none } = await this.decoder.asks.ask((id) => ({ type: "tile", id, url }), signal);
      if (!tile) throw none ? new NoTile() : new Error(`${name}: failed`);
      return tile;
    }
    // The first view's, before the worker is up.
    const data = await fetchBakedTile(url, signal);
    if (!data) throw new NoTile();
    return decodeTile(data, this.manifest);
  }

  private async make({ z, x, y }: TileKey, signal: AbortSignal) {
    const { tile, retry } = await this.startMaker().asks.ask((id) => ({ type: "make", id, z, x, y }), signal);
    if (!tile) throw retry ? new Error(`${z}/${x}/${y}: failed`) : new NoTile();
    return tile;
  }

  /**
   * The street map's deepest tiles drawn close in, their labels asked for
   * again with streets' names repeated along them, and put in their place
   * as they come; those shown go on as they are until then.
   */
  relabel(drawn: readonly GpuTile[]) {
    for (const tile of drawn) {
      if (tile.names || tile.source !== "streets" || tile.key.z !== streetMaxZoom) continue;
      tile.names = "asked";
      const { z, x, y } = tile.key;
      void this.startMaker()
        .asks.ask((id) => ({ type: "make", id, z, x, y, relabel: true }), new AbortController().signal)
        .then(({ tile: made }) => {
          // Not to be had, or the tile has gone meanwhile.
          if (!made || this.gone || this.tiles.get(tile.name) !== tile) return;
          const { labels, steps } = made.header;
          this.tiles.set(tile.name, { ...tile, names: "in", header: { ...tile.header, labels, steps }, steps: made.steps.map(({ draws, ...letters }) => ({ letters, draws })) });
          this.onRelabel(tile);
          this.onChange();
        });
    }
  }

  private startDecoder() {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./decode-worker.ts", import.meta.url), { type: "module" });
    } catch {
      return;
    }
    const decoder: Decoder = { worker, ready: false, asks: new Asks(worker) };
    worker.onmessage = ({ data: message }: MessageEvent<FromDecoder>) => {
      if (message.type === "ready") decoder.ready = true;
      else decoder.asks.answer(message.id, message);
    };
    // Its code failing to load or run: the tiles waited for are asked for
    // again later, decoded here.
    worker.onerror = () => {
      worker.terminate();
      if (this.decoder === decoder) this.decoder = null;
      decoder.asks.end({ tile: null });
    };
    const { batches, letters } = this.manifest;
    worker.postMessage({ type: "init", batches, letters } satisfies ToDecoder);
    this.decoder = decoder;
  }

  /** The street map's tile worker, started once the first view is in, or as its tiles are first needed. */
  private startMaker() {
    if (this.maker) return this.maker;
    const worker = new Worker(new URL("./tile-worker.ts", import.meta.url), { type: "module" });
    const maker: Maker = { worker, asks: new Asks(worker) };
    worker.onmessage = ({ data: message }: MessageEvent<FromTiles>) => {
      // Its batches and letters first: the tile's draws name them.
      this.batches.streets.push(...message.batches);
      this.addLetters(message.glyphs);
      maker.asks.answer(message.id, message);
    };
    // Its code failing to load or run: the tiles waited for are asked for
    // again later, from a worker started afresh, which numbers its batches
    // and places its letters anew: the tiles it made go.
    worker.onerror = () => {
      worker.terminate();
      if (this.maker === maker) {
        this.maker = null;
        for (const tile of [...this.tiles.values()]) if (tile.source === "streets") this.drop(tile);
        this.batches.streets.length = 0;
        this.gl.deleteTexture(this.streetAtlas);
        this.streetAtlas = null;
      }
      maker.asks.end({ tile: null, retry: true });
    };
    worker.postMessage({ type: "init", base: new URL(this.base, location.href).href, style: this.manifest.streets!, version: this.manifest.source } satisfies ToTiles);
    return (this.maker = maker);
  }

  /** Others get the street map's tiles as its worker reads them, down a port (shared-tile.ts). */
  serve(port: MessagePort) {
    if (this.manifest.streets && !this.gone) this.startMaker().worker.postMessage({ type: "serve", port } satisfies ToTiles, [port]);
  }

  /** Letters the tile worker packed, into its atlas at their places. */
  private addLetters(uploads: AtlasUpload[]) {
    if (!uploads.length) return;
    const { gl } = this;
    this.streetAtlas ??= newAtlas(gl, "distances", streetAtlasSize);
    gl.bindTexture(gl.TEXTURE_2D, this.streetAtlas);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    for (const { x, y, bitmap } of uploads)
      if (bitmap.width && bitmap.height) gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, bitmap.width, bitmap.height, gl.RED, gl.UNSIGNED_BYTE, bitmap.data);
  }

  private upload(key: TileKey, name: string, { header, fill, line, steps }: DecodedTile, source: TileSource) {
    if (this.gone) return;
    const batches = this.batches[source];
    this.tiles.set(name, {
      key,
      name,
      source,
      header,
      fill: makeMesh(this.gl, this.programs.fill, fillLayout, fill),
      line: makeMesh(this.gl, this.programs.line, lineLayout, line),
      draws: [...fill.draws.map((draw) => ({ ...draw, kind: "fill" as const })), ...line.draws.map((draw) => ({ ...draw, kind: "line" as const }))].sort(
        (a, b) => batches[a.batch].order - batches[b.batch].order,
      ),
      steps: steps.map(({ draws, ...letters }) => ({ letters, draws })),
      used: this.frame,
      fresh: true,
    });
    // It may stand in for one above it from now.
    this.lastDrawn.add(name);
  }

  /** Lets go of the tiles longest out of use, past a number. */
  evict() {
    if (this.tiles.size <= keptAtMost) return;
    const old = [...this.tiles.values()].sort((a, b) => a.used - b.used).slice(0, this.tiles.size - keptAtLeast);
    for (const tile of old) if (tile.used < this.frame) this.drop(tile);
  }

  private drop(tile: GpuTile) {
    dropMesh(this.gl, tile.fill);
    dropMesh(this.gl, tile.line);
    this.tiles.delete(tile.name);
    this.onDrop(tile);
  }

  /** Stops the workers and the loads; what's on the GPU goes with its context. */
  destroy() {
    this.gone = true;
    removeEventListener("online", this.online);
    for (const cancel of [...this.loading.values()]) cancel();
    this.decoder?.worker.terminate();
    this.maker?.worker.terminate();
    this.decoder = null;
    this.maker = null;
  }
}
