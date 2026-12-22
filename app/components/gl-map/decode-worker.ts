/**
 * The baked overview's tiles fetched, unzipped and decoded off the thread
 * that draws: decoding one (its lines extruded) takes some 5–10 ms on a
 * desktop and several times that on a phone, a frame or more dropped for
 * each tile coming in as the map moves. The tiles asked for before this has
 * started, those of the first view, are decoded where they're drawn
 * (tiles.ts).
 */
import { decodeTile, type DecodedTile, type Manifest, tileBuffers } from "../../lib/baked-tiles";
import { fetchBakedTile } from "./sources";

/** What of the manifest says how tiles are read, first; then tiles asked for under a number, or let go of. */
export type ToDecoder = ({ type: "init" } & Pick<Manifest, "batches" | "letters">) | { type: "tile"; id: number; url: string } | { type: "cancel"; id: number };

/** Ready; or a tile decoded, none there (a 4xx), or failed for now. */
export type FromDecoder = { type: "ready" } | { type: "tile"; id: number; tile: DecodedTile | null; none?: boolean };

type WorkerScope = {
  postMessage: (message: FromDecoder, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<ToDecoder>) => void) | null;
};
const scope = self as unknown as WorkerScope;

let manifest: Pick<Manifest, "batches" | "letters"> = { batches: [], letters: [] };
const fetching = new Map<number, AbortController>();

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "init") {
    manifest = message;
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
  void fetchBakedTile(url, controller.signal)
    .then((data) => data && decodeTile(data, manifest))
    .then(
      (tile) => scope.postMessage({ type: "tile", id, tile, ...(!tile && { none: true }) }, tile ? tileBuffers(tile) : []),
      () => scope.postMessage({ type: "tile", id, tile: null }),
    )
    .finally(() => fetching.delete(id));
};
