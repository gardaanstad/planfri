import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import ProjectCollection, { collectionSummary } from "../../components/project-collection";
import { siteURL } from "../../lib/auth";
import { type Category, categoryTree, isMainCategory } from "../../lib/data";
import {
  categoriesWithProjects,
  categoryBySlug,
  categoryHeadline,
  categoryHref,
  inCategoryPage,
  parentCategory,
} from "../../lib/landing";
import { pageMetadata, siteName } from "../../lib/share";
import { collectionGraph } from "../../lib/structured-data";
import { readOpenProjects } from "../../lib/server/open-data";
import { textLink } from "../../lib/ui";

type Props = { params: Promise<{ slug: string }> };

/** A category and its projects, by title; none for a category without any. */
const readCategory = cache(async (slug: string) => {
  const category = categoryBySlug(slug);
  if (!category) return null;
  const all = await readOpenProjects();
  const projects = all
    .filter((project) => inCategoryPage(project, category))
    .sort((a, b) => a.title.localeCompare(b.title, "nb"));
  return projects.length ? { category, projects, all } : null;
});

const descriptionOf = (name: Category, summary: string) =>
  `${categoryHeadline(name)}. ${summary} Se status, når de står ferdige, budsjett og kart.`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await readCategory((await params).slug);
  if (!found) notFound();
  const { category, projects } = found;
  return pageMetadata({
    title: `${categoryHeadline(category)} · ${siteName}`,
    description: descriptionOf(category, collectionSummary(projects)),
    path: categoryHref(category),
  });
}

/** `/kategori/jernbane`: a category's projects, all over Norway. */
export default async function CategoryPage({ params }: Props) {
  const found = await readCategory((await params).slug);
  if (!found) notFound();
  const { category, projects, all } = found;
  const withProjects = categoriesWithProjects(all);
  const main = parentCategory(category);
  const subcategories = isMainCategory(category)
    ? (categoryTree.find((node) => node.name === category)?.subcategories ?? []).filter(
        (sub) => withProjects.includes(sub),
      )
    : [];
  const summary = collectionSummary(projects);
  return (
    <ProjectCollection
      title={categoryHeadline(category)}
      intro={`Prosjektene innen ${category.toLocaleLowerCase("nb")} som planlegges og bygges i hele Norge: hvor langt hvert har kommet, når det skal stå ferdig og hva det koster.`}
      mapHref={`/?kategori=${encodeURIComponent(category)}`}
      projects={projects}
      showCategory={false}
      groups={
        subcategories.length
          ? [
              {
                title: "Underkategorier",
                links: subcategories.map((sub) => ({
                  name: sub,
                  href: categoryHref(sub),
                  count: all.filter((project) => inCategoryPage(project, sub)).length,
                })),
              },
            ]
          : []
      }
      others={{
        title: "Andre kategorier",
        links: withProjects
          .filter((item) => item !== category)
          .map((item) => ({ name: item, href: categoryHref(item) })),
      }}
      structuredData={collectionGraph({
        site: siteURL(),
        path: categoryHref(category),
        title: categoryHeadline(category),
        description: descriptionOf(category, summary),
        crumbs: [
          ...(main ? [{ name: main, path: categoryHref(main) }] : []),
          { name: category, path: categoryHref(category) },
        ],
        projects,
      })}
    />
  );
}
