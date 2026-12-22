import { promisify } from "node:util";
import { brotliDecompress } from "node:zlib";
import { readStreetTile } from "@/app/lib/server/streets";
import { unpackStreets } from "@/app/lib/street-pack";
import { type StreetContent, streetTileZoom } from "@/app/lib/street-tiles";

/**
 * OpenStreetMap's streets in one zoom-15 tile (`?t=15/x/y`), with the tags
 * their lanes are read from, for Gatebilde and a section read off the map.
 * Within Norway only. Kept a day by browsers and a week by Cloudflare. JSON;
 * with `v=1` packed (lib/street-pack.ts), where the server has it so.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const match = /^(\d+)\/(\d+)\/(\d+)$/.exec(searchParams.get("t") ?? "");
  const [z, x, y] = match ? match.slice(1).map(Number) : [];
  // Norway's tiles at zoom 15, roughly; server/streets.ts goes by its outline.
  const inNorway = x >= 16_600 && x <= 19_600 && y >= 3_100 && y <= 10_100;
  if (z !== streetTileZoom || !inNorway)
    return Response.json({ error: "Ukjent flis" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  // Cloudflare's word for who asks: kept in memory while their tile's read, and nowhere.
  const tile = await readStreetTile(x, y, request.headers.get("cf-connecting-ip") ?? undefined);
  if (!tile)
    // Overpass away, or slow: the page tries again soon.
    return Response.json({ error: "OpenStreetMap svarer ikke akkurat nå." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  const headers = {
    "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
    "Cloudflare-CDN-Cache-Control": "max-age=604800, stale-while-revalidate=604800",
  };
  if (!("packed" in tile)) return Response.json(tile satisfies StreetContent, { headers });
  if (searchParams.get("v") !== "1") return Response.json(unpackStreets(await unzip(tile.packed)), { headers });
  // Sent as it lies in the file.
  const takes = /\bbr\b/.test(request.headers.get("accept-encoding") ?? "");
  return new Response(takes ? tile.packed : new Uint8Array(await unzip(tile.packed)), {
    headers: { ...headers, "Content-Type": "application/octet-stream", Vary: "Accept-Encoding", ...(takes && { "Content-Encoding": "br" }) },
  });
}
const unzip = promisify(brotliDecompress);
