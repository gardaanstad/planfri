import { z } from "zod";
import { api, heldJson, json, readBody, requireModerator } from "@/app/lib/server/http";
import {
  dismissOsm,
  readOsmFeed,
  refreshOsmFeed,
} from "@/app/lib/server/osm-candidates";

export function GET(request: Request) {
  return api(async () => {
    await requireModerator(request);
    return json(await readOsmFeed());
  });
}

const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("refresh") }),
  z.object({
    action: z.literal("dismiss"),
    ids: z
      .array(z.string().regex(/^[cp]\d{1,15}$/))
      .min(1)
      .max(5000),
    dismissed: z.boolean(),
  }),
]);

export async function POST(request: Request) {
  let refresh = false;
  const answer = api(async () => {
    const body = mutation.parse(await readBody(request));
    const member = await requireModerator(request);
    if (body.action === "dismiss") {
      await dismissOsm(member.id, body.ids, body.dismissed);
      return json({ ok: true });
    }
    refresh = true;
    return json(await refreshOsmFeed());
  });
  // A refresh reads Overpass for minutes at most: answered as it goes.
  const first = await Promise.race([answer, new Promise<undefined>((done) => setTimeout(done, 1000))]);
  return first ?? (refresh ? heldJson(answer) : answer);
}
