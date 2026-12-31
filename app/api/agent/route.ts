import { z } from "zod";
import { readRawInput } from "@/app/lib/raw-input";
import { blankProject } from "@/app/lib/data";
import { requireAgent } from "@/app/lib/server/agent-auth";
import { projectSnapshot } from "@/app/lib/server/project-snapshot";
import { api, HttpError, json } from "@/app/lib/server/http";
import { agentFeedback, submitAgentSuggestion } from "@/app/lib/server/suggestions";
import { requireOwnImages } from "@/app/lib/server/uploads";
import { agentUserId } from "@/app/lib/suggestions";

/**
 * Agents suggest projects and changes here with the research skill's JSON
 * (`bun scripts/research.ts suggest`), as "Agent", with `AGENT_TOKEN` as a
 * bearer token. A new one by the title of a project on Planfri is refused:
 * it's changes to that one, or needs a name that tells them apart.
 *
 * Both go up at once, moderators looking them over afterwards, or are
 * refused with what to put right (see `server/agent-publish.ts`): nothing
 * waits in Forslag. A change whose drawing alone is kept back goes up
 * without it, and `held` says why. A change that changes nothing is
 * refused, and so is one about a project that an older suggestion of the
 * agent's still waits for, unless it's to `replace` it.
 *
 * Photos it names (`photos`) are uploaded first, to `/api/agent/uploads`.
 *
 * GET says how moderators took what agents sent lately (`?days=`, 30 by
 * default): what they turned down and why, for the next research to learn
 * from (`research.ts feedback`).
 */
const bodySchema = z.object({
  /** The research, as the skill writes it; an object or its text. A whole interchange drawn is some hundred kilobytes. */
  raw: z.union([z.string().max(500_000), z.record(z.string(), z.unknown())]),
  /**
   * The project it changes, by its id, its address on Planfri or the slug
   * in it; without it, a new project.
   */
  project: z.string().trim().min(1).max(500).optional(),
  note: z.string().trim().max(500).default(""),
  /** How its drawing was made and graded, by the research script. */
  drawing: z
    .object({
      grade: z.enum(["sure", "likely", "rough"]),
      how: z.string().trim().max(500),
      issues: z.array(z.string().trim().max(300)).max(20).default([]),
      osm: z.array(z.string().regex(/^[nwr]\d{1,12}$/)).max(60).optional(),
    })
    .optional(),
  /** Take the place of the agent's suggestion about the same project still waiting. */
  replace: z.boolean().default(false),
});

export function POST(request: Request) {
  return api(async () => {
    requireAgent(request);
    const text = await request.text();
    if (text.length > 1_000_000) throw new HttpError(413, "Innholdet er for stort.");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new HttpError(400, "Ugyldig JSON.");
    }
    const input = bodySchema.parse(body);
    const raw =
      typeof input.raw === "string" ? input.raw : JSON.stringify(input.raw, null, 2);
    // Read with the projects it may name (`partOf`, `related`, `sections`).
    const read = readRawInput(raw, blankProject, (await projectSnapshot()).open());
    if ("error" in read) throw new HttpError(400, read.error);
    if (!input.project && !read.patch.title)
      throw new HttpError(400, "Et nytt prosjekt trenger en tittel.");
    // Photos it names are on Planfri already (uploaded by `suggest`).
    await requireOwnImages(
      [read.patch.image, ...(read.patch.images ?? []).map((photo) => photo.src)].filter(
        (src): src is string => !!src,
      ),
      agentUserId,
    );
    const result = await submitAgentSuggestion({
      raw,
      project: input.project,
      title: read.patch.title,
      note: input.note,
      drawing: input.drawing,
      replace: input.replace,
    });
    return json({ fills: read.filled, warnings: read.warnings, ...result }, 201);
  });
}

export function GET(request: Request) {
  return api(async () => {
    requireAgent(request);
    const days = Number(new URL(request.url).searchParams.get("days")) || 30;
    return json(await agentFeedback(Math.min(Math.max(days, 1), 365)));
  });
}
