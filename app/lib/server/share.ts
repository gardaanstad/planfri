import "server-only";
import { cache } from "react";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { project } from "../db/schema";
import { getSeedProfile } from "../profiles";
import { findProfile } from "./accounts";

/** A project for its page's preview tags and image; none if it's not there. */
export const readSharedProject = cache(async (id: string) => {
  if (!id) return undefined;
  const [row] = await getDb()
    .select({ data: project.data })
    .from(project)
    .where(eq(project.id, id));
  return row?.data;
});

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
