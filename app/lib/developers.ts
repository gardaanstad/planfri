import { type ListProject, type Project, slugify, unknownDeveloper } from "./data";

/*
 * Developers (utviklere): who builds a project, as its `developer` names
 * it, free text. A developer's page (`/utvikler/bane-nor`) gathers every
 * project whose name comes to the same slug, so "Nye Veier" and "Nye veier"
 * are one; a few other names it goes by are read as the one it's known by.
 * Nothing is stored for a developer but its logo (`developerLogo` in
 * `db/schema.ts`), which its projects carry in the list: its page is read
 * off its projects.
 */

/** Other names a developer goes by, by their slug, and the name it's known by. */
const aliases: Record<string, string> = {
  "statens-vegvesen-svv": "Statens vegvesen",
  svv: "Statens vegvesen",
  vegvesenet: "Statens vegvesen",
  "bane-nor-sf": "Bane NOR",
  jernbaneverket: "Bane NOR",
  "nye-veier-as": "Nye Veier",
  "sporveien-as": "Sporveien",
  "sporveien-oslo": "Sporveien",
  "ruter-as": "Ruter",
  "avinor-as": "Avinor",
  oslobygg: "Oslobygg KF",
};

/** How a developer's name is written, where its projects disagree. */
const spelled = [
  "Bane NOR",
  "Bane NOR Eiendom",
  "Nye Veier",
  "Statens vegvesen",
  "Statsbygg",
  "Sporveien",
  "Ruter",
  "Avinor",
  "Kystverket",
  "Oslobygg KF",
];
const spelledBySlug = new Map(spelled.map((name) => [slugify(name), name]));

/** 1 for a name written with a capital first, as names are; 0 otherwise. */
const capitalised = (name: string) => Number(name[0] !== name[0].toLocaleLowerCase("nb"));

/** A developer's slug: its page's address after `/utvikler/`. */
export function developerSlug(name: string) {
  const slug = slugify(name.trim());
  const alias = aliases[slug];
  return alias ? slugify(alias) : slug;
}

/** Whether a project names its developer at all. */
const named = (developer: string | undefined) =>
  !!developer?.trim() && developer.trim() !== unknownDeveloper;

export const developerHref = (name: string) => `/utvikler/${developerSlug(name)}`;

export type Developer = {
  slug: string;
  /** As it's written: the way most of its projects write it. */
  name: string;
  /** Its projects, programmes left out (their sections count). */
  count: number;
  /** Its logo, where Planfri has one: an upload's address. */
  logo?: string;
};

/**
 * Every developer some project names, by how many projects each has, then
 * A–Å. A programme's sections count, not the programme.
 */
export function developersOf(
  projects: (Pick<Project, "developer" | "programme"> & Pick<ListProject, "developerLogo">)[],
): Developer[] {
  const found = new Map<string, { names: Map<string, number>; count: number; logo?: string }>();
  for (const project of projects) {
    if (project.programme || !named(project.developer)) continue;
    const name = project.developer.trim().replace(/\s+/g, " ");
    const slug = developerSlug(name);
    if (!slug) continue;
    const entry = found.get(slug) ?? { names: new Map<string, number>(), count: 0 };
    entry.names.set(name, (entry.names.get(name) ?? 0) + 1);
    entry.count++;
    entry.logo ??= project.developerLogo;
    found.set(slug, entry);
  }
  return [...found]
    .map(([slug, { names, count, logo }]) => ({
      slug,
      name:
        spelledBySlug.get(slug) ??
        [...names].sort(
          (a, b) => b[1] - a[1] || capitalised(b[0]) - capitalised(a[0]) || a[0].localeCompare(b[0], "nb"),
        )[0][0],
      count,
      ...(logo && { logo }),
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "nb"));
}

/** The slug of the developer a project names, if it names one. */
export const projectDeveloperSlug = (project: Pick<Project, "developer">) =>
  named(project.developer) ? developerSlug(project.developer) : undefined;

/** Whether the project is built by the developer with this slug. */
export const builtBy = (project: Pick<Project, "developer">, slug: string) =>
  named(project.developer) && developerSlug(project.developer) === slug;
