import { z } from "zod";
import { sourceUrl } from "@/app/lib/community-rules";
import { requireAgent } from "@/app/lib/server/agent-auth";
import { logoDevelopers, setDeveloperLogos } from "@/app/lib/server/developer-logos";
import { api, HttpError, json } from "@/app/lib/server/http";

/**
 * Developers' logos, which agents add with `AGENT_TOKEN`
 * (`bun scripts/research.ts logos` and `logo`). GET lists the developers
 * Planfri's projects name, each with its site and the logo it has; POST
 * sets logos, each a square tile uploaded first to `/api/agent/uploads`
 * and named with the page it's from, or takes one away (`logo: null`).
 * They show at once, on every page that marks the developer.
 */
const bodySchema = z.object({
  logos: z
    .array(
      z.union([
        z.object({
          developer: z.string().trim().min(1).max(200),
          logo: z.string().regex(/^\/api\/uploads\/[a-f0-9]{32}$/),
          source: sourceUrl,
        }),
        z.object({ developer: z.string().trim().min(1).max(200), logo: z.null() }),
      ]),
    )
    .min(1)
    .max(300),
});

export function GET(request: Request) {
  return api(async () => {
    requireAgent(request);
    return json({ developers: await logoDevelopers() });
  });
}

export function POST(request: Request) {
  return api(async () => {
    requireAgent(request);
    const text = await request.text();
    if (text.length > 200_000) throw new HttpError(413, "Innholdet er for stort.");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new HttpError(400, "Ugyldig JSON.");
    }
    return json({ developers: await setDeveloperLogos(bodySchema.parse(body).logos) });
  });
}
