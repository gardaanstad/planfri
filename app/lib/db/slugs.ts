import { eq, like, notInArray, or } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { type Project, projectAddedAt, slugify } from "../data";
import { project, projectSlug } from "./schema";

/**
 * Projects' slugs: the part of their page's address after `/prosjekt/`,
 * from their titles (`Fornebubanen` reads `fornebubanen`). The server sets
 * them as projects are saved, and scripts that write projects fill in any
 * missing (`repairSlugs`). A slug is one project's for good: `project_slug`
 * keeps every slug each project has had, so a link made before a rename
 * still leads there, and a namesake counts on (`-2`, `-3`) past them.
 */

/** Lays the slug from its column over a project as it's read. */
export const withSlug = (data: Project, slug: string | null | undefined) =>
  slug ? { ...data, slug } : data;

/** A title as a slug; one with no letters or digits reads as `prosjekt`. */
export const slugBase = (title: string) => slugify(title) || "prosjekt";

/**
 * The slug for `title`: its base, or the first of `-2`, `-3` … that no
 * other project has had. One `owner` has had is its own to take again.
 */
export function pickSlug(title: string, owner: string, owners: Map<string, string>) {
  const base = slugBase(title);
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const held = owners.get(slug);
    if (!held || held === owner) return slug;
  }
}

// Both the app's database, with its schema, and scripts' plain one.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = LibSQLDatabase<any>;

/** Who has had each slug `title` could take: its base and its numbered ones. */
export async function slugOwners(db: Db, title: string) {
  const base = slugBase(title);
  const rows = await db
    .select()
    .from(projectSlug)
    .where(or(eq(projectSlug.slug, base), like(projectSlug.slug, `${base}-%`)));
  return new Map(rows.map((row) => [row.slug, row.projectId]));
}

/**
 * Gives every project without a slug one, the first added first, and lets
 * go of the slugs of projects that are gone. For scripts that write
 * projects directly: migrations, seeds and samples.
 */
export async function repairSlugs(db: Db) {
  await db
    .delete(projectSlug)
    .where(notInArray(projectSlug.projectId, db.select({ id: project.id }).from(project)));
  const rows = await db
    .select({ id: project.id, data: project.data, slug: project.slug })
    .from(project);
  const owners = new Map(
    (await db.select().from(projectSlug)).map((row) => [row.slug, row.projectId]),
  );
  const missing: Project[] = [];
  for (const row of rows) {
    if (!row.slug) missing.push(row.data as Project);
    else if (!owners.has(row.slug)) {
      owners.set(row.slug, row.id);
      await db.insert(projectSlug).values({ slug: row.slug, projectId: row.id });
    }
  }
  missing.sort(
    (a, b) =>
      projectAddedAt(a).localeCompare(projectAddedAt(b)) || a.id.localeCompare(b.id),
  );
  for (const item of missing) {
    const slug = pickSlug(item.title, item.id, owners);
    owners.set(slug, item.id);
    await db.update(project).set({ slug }).where(eq(project.id, item.id));
    await db
      .insert(projectSlug)
      .values({ slug, projectId: item.id })
      .onConflictDoNothing();
  }
  return missing.length;
}
