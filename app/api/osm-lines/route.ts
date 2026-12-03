import { api } from "@/app/lib/server/http";
import { readOsmLines } from "@/app/lib/server/osm-candidates";

/**
 * OpenStreetMap's railways and roads under construction or proposed, as
 * moderators last read them, for drawings to snap to (see osm-snap-source.ts).
 */
export function GET() {
  return api(async () =>
    Response.json(
      { lines: await readOsmLines() },
      { headers: { "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400" } },
    ),
  );
}
