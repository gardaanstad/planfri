import "server-only";
import { inArray, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { developerLogo } from "../db/schema";
import { developerProfile } from "../developer-profiles";
import { developerSlug, developersOf, projectDeveloperSlug } from "../developers";
import { agentUserId } from "../suggestions";
import { serverNow } from "./clock";
import { HttpError } from "./http";
import { projectsWritten, projectSnapshot } from "./project-snapshot";
import { requireOwnImages } from "./uploads";

/** A developer as agents read it, to find its logo by. */
export type LogoDeveloper = {
  slug: string;
  name: string;
  /** How many projects name it. */
  count: number;
  /** Its own site: its profile's, else the one most of its projects' pages are on. */
  website?: string;
  /** Its logo on Planfri, and the page that's from. */
  logo?: string;
  source?: string;
};

/** Every developer a project names, most projects first, with its logo. */
export async function logoDevelopers(): Promise<LogoDeveloper[]> {
  const [{ list }, rows] = await Promise.all([projectSnapshot(), getDb().select().from(developerLogo)]);
  const logos = new Map(rows.map((row) => [row.slug, row]));
  const sites = new Map<string, Map<string, number>>();
  for (const project of list) {
    const slug = projectDeveloperSlug(project);
    if (!slug || !project.website || !URL.canParse(project.website)) continue;
    const { origin } = new URL(project.website);
    const counts = sites.get(slug) ?? new Map<string, number>();
    sites.set(slug, counts.set(origin, (counts.get(origin) ?? 0) + 1));
  }
  return developersOf(list).map(({ slug, name, count }) => {
    const website =
      developerProfile(slug).website ?? [...(sites.get(slug) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0];
    const row = logos.get(slug);
    return { slug, name, count, ...(website && { website }), ...(row && { logo: row.logo, source: row.source }) };
  });
}

/**
 * Sets developers' logos, each uploaded before (`/api/agent/uploads`), or
 * takes them away (`logo: null`). A developer is named by its slug or its
 * name; one no project names is refused, with the others in the call.
 */
export async function setDeveloperLogos(
  changes: ({ developer: string } & ({ logo: string; source: string } | { logo: null }))[],
) {
  const known = new Map(developersOf((await projectSnapshot()).list).map((item) => [item.slug, item]));
  const named = changes.map((change) => ({ ...change, slug: developerSlug(change.developer) }));
  const missing = named.filter(({ slug }) => !known.has(slug)).map(({ developer }) => `«${developer}»`);
  if (missing.length) throw new HttpError(400, `Ingen prosjekter nevner ${missing.join(", ")} som utvikler.`);
  await requireOwnImages(
    named.flatMap(({ logo }) => logo ?? []),
    agentUserId,
  );
  const updatedAt = serverNow();
  // The last word on a developer named twice.
  const bySlug = new Map(named.map((change) => [change.slug, change]));
  const set = [...bySlug.values()].flatMap((change) =>
    change.logo === null ? [] : [{ slug: change.slug, logo: change.logo, source: change.source, updatedAt }],
  );
  const removed = [...bySlug.values()].filter(({ logo }) => logo === null).map(({ slug }) => slug);
  const db = getDb();
  // Together: a change half made would show until the next.
  const [first, ...rest] = [
    ...(set.length
      ? [
          db
            .insert(developerLogo)
            .values(set)
            .onConflictDoUpdate({
              target: developerLogo.slug,
              set: {
                logo: sql`excluded.logo`,
                source: sql`excluded.source`,
                updatedAt: sql`excluded.updated_at`,
              },
            }),
        ]
      : []),
    ...(removed.length ? [db.delete(developerLogo).where(inArray(developerLogo.slug, removed))] : []),
  ];
  if (first) await db.batch([first, ...rest]);
  // The projects carry their developers' logos in the list.
  projectsWritten();
  return [...bySlug.keys()].map((slug) => ({ slug, name: known.get(slug)!.name }));
}
