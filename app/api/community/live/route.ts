import { liveStream, liveUpdates } from "@/app/lib/server/live";

/**
 * The community's changes as they happen, as server-sent events
 * (lib/server/live.ts); none with `LIVE_UPDATES=0`, and pages poll.
 */
export function GET(request: Request) {
  if (!liveUpdates) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return liveStream(request.signal);
}
