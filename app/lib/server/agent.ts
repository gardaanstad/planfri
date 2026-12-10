import "server-only";
import { and, eq, ne, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { comment } from "../db/schema";
import { siteURL } from "../auth";
import { osloDay } from "../consultations";
import { categoriesWithProjects, placesWithProjects } from "../landing";
import { developersOf } from "../developers";
import { plansOf } from "../plans";
import { llmsText, projectMarkdown } from "../project-markdown";
import { readOpenProjects } from "./open-data";
import { serverNow } from "./clock";
import { projectSnapshot } from "./project-snapshot";
import { readRouteProject } from "./share";

/** What agents read: Markdown as text, fresh for five minutes like the export. */
export function markdownResponse(body: string, type = "text/markdown") {
  return new Response(body, {
    headers: {
      "Content-Type": `${type}; charset=utf-8`,
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=3600",
      // A project's page answers with Markdown or HTML by `Accept`.
      Vary: "Accept",
      "X-Robots-Tag": "noindex",
    },
  });
}

/** How many comments each project's discussion has, deleted ones left out. */
async function commentCounts() {
  const rows = await getDb()
    .select({ projectId: comment.projectId, count: sql<number>`count(*)` })
    .from(comment)
    .where(ne(comment.text, ""))
    .groupBy(comment.projectId);
  return new Map(rows.map((row) => [row.projectId, row.count]));
}

export async function commentCount(projectId: string) {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)` })
    .from(comment)
    .where(and(eq(comment.projectId, projectId), ne(comment.text, "")));
  return row?.count ?? 0;
}

/**
 * A project's page as Markdown, or none when there's no such project.
 * `param` is its slug, now or before a rename; with `id`, first its id.
 */
export async function readProjectMarkdown(param: string, { id = false } = {}) {
  const [snapshot, named] = await Promise.all([
    projectSnapshot(),
    readRouteProject(param),
  ]);
  // As read with all the others: a section with its programme.
  const project = (id && snapshot.openProject(param)) || named;
  if (!project) return null;
  return projectMarkdown(project, {
    site: siteURL(),
    projects: snapshot.open(),
    comments: await commentCount(project.id),
    today: osloDay(serverNow().getTime()),
  });
}

/** Every project's page as Markdown, one after the other. */
export async function readAllMarkdown() {
  const [projects, counts] = await Promise.all([readOpenProjects(), commentCounts()]);
  const context = {
    site: siteURL(),
    projects,
    today: osloDay(serverNow().getTime()),
  };
  return [...projects]
    .sort((a, b) => a.title.localeCompare(b.title, "nb"))
    .map((project) =>
      projectMarkdown(project, { ...context, comments: counts.get(project.id) ?? 0 }),
    );
}

export async function readLlmsText() {
  const projects = await readOpenProjects();
  return llmsText({
    site: siteURL(),
    projects,
    places: placesWithProjects(projects),
    categories: categoriesWithProjects(projects),
    developers: developersOf(projects),
    plans: plansOf(projects),
  });
}
