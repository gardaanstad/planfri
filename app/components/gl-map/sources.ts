/** Where the base map's tiles come from: what the renderer and the workers that read them for it (decode-worker.ts, tile-worker.ts) share. */

/** OpenFreeMap's deepest tiles (MapLibre's zoom), drawn larger beyond. */
export const streetMaxZoom = 14;
/** The street map's letters' atlas: room for the scripts Norwegian places are named in, three fonts over. */
export const streetAtlasSize = { width: 1024, height: 1024 };

/** A refusal that says there's no such file, rather than to ask again later (too slow, too many asked for). */
export const isNone = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 425 && status !== 429;

/** A baked tile's bytes, unzipped; null where there's none. */
export async function fetchBakedTile(url: string, signal?: AbortSignal) {
  const response = await fetch(url, { signal });
  if (isNone(response.status)) return null;
  if (!response.ok || !response.body) throw new Error(`${url}: ${response.status}`);
  const data = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  signal?.throwIfAborted();
  return data;
}
