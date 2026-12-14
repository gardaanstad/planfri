import "server-only";
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { comment, projectSlug, user } from "../db/schema";
import type { Project } from "../data";
import { getSeedProfile } from "../profiles";
import { heldSnapshot, projectSnapshot, type ProjectSnapshot } from "./project-snapshot";

/**
 * A project for its page's preview tags and image, with its slug; none if
 * it's not there. A programme reads as the explorer reads it: where it
 * stands, its years and dates, taken from its sections.
 */
export async function readSharedProject(id: string) {
  return id ? (await projectSnapshot()).openProject(id) : undefined;
}

/**
 * The project a page's address names by its slug, now or before a rename;
 * see `lib/db/slugs.ts`. A project's slug now is in the projects
 * themselves: if the snapshot held has it, the projects alone are asked
 * for, and only a slug they don't have as anyone's now is looked up as an
 * old one. Otherwise the slug's owner and the projects are asked for
 * together.
 */
export async function readRouteProject(slug: string) {
  if (!slug) return undefined;
  const current = (snapshot: ProjectSnapshot) => snapshot.rows.find((row) => row.slug === slug)?.data.id;
  const held = heldSnapshot();
  if (held && current(held)) {
    const snapshot = await projectSnapshot();
    const id = current(snapshot);
    if (id) return snapshot.openProject(id);
  }
  const [[named], snapshot] = await Promise.all([
    getDb()
      .select({ id: projectSlug.projectId })
      .from(projectSlug)
      .where(eq(projectSlug.slug, slug)),
    projectSnapshot(),
  ]);
  return named ? snapshot.openProject(named.id) : undefined;
}

/** A programme's sections, in its order, for its preview image. */
export async function readSharedSections(programme: Project) {
  const ids = programme.programme ? (programme.sections ?? []) : [];
  if (!ids.length) return [];
  const byId = new Map(
    (await projectSnapshot()).rows.map((row) => [row.data.id, row.data]),
  );
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/**
 * A member's public profile, or an illustrative one's. Not memoised: a
 * page reads it once (React's `cache()` memoises only in server
 * components, which this site doesn't have).
 */
export async function readSharedProfile(username: string) {
  if (!username) return null;
  // Loaded here, for a profile: accounts.ts brings zod, which no other page
  // needs, into the cold start.
  return getSeedProfile(username) || (await (await import("./accounts")).findProfile(username));
}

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
  return (await projectSnapshot()).rows.map(
    ({ data: { status, geometry, geometryType, center } }) => ({
      status,
      geometry,
      geometryType,
      center,
    }),
  );
}
