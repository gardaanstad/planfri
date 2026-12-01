import "server-only";
import { cache } from "react";
import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { comment, project, projectSlug, user } from "../db/schema";
import { withSlug } from "../db/slugs";
import type { Project } from "../data";
import { getSeedProfile } from "../profiles";
import { findProfile } from "./accounts";
import { readOpenProjects } from "./open-data";

/**
 * A project for its page's preview tags and image, with its slug; none if
 * it's not there. A programme reads as the explorer reads it: where it
 * stands, its years and dates, taken from its sections.
 */
export const readSharedProject = cache(async (id: string) => {
  if (!id) return undefined;
  const [row] = await getDb()
    .select({ data: project.data, slug: project.slug })
    .from(project)
    .where(eq(project.id, id));
  if (!row?.data.programme) return row && withSlug(row.data, row.slug);
  return (await readOpenProjects()).find((item) => item.id === id);
});

/**
 * The project a page's address names by its slug, now or before a rename;
 * see `lib/db/slugs.ts`.
 */
export const readRouteProject = cache(async (slug: string) => {
  if (!slug) return undefined;
  const [named] = await getDb()
    .select({ id: projectSlug.projectId })
    .from(projectSlug)
    .where(eq(projectSlug.slug, slug));
  return named ? readSharedProject(named.id) : undefined;
});

/** A programme's sections, in its order, for its preview image. */
export async function readSharedSections(programme: Project) {
  const ids = programme.programme ? (programme.sections ?? []) : [];
  if (!ids.length) return [];
  const rows = await getDb()
    .select({ data: project.data })
    .from(project)
    .where(inArray(project.id, ids));
  const byId = new Map(rows.map((row) => [row.data.id, row.data]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** A member's public profile, or an illustrative one's. */
export const readSharedProfile = cache(async (username: string) =>
  username ? getSeedProfile(username) || (await findProfile(username)) : null,
);

/** Members with a comment to show on their profile, and their latest's date. */
export async function readProfileDates() {
  const author = sql<string>`coalesce(${user.username}, ${comment.seedAuthor})`;
  return getDb()
    .select({ username: author, updated: sql<string>`max(${comment.date})` })
    .from(comment)
    .leftJoin(user, eq(comment.userId, user.id))
    .where(and(ne(comment.text, ""), isNotNull(author)))
    .groupBy(author);
}

/** Every project's shape and status, for the site's preview image. */
export async function readProjectShapes() {
  const rows = await getDb().select({ data: project.data }).from(project);
  return rows.map(({ data: { status, geometry, geometryType, center } }) => ({
    status,
    geometry,
    geometryType,
    center,
  }));
}
