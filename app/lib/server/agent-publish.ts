import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { suggestion } from "../db/schema";
import { appliedAgentChange, readAgentChange, readAgentProject, splitDrawing } from "../agent-project";
import { drawingProblems, type ExistingProject } from "../agent-drawing";
import { projectSchema } from "../community-rules";
import { isDot, type Project } from "../data";
import { placesNear } from "../places";
import { projectChecks } from "../project-checks";
import { fields } from "../project-draft";
import { agentUserId, type AgentDrawingInfo, type PublishedBase, type SuggestionData, unpublished } from "../suggestions";
import { joinNames } from "../raw-input";
import { siteURL } from "../auth";
import { deleteProject, findProject, saveProject } from "./community";
import { HttpError } from "./http";
import { serverNow } from "./clock";
import { projectSnapshot } from "./project-snapshot";

/**
 * Agents publishing without review. A change to a project on Planfri goes
 * up at once when the site's own checks agree: its fields as the editor
 * would save them, and its drawing too when the research script graded it
 * sure (sent with `publish`) and the project had none. A new project goes
 * up when its drawing is sure. Its suggestion is kept as approved by the
 * agent itself, with what it replaced, and Forslag lists it under
 * "Publisert av agent" until a moderator has looked it over
 * (`confirmPublished`) or taken it back (`unpublish`).
 *
 * A change whose drawing may not go up publishes the rest, and the drawing
 * waits in Forslag as a suggestion of its own, with why. Anything else the
 * checks hold back waits in Forslag whole, with why it wasn't published.
 */

/** The projects as the server holds them, as drawings to compare with. */
function drawn(projects: Project[]): ExistingProject[] {
  return projects
    .filter((project) => !project.programme && project.geometry.length)
    .map(({ id, title, categories, geometry, geometryType }) => ({
      id,
      title,
      categories,
      geometry,
      geometryType,
    }));
}

/** Serious issues Ettersyn would raise at once: a status or dates that don't hold. */
function seriousIssues(project: Project) {
  return projectChecks(project, serverNow().getTime())
    .filter((issue) => issue.severity === "serious")
    .map((issue) => issue.reason);
}

/** Why a drawing may not go up without review; none when it may. */
function drawingHeld(drawing: AgentDrawingInfo | undefined, publish: boolean) {
  if (!drawing) return ["Forslaget har ingen tegning fra research-skriptet"];
  if (drawing.grade !== "sure")
    return [`Tegningen er ikke sikker (${drawing.grade === "likely" ? "sannsynlig" : "skisse"})`];
  if (!publish) return ["Tegningen ble ikke sendt for publisering"];
  return [];
}

/**
 * What a published change replaced of the stored project (`record`), key by
 * key: `null` where it had none. The keys are those the change made differ
 * from the project as it read it (`before`), which alone knows what programme
 * it's a section of: that's stored in the programme's list.
 */
function replaced(record: Project, before: Project, after: Project): PublishedBase {
  const base: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof Project>) {
    if (key === "updated") continue;
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
      base[key] = (key === "partOf" ? before : record)[key] ?? null;
  }
  return base as PublishedBase;
}

export type Publication =
  | {
      published: true;
      projectId: string;
      url: string;
      /** A change's drawing, held back for a moderator: its research alone, and why. */
      waiting?: { raw: string; held: string[] };
    }
  | { published: false; held: string[] };

/**
 * Publishes an agent's suggestion, already stored as pending (`id`), if it
 * may stand without review; else says why not, and it stays pending.
 */
export async function publishAgent(input: {
  id: string;
  raw: string;
  /** The project it changes, by id; none for a new project. */
  projectId?: string;
  drawing?: AgentDrawingInfo;
  /** Asked to publish its drawing, which the agent graded sure and looked at. */
  publish: boolean;
}): Promise<Publication> {
  if (input.projectId) return publishChange({ ...input, projectId: input.projectId });
  const held = drawingHeld(input.drawing, input.publish);
  if (held.length) return { published: false, held };

  const projects = (await projectSnapshot()).open();
  const now = serverNow();
  const read = readAgentProject(input.raw, projects, undefined, now);
  if (!read) return { published: false, held: ["Forslaget har ingen tegning"] };
  if (read.invalid.length)
    held.push(`Må rettes: ${joinNames(read.invalid.map((id) => fields[id].label.toLowerCase()))}`);
  const project = read.project;
  held.push(...drawingProblems(project, drawn(projects), placesNear));
  held.push(...seriousIssues(project));
  const same = projects.find(
    (other) => other.title.trim().toLocaleLowerCase("nb") === project.title.trim().toLocaleLowerCase("nb"),
  );
  if (same) held.push(`Planfri har alt «${same.title}» (${same.id})`);
  const parsed = projectSchema.safeParse(project);
  if (!parsed.success) held.push(`Prosjektet kan ikke lagres som det er: ${parsed.error.issues[0]?.message ?? "ugyldig"}`);
  if (held.length) return { published: false, held };

  const record = getDb()
    .update(suggestion)
    .set({ status: "approved", reviewerId: agentUserId, reviewedAt: now, projectId: project.id })
    .where(eq(suggestion.id, input.id));
  const [saved] = await saveProject(
    parsed.data as Project,
    true,
    { userId: agentUserId, suggestionId: input.id },
    Boolean(project.partOf),
    [record],
  );
  return { published: true, projectId: saved.id, url: `${siteURL()}/prosjekt/${saved.slug ?? saved.id}` };
}

/**
 * An agent's change to a project, published as the editor would save it:
 * its drawing only when it may go up without review, else left to wait.
 */
async function publishChange(input: {
  id: string;
  raw: string;
  projectId: string;
  drawing?: AgentDrawingInfo;
  publish: boolean;
}): Promise<Publication> {
  const projects = (await projectSnapshot()).open();
  const current = await findProject(input.projectId);
  const change = readAgentChange(input.raw, current, projects);
  if ("error" in change) return { published: false, held: [change.error] };
  if (!change.ids.length) return { published: false, held: ["Endringen endrer ingenting"] };

  // The drawing, when it may not go up, waits on its own.
  let ids = change.ids;
  let drawingWaits: string[] = [];
  if (ids.includes("geometry")) {
    drawingWaits = drawingHeld(input.drawing, input.publish);
    if (current.geometry.length > 1 || (current.geometry.length && !isDot(current)))
      drawingWaits.push("Prosjektet er alt tegnet; en ny tegning ser en moderator på");
    if (!drawingWaits.length) {
      const { project } = appliedAgentChange(change, ["geometry"]);
      drawingWaits = drawingProblems(project, drawn(projects), placesNear);
    }
    if (drawingWaits.length) ids = ids.filter((id) => id !== "geometry");
  }
  if (!ids.length) return { published: false, held: drawingWaits };

  const held: string[] = [];
  const invalid = change.invalid.filter((id) => ids.includes(id));
  if (invalid.length)
    held.push(`Må rettes: ${joinNames(invalid.map((id) => fields[id].label.toLowerCase()))}`);
  const { project, membership } = appliedAgentChange(change, ids);
  // Only what the change brings: a project already off isn't the agent's to answer for.
  const already = new Set(seriousIssues(change.before));
  held.push(...seriousIssues(project).filter((reason) => !already.has(reason)));
  const parsed = projectSchema.safeParse(project);
  if (!parsed.success) held.push(`Prosjektet kan ikke lagres som det er: ${parsed.error.issues[0]?.message ?? "ugyldig"}`);
  if (held.length) return { published: false, held: [...held, ...drawingWaits] };

  const split = drawingWaits.length ? splitDrawing(input.raw) : undefined;
  const record = getDb()
    .update(suggestion)
    .set({
      status: "approved",
      reviewerId: agentUserId,
      reviewedAt: serverNow(),
      data: {
        raw: split?.rest ?? input.raw,
        ...(!split && input.drawing && { drawing: input.drawing }),
        published: { base: replaced(current, change.before, parsed.data as Project), fields: ids },
      } satisfies SuggestionData,
    })
    .where(eq(suggestion.id, input.id));
  const [saved] = await saveProject(
    parsed.data as Project,
    false,
    { userId: agentUserId, suggestionId: input.id },
    membership,
    [record],
    current.updated,
  );
  return {
    published: true,
    projectId: saved.id,
    url: `${siteURL()}/prosjekt/${saved.slug ?? saved.id}`,
    ...(split && { waiting: { raw: split.drawing, held: drawingWaits } }),
  };
}

/** Claims a published suggestion not yet looked over, for one moderator. */
async function claimPublished(id: string, moderatorId: string, status: "approved" | "rejected", reason = "") {
  const [row] = await getDb()
    .update(suggestion)
    .set({ status, reason, reviewerId: moderatorId, reviewedAt: serverNow() })
    .where(
      and(
        eq(suggestion.id, id),
        eq(suggestion.kind, "agent"),
        eq(suggestion.status, "approved"),
        eq(suggestion.reviewerId, agentUserId),
      ),
    )
    .returning();
  if (!row) throw new HttpError(409, "Forslaget er allerede sett over.");
  return row;
}

/** A moderator has looked over what the agent published, and it stands. */
export async function confirmPublished(moderatorId: string, id: string) {
  await claimPublished(id, moderatorId, "approved");
}

/**
 * A moderator takes back what the agent published: a new project is
 * deleted, a drawing put back as it was. The suggestion stays, rejected.
 */
export async function unpublish(moderatorId: string, id: string, reason: string) {
  const row = await claimPublished(id, moderatorId, "rejected", reason);
  const data = row.data as Extract<SuggestionData, { raw: string }>;
  try {
    if (!row.projectId) return;
    const current = await findProject(row.projectId);
    const by = { userId: moderatorId };
    if (data.published?.base) {
      const { base } = data.published;
      await saveProject(unpublished(current, base), false, by, "partOf" in base || "sections" in base, [], current.updated);
      return;
    }
    // Kept, rejected, without the project it made; deleting the project
    // deletes the suggestions about it.
    await getDb().update(suggestion).set({ projectId: null }).where(eq(suggestion.id, row.id));
    await deleteProject(current.id, by);
  } catch (error) {
    // As it was, published and not looked over.
    await getDb()
      .update(suggestion)
      .set({ status: "approved", reason: "", reviewerId: agentUserId, reviewedAt: row.reviewedAt, projectId: row.projectId })
      .where(eq(suggestion.id, row.id));
    throw error;
  }
}
