import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { readRawInput } from "@/app/lib/raw-input";
import { blankProject } from "@/app/lib/data";
import { devLoginEnabled } from "@/app/lib/server/dev-login";
import { api, HttpError, json } from "@/app/lib/server/http";
import { submitAgentSuggestion } from "@/app/lib/server/suggestions";

/**
 * Agents suggest projects and changes here with the research skill's JSON
 * (`bun scripts/research.ts suggest`), as "Agent", with `AGENT_TOKEN` as a
 * bearer token. A new project needs no drawing: the moderator draws it. One
 * whose title a project on Planfri already has changes that project.
 *
 * With `publish`, a new project whose drawing the script graded sure (or a
 * drawing for a project without one) goes on the map at once, if the
 * site's own checks agree (see `server/agent-publish.ts`); moderators look
 * it over afterwards. Else it waits in Forslag, and `held` says why.
 */
const bodySchema = z.object({
  /** The research, as the skill writes it; an object or its text. */
  raw: z.union([z.string().max(100_000), z.record(z.string(), z.unknown())]),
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
  /** Publish at once, without review, if it may stand. */
  publish: z.boolean().default(false),
});

function authorized(request: Request) {
  // A local dev server takes "dev" until a token is set; nothing else does.
  const expected =
    process.env.AGENT_TOKEN || (devLoginEnabled() ? "dev" : "");
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!expected || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export function POST(request: Request) {
  return api(async () => {
    if (!authorized(request)) throw new HttpError(401, "Ugyldig agentnøkkel.");
    const text = await request.text();
    if (text.length > 200_000) throw new HttpError(413, "Innholdet er for stort.");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new HttpError(400, "Ugyldig JSON.");
    }
    const input = bodySchema.parse(body);
    const raw =
      typeof input.raw === "string" ? input.raw : JSON.stringify(input.raw, null, 2);
    const read = readRawInput(raw, blankProject);
    if ("error" in read) throw new HttpError(400, read.error);
    if (!input.project && !read.patch.title)
      throw new HttpError(400, "Et nytt prosjekt trenger en tittel.");
    const result = await submitAgentSuggestion({
      raw,
      project: input.project,
      title: read.patch.title,
      note: input.note,
      drawing: input.drawing,
      publish: input.publish,
    });
    return json({ ...result, fills: read.filled, warnings: read.warnings }, 201);
  });
}
