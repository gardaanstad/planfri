import { z } from "zod";
import { api, readBody } from "@/app/lib/server/http";

/** What a page tells of an error it met (app/lib/page-errors.ts). */
const reportSchema = z.object({
  kind: z.enum(["caught", "uncaught", "recoverable", "map"]),
  message: z.string().max(4000),
  stack: z.string().max(4000).optional(),
  componentStack: z.string().max(4000).optional(),
  path: z.string().max(500),
  code: z.boolean().optional(),
  online: z.boolean().optional(),
  visible: z.string().max(20).optional(),
  build: z.string().max(200).optional(),
});

// A page reports a few errors at most; a flood (a script, a loop
// somewhere) is cut off at this many a minute per instance.
const perMinute = 60;
let windowStart = 0;
let inWindow = 0;

/**
 * Writes an error a page met to the log, where nothing else would show it:
 * a phone's page that went blank, or code that failed to load. Nothing is
 * kept.
 */
export function POST(request: Request) {
  return api(async () => {
    const report = reportSchema.parse(await readBody(request));
    const now = Date.now();
    if (now - windowStart > 60_000) {
      windowStart = now;
      inWindow = 0;
    }
    if (++inWindow <= perMinute)
      console.error(
        "Client error",
        JSON.stringify({ ...report, userAgent: request.headers.get("user-agent")?.slice(0, 300) }),
      );
    return new Response(null, { status: 204 });
  });
}
