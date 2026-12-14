"use client";
import { ChartColumn } from "lucide-react";
import Link from "next/link";
import { memo, useMemo } from "react";
import type { ListProject } from "../lib/data";
import { developerHref, developersOf } from "../lib/developers";
import { categoriesPath, developersPath, entryNames, figuresPath, placesPath, plansPath } from "../lib/entries";
import { inPlacePage, placeHref, placesWithProjects } from "../lib/landing";
import { plansOf, planHref } from "../lib/plans";
import { cx } from "../lib/cn";
import { rowWashTight } from "../lib/ui";

type IndexLink = { name: string; href: string; count: number; note?: string };
type IndexColumn = { label: string; links: IndexLink[]; all: { name: string; href: string } };

/** How many of each kind a column names; on a narrow page, three. */
const shown = 5;

/** A row of the index: its name, how many it holds at its end. */
const indexRow = cx(rowWashTight, "flex items-baseline gap-3 py-1");

/**
 * Lesemodus's way in, over the list: the places, categories, developers
 * and plans with most projects, a column each, every one a link to its
 * entry with how many projects it has at its end, the list of them all
 * under each, and Tall under them all. Two columns where the page is
 * narrow, three names in each.
 */
export default memo(function WikiIndex({ projects }: { projects: ListProject[] }) {
  const columns = useMemo(() => {
    const own = projects.filter((project) => !project.programme);
    const byCount = (a: IndexLink, b: IndexLink) => b.count - a.count || a.name.localeCompare(b.name, "nb");
    const places = placesWithProjects(projects)
      .map((place) => ({
        name: place.name,
        href: placeHref(place.name),
        count: own.filter((project) => inPlacePage(project, place)).length,
        // A county among the cities, said so.
        note: place.kind === "county" ? "fylke" : undefined,
      }))
      .sort(byCount);
    const categories = entryNames(projects)
      .filter((item) => item.kind === "category")
      .map((item) => ({ name: item.name, href: item.path, count: item.count }))
      .sort(byCount);
    const developers = developersOf(projects).map((item) => ({
      name: item.name,
      href: developerHref(item.name),
      count: item.count,
    }));
    const plans = plansOf(projects).map((item) => ({ name: item.name, href: planHref(item.name), count: item.count }));
    const all: IndexColumn[] = [
      { label: "Steder", links: places, all: { name: "Alle steder", href: placesPath } },
      { label: "Kategorier", links: categories, all: { name: "Alle kategorier", href: categoriesPath } },
      { label: "Utviklere", links: developers, all: { name: "Alle utviklere", href: developersPath } },
      { label: "Planer", links: plans, all: { name: "Alle planer", href: plansPath } },
    ];
    return all
      .filter((column) => column.links.length)
      .map((column) => ({ ...column, links: column.links.slice(0, shown) }));
  }, [projects]);
  return (
    <nav className="mt-6 mb-3 border-b border-border pb-5" aria-label="Utforsk" data-wiki-index="">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-8 gap-y-5 @max-2xl:gap-x-6">
        {columns.map((column) => {
          const id = `wiki-${column.label.toLowerCase()}`;
          return (
            <div key={column.label} className="min-w-0" data-wiki-row={column.label}>
              <p id={id} className="text-xs leading-5 font-medium text-muted">
                {column.label}
              </p>
              <ul className="mt-1" aria-labelledby={id}>
                {column.links.map((link) => (
                  // A narrow page names three.
                  <li key={link.href} className="@max-2xl:[&:nth-child(n+4)]:hidden">
                    <Link href={link.href} className={indexRow}>
                      <span className="min-w-0 flex-1 truncate text-sm leading-5 text-ink">
                        {link.name}
                        {link.note && <span className="text-xs text-muted"> {link.note}</span>}
                      </span>
                      <span className="shrink-0 text-xs leading-5 text-muted tabular-nums">{link.count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Link href={column.all.href} className={cx(indexRow, "text-sm leading-5 text-muted hover:text-ink")}>
                {column.all.name}
              </Link>
            </div>
          );
        })}
      </div>
      <Link href={figuresPath} className={cx(indexRow, "mt-4 w-fit max-w-full")} data-wiki-row="Tall">
        <ChartColumn size={16} className="shrink-0 translate-y-0.5 self-start text-muted" aria-hidden="true" />
        <span className="min-w-0 text-sm leading-5 text-pretty">
          <span className="text-ink">Tall</span>
          <span className="text-muted"> · hva som bygges, og hvordan budsjetter og ferdigår har endret seg</span>
        </span>
      </Link>
    </nav>
  );
});
