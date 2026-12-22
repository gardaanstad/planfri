import { readStreetTile } from "@/app/lib/server/streets";
import { streetTileZoom } from "@/app/lib/street-tiles";

/**
 * OpenStreetMap's streets in one zoom-15 tile (`?t=15/x/y`), with the tags
 * their lanes are read from, for Gatebilde and a section read off the map.
 * Within Norway only. Kept a day by browsers and a week by
 * Cloudflare; the server keeps each tile two weeks (server/streets.ts).
 */
export async function GET(request: Request) {
  const match = /^(\d+)\/(\d+)\/(\d+)$/.exec(new URL(request.url).searchParams.get("t") ?? "");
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
  return Response.json(tile, {
    headers: {
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      "Cloudflare-CDN-Cache-Control": "max-age=604800, stale-while-revalidate=604800",
    },
  });
}
