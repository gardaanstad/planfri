import { z } from "zod";
import { requireAgent } from "@/app/lib/server/agent-auth";
import {
  agentQueueItem,
  rejectQueued,
  reviewQueued,
  updateQueued,
} from "@/app/lib/server/agent-queue";
import { api, HttpError, json } from "@/app/lib/server/http";

/**
 * One suggestion waiting in Forslag, for agents with `AGENT_TOKEN`: GET
 * reads it (as research JSON when it's a new project or an agent's), POST
 * works on it as a moderator would but for approving (see
 * `server/agent-queue.ts`): `update` with research, `review` with an
 * assessment, `reject` with why.
 */
const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    raw: z.string().max(100_000),
    note: z.string().trim().max(500).optional(),
    drawing: z
      .object({
        grade: z.enum(["sure", "likely", "rough"]),
        how: z.string().trim().max(500),
        issues: z.array(z.string().trim().max(300)).max(20).default([]),
        osm: z.array(z.string().regex(/^[nwr]\d{1,12}$/)).max(60).optional(),
      })
      .optional(),
    publish: z.boolean().default(false),
  }),
  z.object({ action: z.literal("review"), text: z.string().trim().min(1).max(1000) }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(1).max(500) }),
]);

type Params = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Params) {
  return api(async () => {
    requireAgent(request);
    return json(await agentQueueItem((await params).id));
  });
}

export function POST(request: Request, { params }: Params) {
  return api(async () => {
    requireAgent(request);
    const { id } = await params;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new HttpError(400, "Ugyldig JSON.");
    }
    const input = bodySchema.parse(body);
    if (input.action === "update") return json(await updateQueued(id, input));
    if (input.action === "review") await reviewQueued(id, input.text);
    else await rejectQueued(id, input.reason);
    return json({ ok: true });
  });
}
