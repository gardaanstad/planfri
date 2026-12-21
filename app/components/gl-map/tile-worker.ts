/**
 * The street map's tiles, made as the map needs them past the baked
 * overview, off the thread that draws: OpenFreeMap's vector tiles drawn as
 * the style the bake wrote says (streets.json) into the map's own tiles
 * (vector/tile.ts), decoded for the GPU here. Their labels are shaped with
 * letters packed into an atlas of their own as they come, and laid out for
 * the map to place in the view it shows.
 *
 * Each tile's answer carries the batches and letters it brought that the
 * map hasn't had yet: one worker makes them all, so their numbers and
 * places hold.
 */
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import type { BatchDef, DecodedTile } from "../../lib/baked-tiles";
import { decodeTile, tileBuffers } from "../../lib/baked-tiles";
import { type AtlasUpload, type Glyph, GlyphAtlas, parseGlyphPbf } from "./glyphs";
import { BatchTable } from "./vector/batches";
import { type Candidate, shape, shapingFont, stepLabels } from "./vector/labels";
import { type CompiledLayer, compileStyle, isVectorLayer } from "./vector/style";
import { tileGeometry, writeTile } from "./vector/tile";
import type { LayerSpecification } from "@maplibre/maplibre-gl-style-spec";

/** The street map's style as the bake writes it for the worker: the layers it draws, in each tone. */
export type StreetStyle = { light: LayerSpecification[]; dark: LayerSpecification[] };

/** A tile asked for under a number of the map's, or let go of (no longer needed) by it. */
export type ToTiles = { type: "init"; style: string } | { type: "make"; id: number; z: number; x: number; y: number } | { type: "cancel"; id: number };

export type FromTiles = {
  type: "tile";
  /** The number it was asked for under. */
  id: number;
  /** Null where the source has no tile (the open sea far out, say), or it failed (`retry`). */
  tile: DecodedTile | null;
  /** It failed, not for want of a tile: worth asking for again later. */
  retry?: boolean;
  /** Batches made since the last answer, numbered on from those before. */
  batches: BatchDef[];
  /** Letters packed since the last answer, for the map's copy of the atlas. */
  glyphs: AtlasUpload[];
};

/** The letters' atlas: room for the scripts Norwegian places are named in, three fonts over. */
export const streetAtlasSize = { width: 1024, height: 1024 };

/** Tile units across a tile: the street zooms draw each from its zoom to the next, past 1000 pixels. */
const extent = 4096;
/** OpenFreeMap's deepest tiles (MapLibre's zoom), drawn larger beyond. */
export const sourceMaxZoom = 14;
/** The deepest zoom (MapLibre's) labels are laid out for: the map's deepest. */
const deepestStep = 18;

type WorkerScope = {
  postMessage: (message: FromTiles, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<ToTiles>) => void) | null;
};
const scope = self as unknown as WorkerScope;

let layers: CompiledLayer[] = [];
let batches: BatchTable | null = null;
// The street style, read as the worker starts (`init`, its first message),
// and again by the next tile if that failed.
let styleUrl = "";
let ready: Promise<void> | null = null;
const readStyle = () =>
  (ready ??= fetch(styleUrl)
    .then((response) => (response.ok ? (response.json() as Promise<StreetStyle>) : Promise.reject(new Error(`${styleUrl}: ${response.status}`))))
    .then((style) => {
      const light = compileStyle(style.light);
      layers = light.filter(isVectorLayer);
      batches = new BatchTable({ light, dark: compileStyle(style.dark) });
    })
    .catch((error: unknown) => {
      ready = null;
      throw error;
    }));

let sent = 0;
const atlas = new GlyphAtlas(streetAtlasSize.width, streetAtlasSize.height);
let uploads: AtlasUpload[] = [];

// OpenFreeMap's tiles, at their current version.
/** A failure for want of a tile: none to make there. */
class NoTile extends Error {}

// A failure isn't kept: the next tile asks again. An answer that there's
// none (a 4xx) is no tiles to make.
let template: Promise<string> | null = null;
const templateOf = () =>
  (template ??= fetch("https://tiles.openfreemap.org/planet")
    .then((response) =>
      response.ok
        ? response.json()
        : Promise.reject(response.status >= 400 && response.status < 500 ? new NoTile() : new Error(`tile index: ${response.status}`)),
    )
    .then((index: { tiles: string[] }) => index.tiles[0])
    .catch((error: unknown) => {
      template = null;
      throw error;
    }));

// Fonts' letters, a range of 256 at a time, each fetched once.
const glyphs = new Map<string, Map<number, Glyph>>();
const ranges = new Map<string, Promise<void>>();
/** Our own copies of the fonts carry OpenFreeMap's letters. */
const fontOf = (stack: string) => stack.split(",")[0].replace(/^Planfri /, "");
function loadRange(stack: string, start: number) {
  const key = `${stack}|${start}`;
  let loading = ranges.get(key);
  if (!loading) {
    const url = `https://tiles.openfreemap.org/fonts/${encodeURIComponent(fontOf(stack))}/${start}-${start + 255}.pbf`;
    const read = () =>
      fetch(url).then((response) => {
        if (response.ok) return response.arrayBuffer();
        // Not there: asked for no more.
        if (response.status >= 400 && response.status < 500) return null;
        throw new Error(`${url}: ${response.status}`);
      });
    loading = read()
      // Once more in a moment: the tile waits for its names.
      .catch(() => new Promise((resolve) => setTimeout(resolve, 1000)).then(read))
      .then((bytes) => {
        if (!bytes) return;
        const own = glyphs.get(stack) ?? new Map<number, Glyph>();
        glyphs.set(stack, own);
        const parsed = parseGlyphPbf(bytes);
        for (const glyph of parsed) own.set(glyph.id, glyph);
        uploads.push(...atlas.add(stack, parsed).added);
      })
      // A range that won't come leaves its letters out, as MapLibre does,
      // until another tile asks for it.
      .catch(() => void ranges.delete(key));
    ranges.set(key, loading);
  }
  return loading;
}

/** The order labels are placed in, most important first (lower first): each layer from the top of the style down, then by sort key and rank. */
const orderOf = (candidate: Candidate) =>
  (1000 - candidate.layer.index) * 1e7 + (Math.max(-999, Math.min(999, candidate.sortKey)) + 1000) * 1e3 + Math.min(999, candidate.rank);

/** A source tile's bytes, OpenFreeMap's. */
async function sourceTile(z: number, x: number, y: number, signal: AbortSignal) {
  const url = (await templateOf()).replace("{z}", `${z}`).replace("{x}", `${x}`).replace("{y}", `${y}`);
  const response = await fetch(url, { signal });
  if (response.status === 204 || (response.status >= 400 && response.status < 500)) throw new NoTile();
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * The zooms a tile's labels are laid out at: its own and the half step
 * past it; the deepest tiles', drawn on past their zoom, on to where the
 * style's last labels come in. The same for every tile of a zoom, which
 * the map places together.
 */
function stepsOf(z: number) {
  const last = z >= sourceMaxZoom ? Math.min(deepestStep, Math.max(z + 0.5, ...layers.filter((layer) => layer.type === "symbol").map((layer) => Math.ceil(layer.minzoom * 2) / 2))) : z + 0.5;
  const steps: number[] = [];
  for (let zoom = z; zoom <= last; zoom += 0.5) steps.push(zoom);
  return steps;
}

async function make(z: number, x: number, y: number, signal: AbortSignal): Promise<DecodedTile> {
  await readStyle();
  const bytes = await sourceTile(z, x, y, signal);
  if (!bytes.length) throw new NoTile();
  signal.throwIfAborted();
  const table = batches!;
  const candidates: Candidate[] = [];
  // The deepest tiles are drawn on past their zoom: their layers that only
  // show deeper still come in them too, as MapLibre draws them.
  const geometry = tileGeometry({ z, x, y }, new VectorTile(new Pbf(bytes)), layers, table, extent, candidates, 0, z >= sourceMaxZoom);
  // The letters the labels are written in, then their shapes.
  const wanted = new Set<string>();
  for (const candidate of candidates)
    for (const char of candidate.text) wanted.add(`${candidate.stack}|${Math.floor(char.codePointAt(0)! / 256) * 256}`);
  await Promise.all([...wanted].map((key) => {
    const at = key.lastIndexOf("|");
    return loadRange(key.slice(0, at), Number(key.slice(at + 1)));
  }));
  signal.throwIfAborted();
  const shaped = candidates.filter((candidate) => shape(candidate, shapingFont(glyphs.get(candidate.stack), atlas.font(candidate.stack))));
  const steps = stepsOf(z).map((zoom) => ({ zoom, placed: stepLabels(shaped, zoom) }));
  const file = writeTile(geometry, steps, table, orderOf);
  return decodeTile(file.buffer as ArrayBuffer, table.batches);
}

/** The tiles being made, by the number each was asked for under, to stop those let go of. */
const making = new Map<number, AbortController>();

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "init") {
    styleUrl = message.style;
    void readStyle().catch(() => {});
    return;
  }
  if (message.type === "cancel") {
    making.get(message.id)?.abort();
    return;
  }
  const { id, z, x, y } = message;
  const controller = new AbortController();
  making.set(id, controller);
  let retry = false;
  // Answered even when let go of: the answer carries the batches and letters made meanwhile.
  void make(z, x, y, controller.signal)
    .catch((error: unknown) => {
      retry = !(error instanceof NoTile);
      return null;
    })
    .then((tile) => {
      making.delete(id);
      const fresh = batches?.batches.slice(sent) ?? [];
      sent += fresh.length;
      const glyphUploads = uploads;
      uploads = [];
      // The letters' bitmaps are copied: they're small, and may share the
      // buffer their range was read into.
      scope.postMessage({ type: "tile", id, tile, batches: fresh, glyphs: glyphUploads, ...(retry && { retry }) }, tile ? tileBuffers(tile) : []);
    });
};
