/**
 * OpenFreeMap's vector tiles as the workers read them: the street map's tile
 * worker (tile-worker.ts), and the streets' (street-worker.ts), which finds
 * in the browser's cache what a map has fetched already, from the same
 * address.
 */
import { isNone } from "./sources";

export const openFreeMap = "https://tiles.openfreemap.org";

/** A failure for want of a tile: none to make there. */
export class NoTile extends Error {}

/**
 * The tiles' address, at the version the overview was baked from (`readAt`).
 * Of a version it no longer keeps, OpenFreeMap answers with its latest, so
 * its index, which names the latest, needn't be read first: a round trip
 * less before the first tile. Should it ever refuse one, the index is asked.
 */
let template = "";
let indexRead: Promise<void> | null = null;
export const readAt = (version: string) => {
  template = `${openFreeMap}/planet/${version}/{z}/{x}/{y}.pbf`;
};
/** The latest tiles' address read, once; whether it's another than was used. */
async function newerThan(used: string) {
  indexRead ??= fetchSoon(`${openFreeMap}/planet`)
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

/** How long an answer is waited for before it's a failure, to be asked for again: a connection gone quiet otherwise held a tile up for good. */
const answerWithin = 12_000;
/** A fetch given up on if nothing answers in time; what's answered may take as long as it takes. */
export async function fetchSoon(url: string, signal?: AbortSignal) {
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

/** A source tile's bytes. */
export async function sourceTile(z: number, x: number, y: number, signal: AbortSignal): Promise<Uint8Array> {
  const used = template;
  // No version told: the index's.
  if (!used) {
    if (await newerThan(used)) return sourceTile(z, x, y, signal);
    throw new Error("OpenFreeMap's index didn't come");
  }
  const url = used.replace("{z}", `${z}`).replace("{x}", `${x}`).replace("{y}", `${y}`);
  const response = await fetchSoon(url, signal);
  if (isNone(response.status) && (await newerThan(used))) return sourceTile(z, x, y, signal);
  if (response.status === 204 || isNone(response.status)) throw new NoTile();
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}
