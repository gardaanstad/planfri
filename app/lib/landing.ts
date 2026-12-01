import {
  categories,
  type Category,
  categoryLabels,
  isMainCategory,
  mainCategoryOf,
  matchesCategories,
  type Project,
  slugify,
} from "./data";
import { findPlace, inPlace, type Place, places, projectPlaces } from "./places";

/**
 * Pages for a place (`/sted/bergen`) and a category (`/kategori/jernbane`):
 * the projects there, for search engines and anyone arriving from one. The
 * explorer shows the same with `?sted=` and `?kategori=`; these pages link
 * there.
 */
export const placeHref = (name: string) => `/sted/${slugify(name)}`;
export const categoryHref = (name: string) => `/kategori/${slugify(name)}`;

const placesBySlug = new Map(places.map((place) => [slugify(place.name), place]));
const categoriesBySlug = new Map(
  categories.map((category) => [slugify(category), category]),
);
export const placeBySlug = (slug: string) => placesBySlug.get(slug);
export const categoryBySlug = (slug: string) => categoriesBySlug.get(slug);

/** The places a project belongs to, smallest first: its city, then its county. */
export const placesOf = (project: Project) =>
  projectPlaces(project.city, project.center).flatMap(
    (name) => findPlace(name) ?? [],
  );

export const inPlacePage = (project: Project, place: Place) =>
  inPlace(projectPlaces(project.city, project.center), place.name);

export const inCategoryPage = (project: Project, category: Category) =>
  matchesCategories(project.categories, [category]);

/** Every place with a project, as "Sted" orders them: counties, then cities. */
export function placesWithProjects(projects: Project[]) {
  return places.filter((place) =>
    projects.some((project) => inPlacePage(project, place)),
  );
}

/** Every category with a project, mains each followed by their subcategories. */
export function categoriesWithProjects(projects: Project[]) {
  return categories.filter((category) =>
    projects.some((project) => inCategoryPage(project, category)),
  );
}

/** The category a project's page files it under first: its most specific. */
export function primaryCategory(project: Project): Category | undefined {
  const labels = categoryLabels(project.categories);
  return labels.find((name) => !isMainCategory(name)) ?? labels[0];
}

/** A category's main, when it's a subcategory. */
export const parentCategory = (category: Category) =>
  isMainCategory(category) ? undefined : mainCategoryOf(category);
