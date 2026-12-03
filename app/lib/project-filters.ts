import {
  categoryTree,
  normalizeCategories,
  type Point,
  type ListProject,
} from "./data";

/**
 * What a category filter reads as, in a line: each main chosen, as all of
 * it ("Byutvikling"), its one subcategory ("Bolig"), or how many it's
 * narrowed to ("Byutvikling (2)"); past two of those, how many there are.
 */
export function categorySummary(values: string[]) {
  const kept = normalizeCategories(values);
  const parts = categoryTree.flatMap((node) => {
    if (!kept.includes(node.name)) return [];
    const subs = node.subcategories.filter((sub) => kept.includes(sub));
    return [
      subs.length === 0
        ? node.name
        : subs.length === 1
          ? subs[0]
          : `${node.name} (${subs.length})`,
    ];
  });
  return parts.length === 0
    ? "Alle kategorier"
    : parts.length <= 2
      ? parts.join(", ")
      : `${parts.length} kategorier`;
}
/** What a search matches a project on, lowercased. */
export const searchText = (project: ListProject) =>
  `${project.title} ${project.city} ${project.district} ${project.categories.join(" ")} ${project.developer}`.toLocaleLowerCase(
    "nb",
  );
/** The points that frame a project on the map. */
export const projectPoints = (project: ListProject): Point[] =>
  project.geometry.length ? project.geometry : [project.center];
