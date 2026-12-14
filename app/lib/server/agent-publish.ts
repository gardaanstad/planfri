import "server-only";
import { and, eq, gt, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { projectRevision, suggestion } from "../db/schema";
import { readAgentChange, readAgentProject, splitDrawing } from "../agent-project";
import { drawingProblems, type ExistingProject } from "../agent-drawing";
import { projectSchema } from "../community-rules";
import { isDot, type Project } from "../data";
import { placesAt } from "../places";
import { projectChecks } from "../project-checks";
import { fields } from "../project-draft";
import { agentUserId, type AgentDrawingInfo, type SuggestionData } from "../suggestions";
import { joinNames } from "../raw-input";
import { siteURL } from "../auth";
import { deleteProject, findProject, saveProject } from "./community";
import { HttpError } from "./http";
import { serverNow } from "./clock";
import { projectSnapshot } from "./project-snapshot";

/**
 * Agents publishing without review: a new project whose drawing the
 * research script graded sure (see app/lib/agent-drawing.ts), or a drawing
 * for a project that has none, goes on the map at once when the site's own
 * checks agree. Its suggestion is kept as approved by the agent itself, and
 * Forslag lists it under "Publisert av agent" until a moderator has looked
 * it over (`confirmPublished`) or taken it back (`unpublish`).
 *
 * A drawing sent with other changes to a project goes up on its own; the
 * rest waits in Forslag as a suggestion of its own. Anything else the
 * agent sends, or what these checks hold back, waits in Forslag, with why
 * it wasn't published.
 */

/** At most this many published in an hour; the rest wait for a moderator. */
const hourlyLimit = Number(process.env.AGENT_PUBLISH_LIMIT) || 30;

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

/** How many the agent published in the last hour, looked over since or not. */
async function publishedLastHour() {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)` })
    .from(projectRevision)
    .where(
      and(
        eq(projectRevision.userId, agentUserId),
        gt(projectRevision.createdAt, new Date(serverNow().getTime() - 3_600_000)),
      ),
    );
  return row?.count ?? 0;
}

export type Publication =
  | {
      published: true;
      projectId: string;
      url: string;
      /** A change's other fields, left for a moderator: the research without its drawing. */
      rest?: string;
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
}): Promise<Publication> {
  const held: string[] = [];
  if (!input.drawing) held.push("Forslaget har ingen tegning fra research-skriptet");
  else if (input.drawing.grade !== "sure")
    held.push(`Tegningen er ikke sikker (${input.drawing.grade === "likely" ? "sannsynlig" : "skisse"})`);
  if ((await publishedLastHour()) >= hourlyLimit)
    held.push(`Agenten har publisert ${hourlyLimit} prosjekter den siste timen`);
  if (held.length) return { published: false, held };

  const snapshot = await projectSnapshot();
  const projects = snapshot.open();
  const now = serverNow();
  let project: Project;
  let base: Pick<Project, "geometry" | "geometryType" | "center"> | undefined;
  let split: ReturnType<typeof splitDrawing> | undefined;
  if (!input.projectId) {
    const read = readAgentProject(input.raw, projects, undefined, now);
    if (!read) return { published: false, held: ["Forslaget har ingen tegning"] };
    if (read.invalid.length)
      held.push(
        `Må rettes: ${joinNames(read.invalid.map((id) => fields[id].label.toLowerCase()))}`,
      );
    project = read.project;
  } else {
    const current = await findProject(input.projectId);
    if (current.geometry.length > 1 || (current.geometry.length && !isDot(current)))
      held.push("Prosjektet er alt tegnet; en ny tegning ser en moderator på");
    const change = readAgentChange(input.raw, current, projects);
    if ("error" in change) return { published: false, held: [change.error] };
    if (!change.ids.includes("geometry")) held.push("Endringen har ingen ny tegning");
    if (held.length) return { published: false, held };
    // The drawing goes on the map; anything else it changes waits for a
    // moderator, as a suggestion of its own.
    if (change.ids.some((id) => id !== "geometry")) split = splitDrawing(input.raw);
    const geometry = change.draft.geometry;
    project = {
      ...current,
      geometry,
      geometryType: change.draft.geometryType,
      center: change.draft.center,
    };
    base = { geometry: current.geometry, geometryType: current.geometryType, center: current.center };
  }
  held.push(...drawingProblems(project, drawn(projects), placesAt));
  held.push(...seriousIssues(project));
  if (!input.projectId) {
    const same = projects.find(
      (other) => other.title.trim().toLocaleLowerCase("nb") === project.title.trim().toLocaleLowerCase("nb"),
    );
    if (same) held.push(`Planfri har alt «${same.title}» (${same.id})`);
  }
  const parsed = projectSchema.safeParse(project);
  if (!parsed.success) held.push(`Prosjektet kan ikke lagres som det er: ${parsed.error.issues[0]?.message ?? "ugyldig"}`);
  if (held.length) return { published: false, held };

  const db = getDb();
  const record = db
    .update(suggestion)
    .set({
      status: "approved",
      reviewerId: agentUserId,
      reviewedAt: now,
      projectId: project.id,
      ...(base && {
        data: {
          raw: split?.drawing ?? input.raw,
          drawing: input.drawing,
          published: { base },
        } satisfies SuggestionData,
      }),
    })
    .where(eq(suggestion.id, input.id));
  const [saved] = await saveProject(
    parsed.data as Project,
    !input.projectId,
    { userId: agentUserId, suggestionId: input.id },
    !input.projectId && Boolean(project.partOf),
    [record],
  );
  return {
    published: true,
    projectId: saved.id,
    url: `${siteURL()}/prosjekt/${saved.slug ?? saved.id}`,
    ...(split?.rest && { rest: split.rest }),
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
      await saveProject({ ...current, ...data.published.base }, false, by);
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
