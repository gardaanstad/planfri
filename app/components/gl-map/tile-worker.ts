/**
 * The street map's tiles, made as the map needs them past the baked
 * overview, off the thread that draws: OpenFreeMap's vector tiles drawn as
 * the style the bake wrote says (streets.json) into the map's own tiles
 * (vector/tile.ts), built for the GPU here. Their labels are shaped with
 * letters packed into an atlas of their own as they come, and laid out for
 * the map to place in the view it shows.
 *
 * Each tile's answer carries the batches and letters it brought that the
 * map hasn't had yet: one worker makes them all, so their numbers and
 * places hold.
 */
import { type BatchDef, type DecodedTile, lettersFile, tileBuffers } from "../../lib/baked-tiles";
import { type AtlasUpload, type Glyph, GlyphAtlas, parseGlyphPbf } from "./glyphs";
import { fetchBakedTile, isNone, streetAtlasSize, streetMaxZoom } from "./sources";
import { BatchTable } from "./vector/batches";
import { type Candidate, fontStackOf, shape, shapingFont, stepLabels } from "./vector/labels";
import { type CompiledLayer, compileStyle, isVectorLayer } from "./vector/style";
import { buildTile, tileGeometry } from "./vector/tile";
import type { LayerSpecification } from "@maplibre/maplibre-gl-style-spec";

/** The street map's style as the bake writes it for the worker: the layers it draws, in each tone. */
export type StreetStyle = { light: LayerSpecification[]; dark: LayerSpecification[] };

/** A tile asked for under a number of the map's, or let go of (no longer needed) by it. */
export type ToTiles = { type: "init"; base: string; style: string; version: string } | { type: "make"; id: number; z: number; x: number; y: number } | { type: "cancel"; id: number };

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

/** Tile units across a tile: the street zooms draw each from its zoom to the next, past 1000 pixels. */
const extent = 4096;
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
/** Where the bake is served. */
let base = "";
let ready: Promise<void> | null = null;
const readStyle = () =>
  (ready ??= fetch(styleUrl)
    .then((response) => (response.ok ? (response.json() as Promise<StreetStyle>) : Promise.reject(new Error(`${styleUrl}: ${response.status}`))))
    .then((style) => {
      const light = compileStyle(style.light);
      layers = light.filter(isVectorLayer);
      batches = new BatchTable({ light, dark: compileStyle(style.dark) });
      // Every tile has names, and nearly all in these letters: asked for
      // along with the first tile, not once it's in and read.
      if (asked) loadFirstLetters();
    })
    .catch((error: unknown) => {
      ready = null;
      throw error;
    }));

let sent = 0;
const atlas = new GlyphAtlas(streetAtlasSize.width, streetAtlasSize.height);
let uploads: AtlasUpload[] = [];

/** A failure for want of a tile: none to make there. */
class NoTile extends Error {}

/**
 * OpenFreeMap's tiles, at the version the overview was baked from. Of a
 * version it no longer keeps, it answers with its latest, so its index,
 * which names the latest, needn't be read first: a round trip less before
 * the first tile. Should it ever refuse one, the index is asked.
 */
let template = "";
let indexRead: Promise<void> | null = null;
/** The latest tiles' address read, once; whether it's another than was used. */
async function newerThan(used: string) {
  indexRead ??= fetchSoon(`${origin}/planet`)
    .then((response) => (response.ok ? (response.json() as Promise<{ tiles: string[] }>) : null))
    .then((index) => {
      if (index) template = index.tiles[0];
    })
    .catch(() => {
      indexRead = null;
    });
  await indexRead;
  return template !== used;
}

const origin = "https://tiles.openfreemap.org";
/** How long an answer is waited for before it's a failure, to be asked for again: a connection gone quiet otherwise held a tile up for good. */
const answerWithin = 12_000;
/** A fetch given up on if nothing answers in time; what's answered may take as long as it takes. */
async function fetchSoon(url: string, signal?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.throwIfAborted();
  signal?.addEventListener("abort", abort, { once: true });
  const late = setTimeout(() => controller.abort(new Error(`${url}: no answer`)), answerWithin);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(late);
  }
}

// Fonts' letters, by font: those the bake has for Norway's names, then any
// other from OpenFreeMap's files, a range of 256 at a time, each read once.
const glyphs = new Map<string, Map<number, Glyph>>();
const lettersOf = (font: string) => {
  let own = glyphs.get(font);
  if (!own) glyphs.set(font, (own = new Map()));
  return own;
};
/** The font a label is written in: our own copies of them (MapLibre's, map-style.ts) carry OpenFreeMap's letters, so they're the same ones. */
const fontOf = (stack: string) => stack.split(",")[0].replace(/^Planfri /, "");
const files = new Map<string, Promise<void>>();
function loadLetters(font: string, url: string, read: () => Promise<ArrayBuffer | null>) {
  let loading = files.get(url);
  if (!loading) {
    loading = read()
      // Once more in a moment: the tile waits for its names.
      .catch(() => new Promise((resolve) => setTimeout(resolve, 1000)).then(read))
      .then((bytes) => {
        // None: not there, asked for no more.
        for (const glyph of bytes ? parseGlyphPbf(bytes) : []) lettersOf(font).set(glyph.id, glyph);
      })
      // A file that won't come leaves its letters out, as MapLibre does,
      // until another tile asks for it.
      .catch(() => void files.delete(url));
    files.set(url, loading);
  }
  return loading;
}
const loadBaked = (font: string) => {
  const url = `${base}${lettersFile(font)}`;
  return loadLetters(font, url, () => fetchBakedTile(url, new AbortController().signal));
};
const loadRange = (font: string, start: number) => {
  const url = `${origin}/fonts/${encodeURIComponent(font)}/${start}-${start + 255}.pbf`;
  return loadLetters(font, url, () =>
    fetchSoon(url).then((response) => {
      if (!response.ok && !isNone(response.status)) throw new Error(`${url}: ${response.status}`);
      return response.ok ? response.arrayBuffer() : null;
    }),
  );
};
/** The letters a name is written in, those of them there are. */
async function loadWritten(font: string, codes: ReadonlySet<number>) {
  await loadBaked(font);
  const own = lettersOf(font);
  const starts = new Set([...codes].filter((code) => !own.has(code)).map((code) => Math.floor(code / 256) * 256));
  await Promise.all([...starts].map((start) => loadRange(font, start)));
}

/** Whether a tile has been asked for: letters wait for one. */
let asked = false;
/** The letters of the fonts the names are written in. */
function loadFirstLetters() {
  for (const layer of layers) if (layer.type === "symbol") void loadBaked(fontOf(fontStackOf(layer, streetMaxZoom, { type: 1, properties: {} })));
}

/** The order labels are placed in, most important first (lower first): each layer from the top of the style down, then by sort key and rank. */
const orderOf = (candidate: Candidate) =>
  (1000 - candidate.layer.index) * 1e7 + (Math.max(-999, Math.min(999, candidate.sortKey)) + 1000) * 1e3 + Math.min(999, candidate.rank);

/** A source tile's bytes, OpenFreeMap's. */
async function sourceTile(z: number, x: number, y: number, signal: AbortSignal): Promise<Uint8Array> {
  const used = template;
  const url = used.replace("{z}", `${z}`).replace("{x}", `${x}`).replace("{y}", `${y}`);
  const response = await fetchSoon(url, signal);
  if (isNone(response.status) && (await newerThan(used))) return sourceTile(z, x, y, signal);
  if (response.status === 204 || isNone(response.status)) throw new NoTile();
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
  const last = z >= streetMaxZoom ? Math.min(deepestStep, Math.max(z + 0.5, ...layers.filter((layer) => layer.type === "symbol").map((layer) => Math.ceil(layer.minzoom * 2) / 2))) : z + 0.5;
  const steps: number[] = [];
  for (let zoom = z; zoom <= last; zoom += 0.5) steps.push(zoom);
  return steps;
}

async function make(z: number, x: number, y: number, signal: AbortSignal): Promise<DecodedTile> {
  if (!asked) {
    asked = true;
    loadFirstLetters();
  }
  const [bytes] = await Promise.all([sourceTile(z, x, y, signal), readStyle()]);
  if (!bytes.length) throw new NoTile();
  signal.throwIfAborted();
  const table = batches!;
  const candidates: Candidate[] = [];
  // The deepest tiles are drawn on past their zoom: their layers that only
  // show deeper still come in them too, as MapLibre draws them.
  const geometry = tileGeometry({ z, x, y }, bytes, layers, table, extent, candidates, 0, z >= streetMaxZoom);
  // The letters the labels are written in, by font, then their shapes. Only
  // those go in the atlas: a font's whole ranges, three fonts over, would
  // fill it with letters no name here has.
  const written = new Map<string, Set<number>>();
  for (const candidate of candidates) {
    candidate.stack = fontOf(candidate.stack);
    let codes = written.get(candidate.stack);
    if (!codes) written.set(candidate.stack, (codes = new Set()));
    for (const char of candidate.text) codes.add(char.codePointAt(0)!);
  }
  await Promise.all([...written].map(([font, codes]) => loadWritten(font, codes)));
  signal.throwIfAborted();
  for (const [font, codes] of written) {
    const own = lettersOf(font);
    uploads.push(...atlas.add(font, [...codes].flatMap((code) => own.get(code) ?? [])).added);
  }
  const shaped = candidates.filter((candidate) => shape(candidate, shapingFont(glyphs.get(candidate.stack), atlas.font(candidate.stack))));
  const steps = stepsOf(z).map((zoom) => ({ zoom, placed: stepLabels(shaped, zoom) }));
  return buildTile(geometry, steps, table, orderOf);
}

/** The tiles being made, by the number each was asked for under, to stop those let go of. */
const making = new Map<number, AbortController>();

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "init") {
    base = message.base;
    styleUrl = `${base}${message.style}`;
    template = `${origin}/planet/${message.version}/{z}/{x}/{y}.pbf`;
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
