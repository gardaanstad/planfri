import { perList } from "./memo";
import {
  type Category,
  categoryTree,
  isCategory,
  isMainCategory,
  type ListProject,
  mainCategoryOf,
  statuses,
} from "./data";
import { builtBy, type Developer, developersOf, projectDeveloperSlug } from "./developers";
import { type DeveloperProfile, developerProfile } from "./developer-profiles";
import {
  categoryBySlug,
  categoryHeadline,
  categoryHref,
  inCategoryPage,
  inPlacePage,
  parentCategory,
  placeBySlug,
  placeHeadline,
  placeHref,
  placesWithProjects,
  statusSections,
} from "./landing";
import type { Place } from "./places";
import { inPlan, type Plan, type PlanKind, planKinds, plansOf, planSlug, projectPlans } from "./plans";

/*
 * Oppslag: what Planfri knows of a developer, a plan, a place or a
 * category, read off the projects that name it, and the lists of them and
 * the figures for everything (Steder, Kategorier, Utviklere, Planer, Tall). Nothing is stored
 * for one: it's there while a project names it. Each has its address
 * (`/utvikler/bane-nor`, `/sted/bergen`, `/tall`) and opens in the sidebar
 * beside the map, over the list or the project it was opened from (see
 * `components/entry-panel.tsx`); the server renders the same panel for a
 * link opened on its own, titled for search engines.
 */

export type EntryKind =
  | "developer"
  | "plan"
  | "place"
  | "category"
  | "places"
  | "categories"
  | "developers"
  | "plans"
  | "figures";

/** An entry's address, read: what kind, and which by its slug. */
export type EntryRef = { kind: EntryKind; slug: string; path: string };

/** The first segment of an entry's address, by kind; those of one take a slug after it. */
const named: Record<string, EntryKind> = {
  utvikler: "developer",
  plan: "plan",
  sted: "place",
  kategori: "category",
};
const lists: Record<string, EntryKind> = {
  steder: "places",
  kategorier: "categories",
  utviklere: "developers",
  planer: "plans",
  tall: "figures",
};

export const placesPath = "/steder";
export const categoriesPath = "/kategorier";
export const developersPath = "/utviklere";
export const plansPath = "/planer";
export const figuresPath = "/tall";

/** The entry path segments name, if they name one: `["utvikler", "bane-nor"]`. */
export function entryOf([first, second, ...rest]: string[]): EntryRef | undefined {
  if (first === undefined || rest.length) return undefined;
  if (second === undefined) {
    const kind = Object.hasOwn(lists, first) ? lists[first] : undefined;
    return kind ? { kind, slug: "", path: `/${first}` } : undefined;
  }
  const kind = Object.hasOwn(named, first) ? named[first] : undefined;
  if (!kind) return undefined;
  let slug = second;
  try {
    slug = decodeURIComponent(second);
  } catch {
    // Malformed: read as it came, which names nothing.
  }
  return { kind, slug, path: `/${first}/${encodeURIComponent(slug)}` };
}

/** The entry a pathname opens, if any. */
export const entryOfPath = (pathname: string) =>
  entryOf(pathname.split("/").filter(Boolean));

/**
 * A row of a list of entries: one, how many projects it has (programmes
 * left out) and what they cost; a county's cities or a main category's
 * subcategories under it.
 */
export type ListedEntry = {
  name: string;
  href: string;
  count: number;
  budget: number;
  /** A developer's slug and logo, for its mark. */
  slug?: string;
  logo?: string;
  children?: ListedEntry[];
};

/** An entry as the panel shows it: what it is, and the projects it gathers. */
export type Entry =
  | {
      kind: "developer";
      path: string;
      slug: string;
      title: string;
      profile: DeveloperProfile;
      logo?: string;
      projects: ListProject[];
    }
  | {
      kind: "plan";
      path: string;
      slug: string;
      title: string;
      planKind: PlanKind;
      projects: ListProject[];
    }
  | {
      kind: "place";
      path: string;
      slug: string;
      title: string;
      place: Place;
      /** A city's county, if it has projects. */
      county?: Place;
      /** A county's cities with projects. */
      cities: Place[];
      projects: ListProject[];
    }
  | {
      kind: "category";
      path: string;
      slug: string;
      title: string;
      category: Category;
      parent?: Category;
      /** A main category's subcategories with projects. */
      subcategories: Category[];
      projects: ListProject[];
    }
  | { kind: "places"; path: string; slug: ""; title: string; rows: ListedEntry[]; projects: ListProject[] }
  | { kind: "categories"; path: string; slug: ""; title: string; rows: ListedEntry[]; projects: ListProject[] }
  | {
      kind: "developers";
      path: string;
      slug: "";
      title: string;
      developers: (Developer & { budget: number })[];
      projects: ListProject[];
    }
  | { kind: "plans"; path: string; slug: ""; title: string; plans: (Plan & { budget: number })[]; projects: ListProject[] }
  | { kind: "figures"; path: string; slug: ""; title: string; projects: ListProject[] };

/**
 * The entry an address names, read off the projects; none for a name no
 * project carries (its address is then not found). Each once per list
 * (`perList`): shared, not to be changed.
 */
export function readEntry(ref: EntryRef, all: ListProject[]): Entry | undefined {
  const read = entriesRead(all);
  const key = `${ref.kind}:${ref.slug}`;
  if (read.has(key)) return read.get(key);
  const entry = entryOnce(ref, all);
  // What names nothing isn't kept: anyone can make up an address.
  if (entry) read.set(key, entry);
  return entry;
}
const entriesRead = perList<ListProject[], Map<string, Entry | undefined>>(() => new Map());

function entryOnce(ref: EntryRef, all: ListProject[]): Entry | undefined {
  const { path, slug } = ref;
  const byTitle = (list: ListProject[]) =>
    [...list].sort((a, b) => a.title.localeCompare(b.title, "nb"));
  switch (ref.kind) {
    case "developer": {
      const found = developersOf(all).find((item) => item.slug === slug);
      if (!found) return undefined;
      return {
        kind: "developer",
        path,
        slug,
        title: found.name,
        profile: developerProfile(slug),
        ...(found.logo && { logo: found.logo }),
        projects: byTitle(all.filter((project) => builtBy(project, slug))),
      };
    }
    case "plan": {
      const found = plansOf(all).find((item) => item.slug === slug);
      if (!found) return undefined;
      return {
        kind: "plan",
        path,
        slug,
        title: found.name,
        planKind: found.kind,
        projects: byTitle(all.filter((project) => inPlan(project, slug))),
      };
    }
    case "place": {
      const place = placeBySlug(slug);
      if (!place) return undefined;
      const projects = all.filter((project) => inPlacePage(project, place));
      if (!projects.length) return undefined;
      const withProjects = placesWithProjects(all);
      return {
        kind: "place",
        path,
        slug,
        title: place.name,
        place,
        county: place.county ? withProjects.find((item) => item.name === place.county) : undefined,
        cities: withProjects.filter((item) => item.county === place.name),
        projects: byTitle(projects),
      };
    }
    case "category": {
      const category = categoryBySlug(slug);
      if (!category) return undefined;
      const projects = all.filter((project) => inCategoryPage(project, category));
      if (!projects.length) return undefined;
      return {
        kind: "category",
        path,
        slug,
        title: category,
        category,
        parent: parentCategory(category),
        subcategories: isMainCategory(category)
          ? (categoryTree.find((node) => node.name === category)?.subcategories ?? []).filter((sub) =>
              all.some((project) => inCategoryPage(project, sub)),
            )
          : [],
        projects: byTitle(projects),
      };
    }
    case "places":
      return { kind: "places", path, slug: "", title: "Steder", rows: placeRows(all), projects: all };
    case "categories":
      return { kind: "categories", path, slug: "", title: "Kategorier", rows: categoryRows(all), projects: all };
    case "developers": {
      // What each costs, in one pass over the projects.
      const budgets = new Map<string, number>();
      for (const project of all) {
        const slug = !project.programme && project.budget ? projectDeveloperSlug(project) : undefined;
        if (slug) budgets.set(slug, (budgets.get(slug) ?? 0) + (project.budget ?? 0));
      }
      const developers = developersOf(all).map((item) => ({ ...item, budget: budgets.get(item.slug) ?? 0 }));
      return { kind: "developers", path, slug: "", title: "Utviklere", developers, projects: all };
    }
    case "plans": {
      const budgets = new Map<string, number>();
      for (const project of all) {
        if (project.programme || !project.budget) continue;
        for (const name of projectPlans(project))
          budgets.set(planSlug(name), (budgets.get(planSlug(name)) ?? 0) + project.budget);
      }
      const plans = plansOf(all).map((item) => ({ ...item, budget: budgets.get(item.slug) ?? 0 }));
      return { kind: "plans", path, slug: "", title: "Planer", plans, projects: all };
    }
    case "figures":
      return { kind: "figures", path, slug: "", title: "Tall", projects: all };
  }
}

/** A place's or a category's row: its own projects, what they cost. */
function listed(name: string, href: string, projects: ListProject[]): ListedEntry {
  const own = projects.filter((project) => !project.programme);
  return {
    name,
    href,
    count: own.length,
    budget: own.reduce((sum, project) => sum + (project.budget ?? 0), 0),
  };
}

const byCount = (a: ListedEntry, b: ListedEntry) =>
  b.count - a.count || a.name.localeCompare(b.name, "nb");

/** Steder: the counties (and Oslo), most projects first, each with its cities under it. */
function placeRows(all: ListProject[]): ListedEntry[] {
  const withProjects = placesWithProjects(all);
  const row = (place: Place) =>
    listed(place.name, placeHref(place.name), all.filter((project) => inPlacePage(project, place)));
  return withProjects
    .filter((place) => place.kind === "county" || !place.county)
    .map((place) => ({
      ...row(place),
      children: withProjects
        .filter((city) => city.county === place.name)
        .map(row)
        .filter((city) => city.count)
        .sort(byCount),
    }))
    .filter((place) => place.count)
    .sort(byCount);
}

/** Kategorier: the main categories, most projects first, each with its subcategories under it. */
function categoryRows(all: ListProject[]): ListedEntry[] {
  const row = (category: Category) =>
    listed(category, categoryHref(category), all.filter((project) => inCategoryPage(project, category)));
  return categoryTree
    .map((node) => ({
      ...row(node.name),
      children: node.subcategories
        .map(row)
        .filter((sub) => sub.count)
        .sort(byCount),
    }))
    .filter((main) => main.count)
    .sort(byCount);
}

/** Whether an entry gathers projects of its own, which the map then shows alone. */
export const gathers = (entry: Entry) =>
  entry.kind === "developer" ||
  entry.kind === "plan" ||
  entry.kind === "place" ||
  entry.kind === "category";

/**
 * An entry's projects as it lists and counts them: a programme's sections
 * each on their own, the programme left out once any of them is there.
 */
export function listedProjects<P extends ListProject>(projects: P[]) {
  const owners = new Set(projects.map((project) => project.partOf));
  return projects.filter((project) => !(project.programme && owners.has(project.id)));
}

/** What an entry's projects are called, said in one line: "12 prosjekter: 3 under bygging og 9 planlagt." */
export function projectsSummary(projects: Pick<ListProject, "status">[]) {
  const counts = statusSections
    .map((status) => {
      const count = projects.filter((project) => project.status === status).length;
      return count ? `${count} ${statuses[status].label.toLocaleLowerCase("nb")}` : "";
    })
    .filter(Boolean);
  const list = counts.length > 1 ? `${counts.slice(0, -1).join(", ")} og ${counts.at(-1)}` : counts[0];
  return `${projects.length} ${projects.length === 1 ? "prosjekt" : "prosjekter"}: ${list}.`;
}

/** The kind of plan, as a list of plans heads it. */
export const planKindLabel = (kind: PlanKind) =>
  planKinds.find((item) => item.kind === kind)?.label ?? "Plan";

/**
 * An entry's title for the tab and search engines: a place and a category in
 * the words people search with ("Byutvikling og infrastruktur i Oslo"),
 * others by name.
 */
export function entryHeadline(entry: Entry) {
  if (entry.kind === "place") return placeHeadline(entry.title);
  if (entry.kind === "category") return categoryHeadline(entry.category);
  return entry.title;
}

/** What an entry is about, for search engines and link previews. */
export function entryDescription(entry: Entry) {
  const summary = entry.projects.length ? projectsSummary(listedProjects(entry.projects)) : "";
  switch (entry.kind) {
    case "developer":
      return `Prosjektene ${entry.title} er utvikler for. ${summary} Se status, budsjett, forsinkelser og kart.`;
    case "plan":
      return `Prosjektene i ${entry.title}. ${summary} Se hvor de er, status, budsjett og forsinkelser.`;
    case "place":
      return `Byutviklingsprosjekter, vei, bane, kollektiv og sykkel i ${entry.title}. ${summary} Se status, når de står ferdige, budsjett og kart.`;
    case "category":
      return `${categoryHeadline(entry.category)}. ${summary} Se status, når de står ferdige, budsjett og kart.`;
    case "places":
      return "Byutvikling og infrastruktur i hvert fylke og hver by i Norge: hvor mange prosjekter, hva de koster, og prosjektene på kart.";
    case "categories":
      return "Vei, bane, kollektiv, sykkel, bolig og byutvikling i Norge: hver kategori med prosjektene sine, hva de koster og hvor de står.";
    case "developers":
      return "Hvem som bygger infrastruktur og byutvikling i Norge: hver utvikler med prosjektene sine, hva de koster og hvordan budsjetter og ferdigår har endret seg.";
    case "plans":
      return "Nasjonal transportplan, KVU-er og regionale planer, med prosjektene hver av dem gjelder.";
    case "figures":
      return "Hva som bygges i Norge år for år, og hvordan budsjetter og ferdigår har endret seg, per kategori og per utvikler.";
  }
}

/** The entries one may look up by name, for the search: every one some project names. */
export type EntryName = {
  kind: "developer" | "plan" | "category";
  name: string;
  path: string;
  count: number;
  /** What kind of plan, or a subcategory's main. */
  note: string;
  /** A developer's, where it has one. */
  logo?: string;
};

/** Once per list (`perList`): the search's names over every project. */
export const entryNames = perList((all: ListProject[]): EntryName[] => {
  const developers = developersOf(all).map(
    (item): EntryName => ({
      kind: "developer",
      name: item.name,
      path: `/utvikler/${item.slug}`,
      count: item.count,
      note: "Utvikler",
      ...(item.logo && { logo: item.logo }),
    }),
  );
  const plans = plansOf(all).map(
    (item): EntryName => ({
      kind: "plan",
      name: item.name,
      path: `/plan/${item.slug}`,
      count: item.count,
      note: planKindLabel(item.kind),
    }),
  );
  // How many projects each category's page lists, counted in one pass (as
  // `inCategoryPage` reads them: a main holds any project in it, a
  // subcategory those naming it), not every category against every project.
  const counts = new Map<Category, number>();
  for (const project of all) {
    if (project.programme) continue;
    const named = new Set<Category>();
    for (const category of project.categories)
      if (isCategory(category)) named.add(category).add(mainCategoryOf(category));
    for (const category of named) counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const categories = categoryTree.flatMap((node) => [node.name, ...node.subcategories]).flatMap((category) => {
    const count = counts.get(category) ?? 0;
    if (!count) return [];
    const main = parentCategory(category);
    return [
      {
        kind: "category" as const,
        name: category,
        path: categoryHref(category),
        count,
        note: main ? `Kategori i ${main}` : "Kategori",
      },
    ];
  });
  return [...developers, ...plans, ...categories];
});
