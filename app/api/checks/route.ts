import { z } from "zod";
import { checkIds } from "@/app/lib/project-checks";
import {
  api,
  HttpError,
  json,
  moderates,
  readBody,
  requireUser,
} from "@/app/lib/server/http";
import {
  readCheckQueue,
  silenceCheck,
  unsilenceCheck,
} from "@/app/lib/server/project-checks";

/** Ettersyn is for moderators only. */
async function requireModerator(request: Request) {
  const member = await requireUser(request);
  if (!moderates(member, request.headers))
    throw new HttpError(403, "Bare moderatorer har tilgang.");
  return member;
}

export function GET(request: Request) {
  return api(async () => {
    await requireModerator(request);
    return json(await readCheckQueue());
  });
}

const mutation = z.object({
  action: z.enum(["silence", "unsilence"]),
  projectId: z.string().min(1).max(200),
  check: z.enum(checkIds),
});

export function POST(request: Request) {
  return api(async () => {
    const body = mutation.parse(await readBody(request));
    const member = await requireModerator(request);
    if (body.action === "silence")
      await silenceCheck(member.id, body.projectId, body.check);
    else await unsilenceCheck(body.projectId, body.check);
    return json(await readCheckQueue());
  });
}
