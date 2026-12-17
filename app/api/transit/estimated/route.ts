import { after } from "next/server";
import { api } from "@/app/lib/server/http";
import { estimatedVehicles } from "@/app/lib/server/estimated-vehicles";

/**
 * The vehicles of the whole region that send no positions of their own,
 * placed by their trips' live timetables; the client keeps those in its
 * view. One address for every map, which the CDN keeps for a few seconds,
 * so the servers read Entur's timetables as seldom as they can (see
 * estimated-vehicles.ts). A server that hasn't read them answers 503, which
 * isn't kept, rather than no vehicles.
 */
export function GET() {
  return api(async () => {
    const { vehicles, pending, read } = await estimatedVehicles();
    // A read of the timetables still going finishes after the answer.
    if (pending) after(() => pending);
    if (!read)
      return Response.json(
        { vehicles: [] },
        { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "5" } },
      );
    return Response.json(
      { vehicles },
      {
        headers: {
          // Browsers ask each time; Cloudflare keeps it 5 s, and 5 more while it asks
          // again (it serves stale copies only beside `max-age`, not `s-maxage`).
          "Cache-Control": "public, max-age=0",
          "Cloudflare-CDN-Cache-Control": "max-age=5, stale-while-revalidate=5",
        },
      },
    );
  });
}
