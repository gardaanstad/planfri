/**
 * What the map starts with, asked for before its code is in: its worker,
 * and the tiles of the view it will most likely open on. The page asks as
 * its own data is in and it's about to hydrate (explorer.tsx), which on a
 * phone takes the better part of half a second, the line free meanwhile.
 * Asked for by the map's own code, once that ran, they came one after
 * another, each a round trip: the worker, the manifest it read, the tiles
 * that named, and the map stood empty for a second after the page was up.
 */
import { atlasFile, lettersFile, streetFonts, streetsFile } from "../../lib/baked-files";
import { bakedBase, basemapEnabled } from "../../lib/basemap";
import { norwayBounds } from "../../lib/data";
import { early } from "../../lib/early";
import { parseView, storedMapView } from "../../lib/explore-state";
import { mobileQuery } from "../../lib/media";
import { worldOf } from "../../lib/mercator";
import { glWorkerChosen, maplibreChosen } from "../../lib/renderer-choice";
import { type Camera, keyOf, tilesFor } from "./camera";
import tileWorkerUrl from "./tile-worker.ts?worker&url";
import workerUrl from "./worker.ts?worker&url";

/**
 * The view the map will most likely open on: the address's (`?kart=`), the
 * last one left, or Norway, framed as the map frames it (`norwayView` in
 * map-opening.ts, whose code isn't in yet, with the explorer's insets: on
 * phones the list's sheet covers the lowest 0.58 of the window).
 */
export function likelyCamera(): Camera {
  const width = innerWidth;
  const height = innerHeight;
  const view = parseView(new URLSearchParams(location.search).get("kart")) ?? storedMapView();
  if (view) {
    const [x, y] = worldOf(view.center);
    return { x, y, zoom: view.zoom, width, height };
  }
  const phone = matchMedia(mobileQuery).matches;
  const panel = Math.round(Math.min(Math.max(width * 0.32, 452), 480));
  const [a, b] = norwayBounds.map(worldOf);
  const box = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  const [left, top, right, bottom] = [phone ? 16 : 16 + 8 + panel, 16, 16, 16 + (phone ? Math.round(height * 0.58) : 0)];
  const fits = Math.log2(Math.max(Math.min((width - left - right) / (box[2] - box[0]), (height - top - bottom) / (box[3] - box[1])), 1e-9));
  // On the half steps, as the map rests; within a hundredth of one, it's that one.
  const zoom = Math.max(3, Math.min(19, Math.floor((Math.round(fits / 0.005) * 0.005) / 0.5) * 0.5));
  const scale = 2 ** zoom;
  return {
    x: (box[0] + box[2]) / 2 + (right - left) / 2 / scale,
    y: (box[1] + box[3]) / 2 + (bottom - top) / 2 / scale,
    zoom,
    width,
    height,
  };
}

/** The columns and rows of tiles there are at each zoom, first and last, as the build says of its bake (scripts/bake/build.ts); none in development. */
const baked = JSON.parse(process.env.NEXT_PUBLIC_BAKED_SPANS || "[]") as [x0: number, y0: number, x1: number, y1: number][];

/** Whether a view is past the overview's deepest tiles, where the street map's and, closer yet, the streets are drawn. */
const pastBaked = (camera: Camera) => Math.floor(camera.zoom - 1) >= baked.length;

/**
 * What a view opens with, by address: its baked tiles (tiles.ts's
 * `tilesOf`); past the deepest of those, what makes the street map's too:
 * their worker, the style it reads, and the letters its names are written in.
 */
function openingFiles(camera: Camera) {
  const z = Math.floor(camera.zoom - 1);
  const span = baked[Math.min(baked.length - 1, z)];
  if (!span) return [];
  const [x0, y0, x1, y1] = span;
  const tiles = tilesFor(camera, Math.min(baked.length - 1, z), 32).filter(({ x, y }) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
  return [
    ...tiles.map((tile) => `${bakedBase}tiles/${keyOf(tile)}.pft`),
    ...(!pastBaked(camera) ? [] : [tileWorkerUrl, ...[streetsFile, ...streetFonts.map(lettersFile)].map((file) => `${bakedBase}${file}`)]),
  ];
}

const newWorker = () => new Worker(workerUrl, { type: "module" });
let made: Worker | null = null;
let taken = false;
function makeWorker() {
  if (taken) return;
  try {
    made = newWorker();
    // Its code failing to load: the map asks again, and hears of it.
    made.onerror = () => (made = null);
  } catch {
    // The map finds out for itself.
  }
}

/** The map's worker: the one made ahead, or a new one. */
export function takeWorker() {
  const worker = made ?? newWorker();
  worker.onerror = null;
  made = null;
  taken = true;
  return worker;
}

const read = (file: string) => early(file, { priority: "low" }).then((response) => response.arrayBuffer());

let filesIn: Promise<unknown> | null = null;
/** The overview's manifest and letters, which the worker reads first, asked for if the page's head hasn't; settles once they're in the browser's cache. */
export const askFiles = (base: string) => (filesIn ??= Promise.allSettled(["manifest.json", atlasFile].map((file) => read(`${base}${file}`))));

/**
 * Asks for them all, after what the page itself still waits for. The files
 * the page fetches the worker finds in the browser's cache, or on their way
 * there; but Safari fetches one still on its way a second time, so there
 * the worker is only made, once the manifest and the letters are in.
 */
export function askAhead() {
  if (maplibreChosen() || !basemapEnabled()) return;
  const camera = likelyCamera();
  // Opened close in, the map waits longest for its streets: they're begun on with the worker.
  const streets = () => pastBaked(camera) && void import("../gl-streets").then(({ openStreets }) => openStreets(camera), () => {});
  const apple = navigator.vendor.startsWith("Apple");
  if (!glWorkerChosen() || !("transferControlToOffscreen" in HTMLCanvasElement.prototype)) {
    // Drawn on the page's thread (Firefox): no worker to make, but the same files.
    if (apple) return;
    for (const file of openingFiles(camera)) void read(file).catch(() => {});
    return streets();
  }
  if (apple) {
    void askFiles(bakedBase).then(makeWorker).then(streets);
    return;
  }
  // The worker's code first, by name: a worker's own asking comes after everything else's.
  for (const file of [workerUrl, ...openingFiles(camera)]) void read(file).catch(() => {});
  makeWorker();
  streets();
}
