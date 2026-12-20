import { agentUserId } from "@/app/lib/suggestions";
import { requireAgent } from "@/app/lib/server/agent-auth";
import { api, HttpError, json } from "@/app/lib/server/http";
import { ensureAgentUser } from "@/app/lib/server/suggestions";
import { maxUploadBytes, saveUpload } from "@/app/lib/server/uploads";

/**
 * Agents copy a project's photos to Planfri here before sending research
 * that names them (`bun scripts/research.ts suggest` does it), as "Agent"
 * with `AGENT_TOKEN`: a JPEG, PNG or WebP as the form's `file`, already
 * shrunk by the script. It answers with the photo's address on Planfri,
 * read off its bytes, so a photo sent again is the one already there.
 * Public at once: the address is unguessable until research names it, and
 * the agent's research is published without a moderator anyway.
 */
export function POST(request: Request) {
  return api(async () => {
    requireAgent(request);
    if (Number(request.headers.get("content-length")) > maxUploadBytes + 10_000)
      throw new HttpError(413, "Bildet er for stort.");
    const file = (await request.formData().catch(() => null))?.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Send bildet som «file».");
    await ensureAgentUser();
    return json({ src: await saveUpload(file, agentUserId, true, { byContent: true }) }, 201);
  });
}
