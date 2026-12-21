/**
 * The baked overview's tiles fetched, unzipped and decoded off the thread
 * that draws: decoding one (its lines extruded) takes some 10–20 ms on a
 * desktop and several times that on a phone, a frame or more dropped for
 * each tile coming in as the map moves. The renderer decodes the tiles it
 * asks for before this has started itself, those of the first view
 * (renderer.ts).
 */
import { type BatchDef, decodeTile, type DecodedTile, tileBuffers } from "../../lib/baked-tiles";

/** The manifest's batches first, then tiles asked for under a number, or let go of. */
export type ToDecoder = { type: "init"; batches: BatchDef[] } | { type: "tile"; id: number; url: string } | { type: "cancel"; id: number };

/** Ready; or a tile decoded, none there (a 4xx), or failed for now. */
export type FromDecoder = { type: "ready" } | { type: "tile"; id: number; tile: DecodedTile | null; none?: boolean };

type WorkerScope = {
  postMessage: (message: FromDecoder, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<ToDecoder>) => void) | null;
};
const scope = self as unknown as WorkerScope;

let batches: BatchDef[] = [];
const fetching = new Map<number, AbortController>();

async function decode(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (response.status >= 400 && response.status < 500) return "none" as const;
  if (!response.ok || !response.body) throw new Error(`${url}: ${response.status}`);
  const data = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  signal.throwIfAborted();
  return decodeTile(data, batches);
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "init") {
    batches = message.batches;
    scope.postMessage({ type: "ready" });
    return;
  }
  if (message.type === "cancel") {
    fetching.get(message.id)?.abort();
    return;
  }
  const { id, url } = message;
  const controller = new AbortController();
  fetching.set(id, controller);
  void decode(url, controller.signal).then(
    (tile) => {
      fetching.delete(id);
      if (tile === "none") scope.postMessage({ type: "tile", id, tile: null, none: true });
      else scope.postMessage({ type: "tile", id, tile }, tileBuffers(tile));
    },
    () => {
      fetching.delete(id);
      scope.postMessage({ type: "tile", id, tile: null });
    },
  );
};
