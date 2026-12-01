import "server-only";
import { cache } from "react";
import { eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { project } from "../db/schema";
import type { Project } from "../data";
import { getSeedProfile } from "../profiles";
import { withProgrammes } from "../programmes";
import { findProfile } from "./accounts";

/**
 * A project for its page's preview tags and image; none if it's not there.
 * A programme reads as the explorer reads it: where it stands, its years
 * and dates, taken from its sections.
 */
export const readSharedProject = cache(async (id: string) => {
  if (!id) return undefined;
  const [row] = await getDb()
    .select({ data: project.data })
    .from(project)
    .where(eq(project.id, id));
  if (!row?.data.programme) return row?.data;
  const rows = await getDb().select({ data: project.data }).from(project);
  return withProgrammes(rows.map((item) => item.data)).find((item) => item.id === id);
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

/** Every project's id and when it last changed, for the sitemap. */
export async function readProjectDates() {
  return getDb()
    .select({
      id: project.id,
      updated: sql<string>`json_extract(${project.data}, '$.updated')`,
    })
    .from(project);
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
