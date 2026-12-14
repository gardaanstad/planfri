import { categories, type Category, categoryTree, formatBudget, type ListProject } from "./data";
import { developerHref, developersOf } from "./developers";
import type { DeveloperSectionKind } from "./developer-profiles";
import { categoryHref, inCategoryPage, parentCategory, placeHref, placesOf, primaryCategory } from "./landing";
import { planHref, projectPlans } from "./plans";

/*
 * The pieces an entry shows over its projects (see `entries.ts`), worked
 * out from them: how they share out by place, category, plan or developer,
 * each share linking to its own entry. Which
 * a developer shows, and in what order, is its profile's
 * (`developer-profiles.ts`).
 */

/**
 * What an entry can show over its projects: a developer's pieces, a
 * place's cities, the developers at work, a main category's subcategories,
 * and the other categories a subcategory's projects are in.
 */
export type EntrySectionKind = DeveloperSectionKind | "cities" | "developers" | "subcategories" | "also";

/** A share of its projects: a place's, a category's, a plan's or a developer's. */
export type GroupRow = { name: string; href?: string; count: number; budget: number; budgetText?: string };

export type EntrySection = { kind: EntrySectionKind; rows: GroupRow[] };

/** Its projects grouped by `keys`, most first, with what each group costs; one with no link (none of them) last. */
function groups(projects: ListProject[], keys: (project: ListProject) => { name: string; href?: string }[]): GroupRow[] {
  const found = new Map<string, GroupRow>();
  for (const project of projects)
    for (const key of keys(project)) {
      const row = found.get(key.name) ?? { name: key.name, href: key.href, count: 0, budget: 0 };
      row.count++;
      row.budget += project.budget ?? 0;
      found.set(key.name, row);
    }
  return [...found.values()]
    .sort(
      (a, b) =>
        Number(!a.href) - Number(!b.href) ||
        b.count - a.count ||
        b.budget - a.budget ||
        a.name.localeCompare(b.name, "nb"),
    )
    .map((row) => ({ ...row, budgetText: row.budget ? formatBudget(row.budget) : undefined }));
}

/** A main category's projects by subcategory, as the subcategories' entries count them. */
const bySubcategory = (main: Category) => {
  const subcategories = categoryTree.find((node) => node.name === main)?.subcategories ?? [];
  return (project: ListProject) => {
    const subs = subcategories.filter((sub) => inCategoryPage(project, sub));
    return subs.length
      ? subs.map((sub) => ({ name: sub, href: categoryHref(sub) }))
      : [{ name: "Uten underkategori" }];
  };
};

/** A subcategory's projects by the other categories they're in, its main left out. */
const byOtherCategory = (own: Category) => {
  const main = parentCategory(own);
  const others = categories.filter((category) => category !== own && category !== main);
  return (project: ListProject) =>
    others
      .filter((category) => inCategoryPage(project, category))
      .map((category) => ({ name: category, href: categoryHref(category) }));
};

/**
 * The sections asked for, from the entry's projects; none that would be
 * empty, or say only one thing. `category`: the category entry they're
 * for, whose own share its sections leave out.
 */
export function entrySections(kinds: EntrySectionKind[], all: ListProject[], category?: Category): EntrySection[] {
  const projects = all.filter((project) => !project.programme);
  return kinds.flatMap((kind): EntrySection[] => {
    const rows =
      kind === "places"
        ? // By county, or Oslo.
          groups(projects, (project) => {
            const place = placesOf(project).at(-1);
            return place ? [{ name: place.name, href: placeHref(place.name) }] : [];
          })
        : kind === "cities"
          ? groups(projects, (project) => {
              const city = placesOf(project).find((place) => place.kind === "city");
              return city ? [{ name: city.name, href: placeHref(city.name) }] : [];
            })
          : kind === "subcategories"
            ? category
              ? groups(projects, bySubcategory(category))
              : []
            : kind === "also"
              ? category
                ? groups(projects, byOtherCategory(category))
                : []
          : kind === "categories"
            ? groups(projects, (project) => {
                const primary = primaryCategory(project);
                return primary && primary !== category ? [{ name: primary, href: categoryHref(primary) }] : [];
              })
            : kind === "developers"
              ? groups(projects, (project) => {
                  const [developer] = developersOf([project]);
                  return developer ? [{ name: developer.name, href: developerHref(developer.name) }] : [];
                })
              : groups(all, (project) => projectPlans(project).map((name) => ({ name, href: planHref(name) })));
    // Shares that overlap (plans, a subcategory's other categories) say
    // something even alone.
    return rows.length > (kind === "plans" || kind === "also" ? 0 : 1) ? [{ kind, rows }] : [];
  });
}
