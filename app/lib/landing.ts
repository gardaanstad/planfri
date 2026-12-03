import {
  categories,
  type Category,
  categoryLabels,
  isMainCategory,
  mainCategoryOf,
  matchesCategories,
  type ListProject,
  slugify,
  type Status,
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
export const placesOf = (project: ListProject) =>
  projectPlaces(project.city, project.center).flatMap(
    (name) => findPlace(name) ?? [],
  );

export const inPlacePage = (project: ListProject, place: Place) =>
  inPlace(projectPlaces(project.city, project.center), place.name);

export const inCategoryPage = (project: ListProject, category: Category) =>
  matchesCategories(project.categories, [category]);

/** Every place with a project, as "Sted" orders them: counties, then cities. */
export function placesWithProjects(projects: ListProject[]) {
  return places.filter((place) =>
    projects.some((project) => inPlacePage(project, place)),
  );
}

/** Every category with a project, mains each followed by their subcategories. */
export function categoriesWithProjects(projects: ListProject[]) {
  return categories.filter((category) =>
    projects.some((project) => inCategoryPage(project, category)),
  );
}

/** The category a project's page files it under first: its most specific. */
export function primaryCategory(project: ListProject): Category | undefined {
  const labels = categoryLabels(project.categories);
  return labels.find((name) => !isMainCategory(name)) ?? labels[0];
}

/** A category's main, when it's a subcategory. */
export const parentCategory = (category: Category) =>
  isMainCategory(category) ? undefined : mainCategoryOf(category);

/**
 * A place page's heading, in the words people search with ("byutvikling i
 * Oslo"), rather than the place's name alone.
 */
export const placeHeadline = (name: string) =>
  `Byutvikling og infrastruktur i ${name}`;

/**
 * A category page's heading: what its projects are called, in Norway. Each
 * written by hand, since Norwegian compounds don't follow from the names.
 */
const categoryHeadlines: Record<Category, string> = {
  Samferdsel: "Samferdselsprosjekter i Norge",
  Vei: "Veiprosjekter i Norge",
  Jernbane: "Jernbaneprosjekter i Norge",
  "T-bane": "T-baneprosjekter i Norge",
  Sporvei: "Trikk og bybane i Norge",
  Kollektiv: "Kollektivprosjekter i Norge",
  "Sykkel og gange": "Prosjekter for sykkel og gange i Norge",
  Havn: "Havneprosjekter i Norge",
  Luftfart: "Flyplass- og luftfartsprosjekter i Norge",
  Byutvikling: "Byutviklingsprosjekter i Norge",
  Byutviklingsområde: "Byutviklingsområder i Norge",
  Bolig: "Boligprosjekter i Norge",
  Næring: "Næringsbygg og næringsprosjekter i Norge",
  "Byrom og park": "Byrom og parker i Norge",
  Skole: "Nye skoler i Norge",
  Helse: "Sykehus og helsebygg i Norge",
  "Kultur og idrett": "Kultur- og idrettsbygg i Norge",
  Forvaltning: "Offentlige bygg i Norge",
  Annet: "Annen infrastruktur i Norge",
  Kraftproduksjon: "Kraftverk og kraftproduksjon i Norge",
  Strømnett: "Utbygging av strømnettet i Norge",
  Fjernvarme: "Fjernvarmeprosjekter i Norge",
  "CO₂-lagring": "CO₂-lagring i Norge",
  Drikkevann: "Drikkevannsprosjekter i Norge",
  Avløp: "Avløpsprosjekter i Norge",
  Overvann: "Overvannsprosjekter i Norge",
};
export const categoryHeadline = (category: Category) => categoryHeadlines[category];

/** The order a page lists statuses in: building first, then what's next, then ideas; what's done last. */
export const statusSections: Status[] = ["construction", "planned", "proposed", "completed"];
