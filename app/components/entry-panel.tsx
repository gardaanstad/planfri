"use client";

import Link from "next/link";
import { Fragment, memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownUp,
  ArrowUpRight,
  BookOpen,
  ChartColumn,
  ChevronRight,
  FolderTree,
  MapPin,
  ScrollText,
  Search,
  Users,
} from "lucide-react";
import { type Category, finishYear, formatBudget, type ListProject } from "../lib/data";
import { defaultSections } from "../lib/developer-profiles";
import { driftSummary, percentText, totalBudget, yearsText } from "../lib/drift";
import {
  categoriesPath,
  developersPath,
  type Entry,
  figuresPath,
  type ListedEntry,
  placesPath,
  planKindLabel,
  plansPath,
  projectsSummary,
} from "../lib/entries";
import { type EntrySectionKind, entrySections } from "../lib/entry-sections";
import { mapPath } from "../lib/explore-route";
import { buildingByYear, driftByCategory, driftByDeveloper } from "../lib/figures";
import { categoryHref, placeHref, statusSections } from "../lib/landing";
import { planHref, planKinds } from "../lib/plans";
import { firstDate } from "../lib/timeline";
import { cx } from "../lib/cn";
import {
  fieldControl,
  panelScroll,
  rowWash,
  sortChoiceFlush,
  textLink,
  underHeaderGap,
} from "../lib/ui";
import CategoryIcon from "./category-icon";
import ChoiceSelect from "./choice-select";
import DeveloperMark from "./developer-mark";
import DriftTable from "./drift-table";
import EntrySections, { SectionHead } from "./entry-sections";
import FigurePlate, { type PlateFigure } from "./figure-plate";
import { PanelHeader, PanelHeaderButton } from "./panel";
import { readingLabel, useReading } from "./reading-mode";
import ProjectTimelines from "./project-timelines";
import YearChart from "./year-chart";

/**
 * How few projects with a changed figure make no median worth heading the
 * entry: one project's overrun isn't how its projects tend to go.
 */
const fewMoved = 3;

/**
 * How projects have done: what they cost, and, where enough have moved,
 * the median change in budget and in years among those that have; fewer
 * than that, a cell of words says how many, and by how much ("Endringer").
 */
function driftFigures(projects: ListProject[]): PlateFigure[] {
  const { budget, year } = driftSummary(projects);
  const total = totalBudget(projects);
  const figures: PlateFigure[] = [];
  if (total) figures.push({ label: "Samlet budsjett", value: formatBudget(total) });
  const kinds = [
    { label: "Budsjettendring", short: "Budsjett", summary: budget, text: percentText },
    { label: "Forsinkelse", short: "Ferdigår", summary: year, text: yearsText },
  ];
  const few: { text: string; of?: string }[] = [];
  for (const { label, short, summary, text } of kinds) {
    if (!summary.of) continue;
    if (summary.moved >= fewMoved && summary.median !== undefined)
      figures.push({
        label,
        value: text(summary.median),
        note: `median av ${summary.moved} endrede, av ${summary.of}`,
      });
    else if (summary.moved && summary.median !== undefined)
      few.push({ text: `${short} ${text(summary.median)}`, of: `for ${summary.moved} av ${summary.of}` });
    else few.push({ text: `${short}: ingen endret`, of: `av ${summary.of}` });
  }
  const unmoved = kinds.every(({ summary }) => !summary.moved) && kinds.some(({ summary }) => summary.of);
  if (unmoved)
    figures.push({ label: "Endringer", detail: [{ text: "Ingen kjente", of: "i budsjett eller ferdigår" }] });
  else if (few.length) figures.push({ label: "Endringer", detail: few });
  return figures;
}

/** What an entry shows over its projects, by kind; a developer's profile chooses its own. */
function sectionKinds(entry: Entry): EntrySectionKind[] {
  switch (entry.kind) {
    case "developer":
      return entry.profile.sections ?? defaultSections;
    case "plan":
      return ["developers", "places"];
    case "place":
      return entry.place.kind === "county"
        ? ["cities", "categories", "developers"]
        : ["categories", "developers"];
    case "category":
      // A main category by its subcategories; a subcategory by the other
      // categories its projects are in. Neither lists itself.
      return entry.parent ? ["places", "developers", "also"] : ["subcategories", "places", "developers"];
    default:
      return [];
  }
}

type Sort = "status" | "start" | "finish" | "budget" | "title";
const sortOptions: { value: Sort; label: string }[] = [
  { value: "status", label: "Status" },
  { value: "start", label: "Byggestart" },
  { value: "finish", label: "Ferdig" },
  { value: "budget", label: "Budsjett" },
  { value: "title", label: "Alfabetisk" },
];

/** A list of entries' order: most projects, most money, or A–Å. */
type ListSort = "count" | "budget" | "title";
const listSortOptions: { value: ListSort; label: string }[] = [
  { value: "count", label: "Flest prosjekter" },
  { value: "budget", label: "Størst budsjett" },
  { value: "title", label: "Alfabetisk" },
];
const listOrder: Record<ListSort, (a: ListedEntry, b: ListedEntry) => number> = {
  count: (a, b) => b.count - a.count || a.name.localeCompare(b.name, "nb"),
  budget: (a, b) => b.budget - a.budget || b.count - a.count || a.name.localeCompare(b.name, "nb"),
  title: (a, b) => a.name.localeCompare(b.name, "nb"),
};

/** A list longer than this has a field to narrow it. */
const filterFrom = 20;

/** The order an entry was left in, kept in its step of the history (see the explorer's `keepEntryPlace`). */
function keptSort<T extends string>(options: { value: T }[], fallback: T, restored: boolean): T {
  if (!restored || typeof window === "undefined") return fallback;
  const kept = window.history.state?.entrySort;
  return options.some((option) => option.value === kept) ? (kept as T) : fallback;
}

/**
 * A row of a list of entries (Steder, Kategorier, Utviklere, Planer), on
 * one line: its mark, its name, how many projects, what they cost. A
 * county's cities and a main category's subcategories stand in under it.
 */
function EntryRow({ row, mark, sub = false }: { row: ListedEntry; mark?: ReactNode; sub?: boolean }) {
  return (
    <li className="border-b border-border last:border-b-0">
      <Link
        href={row.href}
        className={cx(rowWash, "flex min-h-12 items-center gap-3 py-2", sub && "pl-6")}
        data-entry-row={row.name}
      >
        {mark}
        <span className={cx("min-w-0 flex-1 truncate text-sm", sub ? "text-ink-soft" : "text-ink")}>{row.name}</span>
        <span className="shrink-0 text-xs text-muted tabular-nums">
          {row.count}
          <span className="@max-xs:hidden"> {row.count === 1 ? "prosjekt" : "prosjekter"}</span>
        </span>
        <span
          className={cx(
            "w-20 shrink-0 text-right text-sm tabular-nums @2xl:w-28",
            row.budget ? "text-ink" : "text-muted",
          )}
        >
          {row.budget ? formatBudget(row.budget) : "–"}
        </span>
      </Link>
    </li>
  );
}

/** A list's rows of entries, whole (it's what the page is for), a county's cities under it. */
function EntryRows({
  rows,
  label,
  mark,
}: {
  rows: ListedEntry[];
  label: string;
  mark?: (row: ListedEntry) => ReactNode;
}) {
  return (
    <ul aria-label={label}>
      {rows.map((row) => (
        <Fragment key={row.href}>
          <EntryRow row={row} mark={mark?.(row)} />
          {row.children?.map((child) => (
            <EntryRow key={child.href} row={child} sub />
          ))}
        </Fragment>
      ))}
    </ul>
  );
}

/** Links on one line, a comma between them. */
function InlineLinks({ links }: { links: { name: string; href: string }[] }) {
  return links.map((link, index) => (
    <Fragment key={link.href}>
      {index > 0 && ", "}
      <Link href={link.href} className={cx("text-ink-soft", textLink)}>
        {link.name}
      </Link>
    </Fragment>
  ));
}

/** Items on one line, a dot between them. */
function Dotted({ items }: { items: ReactNode[] }) {
  return items.map((item, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed line, in order
    <Fragment key={index}>
      {index > 0 && <span aria-hidden="true"> · </span>}
      {item}
    </Fragment>
  ));
}

/**
 * An entry beside the map (see `lib/entries.ts`): a developer, a plan, a
 * place or a category, with what it is, its figures, how its projects
 * share out (each share a link to that entry) and its projects, each with
 * its timeline along one axis (`ProjectTimelines`); or a list of places,
 * categories, developers or plans, or Tall. Its links to other entries and
 * projects are plain links, which the explorer opens in the sidebar (a new
 * tab, or without the explorer, loads their page).
 *
 * Keyed by its entry: each opens at its top in its default order, and
 * back to one (`arrival` "pop") at the scroll and order it was left at.
 * Opened from the page (a link, the search, back), focus goes to its
 * heading, so the keyboard and screen readers go on from there.
 */
export default memo(function EntryPanel({
  entry,
  all,
  arrival,
  onSearch,
}: {
  entry: Entry;
  /** Every project, for the lists' figures. */
  all: ListProject[];
  /** How it was reached: a step on, back or forward, or (none) the page's own load. */
  arrival?: "push" | "pop" | null;
  /** Opens the search over it (beside the map, where the entry covers the sidebar's). */
  onSearch?: () => void;
}) {
  const now = new Date().getFullYear();
  const restored = arrival === "pop";
  const [sort, setSort] = useState<Sort>(() => keptSort(sortOptions, "status", restored));
  const [listSort, setListSort] = useState<ListSort>(() => keptSort(listSortOptions, "count", restored));
  const [filter, setFilter] = useState("");
  const readingMode = useReading();
  const reading = !!readingMode?.reading;
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const projects = entry.projects;
  const own = entry.kind === "developer" || entry.kind === "plan" || entry.kind === "place" || entry.kind === "category";

  useLayoutEffect(() => {
    if (!arrival) return;
    const kept = arrival === "pop" ? Number(window.history.state?.entryScroll) || 0 : 0;
    if (kept && scroller.current) scroller.current.scrollTop = kept;
    heading.current?.focus({ preventScroll: true });
  }, [arrival]);

  /** An order chosen, kept in this entry's step of the history, for back to bring it back. */
  function keepSort<T extends string>(set: (value: T) => void, value: T) {
    set(value);
    if (window.location.pathname === entry.path)
      window.history.replaceState({ ...window.history.state, entrySort: value }, "");
  }

  // Its projects, a programme's sections on their own rows, each with its
  // own timeline, the programme left out once any of them is there;
  // undated last in a sort by date.
  const rows = useMemo(() => {
    if (!own) return [];
    const listed = projects.filter(
      (project) => !(project.programme && projects.some((other) => other.partOf === project.id)),
    );
    const finish = (project: ListProject) => Number(finishYear(project)) || Infinity;
    const start = (project: ListProject) =>
      Number(firstDate(project.timeline, "construction")?.slice(0, 4)) || Infinity;
    return listed.sort((a, b) => {
      if (sort === "budget") return (b.budget ?? 0) - (a.budget ?? 0) || a.title.localeCompare(b.title, "nb");
      if (sort === "start") return start(a) - start(b) || finish(a) - finish(b) || a.title.localeCompare(b.title, "nb");
      if (sort === "finish") return finish(a) - finish(b) || a.title.localeCompare(b.title, "nb");
      if (sort === "title") return a.title.localeCompare(b.title, "nb");
      return (
        statusSections.indexOf(a.status) - statusSections.indexOf(b.status) ||
        finish(a) - finish(b) ||
        a.title.localeCompare(b.title, "nb")
      );
    });
  }, [own, projects, sort]);
  const sections = useMemo(
    () => entrySections(sectionKinds(entry), projects, entry.kind === "category" ? entry.category : undefined),
    [entry, projects],
  );
  const drift = useMemo(() => (own ? driftFigures(projects) : undefined), [own, projects]);
  const plansKnown = useMemo(() => all.some((project) => project.plans?.length), [all]);

  // A list of entries as rows, in the order chosen, narrowed by the field
  // (a county or main category kept while any under it matches).
  const listed = useMemo((): ListedEntry[] => {
    const named: ListedEntry[] =
      entry.kind === "developers"
        ? entry.developers.map((item) => ({
            name: item.name,
            href: `/utvikler/${item.slug}`,
            slug: item.slug,
            count: item.count,
            budget: item.budget,
          }))
        : entry.kind === "plans"
          ? entry.plans.map((item) => ({
              name: item.name,
              href: planHref(item.name),
              count: item.count,
              budget: item.budget,
            }))
          : entry.kind === "places" || entry.kind === "categories"
            ? entry.rows
            : [];
    const needle = filter.trim().toLocaleLowerCase("nb");
    const matches = (row: ListedEntry) => row.name.toLocaleLowerCase("nb").includes(needle);
    const narrowed = needle
      ? named.flatMap((row) => {
          const children = row.children?.filter(matches) ?? [];
          return matches(row) || children.length ? [{ ...row, children: matches(row) ? row.children : children }] : [];
        })
      : named;
    // Steder and Kategorier keep their tree's order (most first).
    return entry.kind === "developers" || entry.kind === "plans"
      ? [...narrowed].sort(listOrder[listSort])
      : narrowed;
  }, [entry, filter, listSort]);
  const listTotal =
    entry.kind === "developers"
      ? entry.developers.length
      : entry.kind === "plans"
        ? entry.plans.length
        : entry.kind === "places" || entry.kind === "categories"
          ? entry.rows.reduce((sum, row) => sum + 1 + (row.children?.length ?? 0), 0)
          : 0;
  const filterable = listTotal > filterFrom;

  const icon =
    entry.kind === "developer" ? (
      <DeveloperMark slug={entry.slug} name={entry.title} size="sm" />
    ) : entry.kind === "category" ? (
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-muted text-ink-soft">
        <CategoryIcon category={entry.category} size={18} />
      </span>
    ) : (
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-muted text-ink-soft" aria-hidden="true">
        {entry.kind === "place" || entry.kind === "places" ? (
          <MapPin size={18} />
        ) : entry.kind === "categories" ? (
          <FolderTree size={18} />
        ) : entry.kind === "figures" ? (
          <ChartColumn size={18} />
        ) : entry.kind === "developers" ? (
          <Users size={18} />
        ) : (
          <ScrollText size={18} />
        )}
      </span>
    );

  // The line under the title: what it is, and the way up to what holds it.
  const lead: ReactNode[] = (() => {
    switch (entry.kind) {
      case "developer": {
        const { profile } = entry;
        const line = [profile.fullName !== entry.title && profile.fullName, profile.kind].filter(Boolean);
        return [
          <span key="kind">{line.length ? line.join(" · ") : "Utvikler"}</span>,
          ...(profile.facts?.map((fact) => (
            <span key={fact.label}>
              {fact.label} <span className="text-ink-soft">{fact.value}</span>
            </span>
          )) ?? []),
          ...(profile.website
            ? [
                <a
                  key="website"
                  href={profile.website}
                  target="_blank"
                  rel="noreferrer"
                  className={cx("inline-flex items-center gap-0.5 font-medium text-ink", textLink)}
                >
                  {new URL(profile.website).hostname.replace(/^www\./, "")}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </a>,
              ]
            : []),
        ];
      }
      case "plan":
        return [<span key="kind">{planKindLabel(entry.planKind)}</span>];
      case "place":
        return [
          entry.place.kind === "county" ? (
            <span key="kind">Fylke</span>
          ) : entry.county ? (
            <span key="kind">
              By i{" "}
              <Link href={placeHref(entry.county.name)} className={cx("text-ink-soft", textLink)}>
                {entry.county.name}
              </Link>
            </span>
          ) : (
            <span key="kind">By og fylke</span>
          ),
        ];
      case "category":
        return [
          entry.parent ? (
            <span key="kind">
              Kategori i{" "}
              <Link href={categoryHref(entry.parent)} className={cx("text-ink-soft", textLink)}>
                {entry.parent}
              </Link>
            </span>
          ) : (
            <span key="kind">Kategori</span>
          ),
        ];
      case "places":
        return [<span key="kind">Fylkene og byene, med prosjektene sine</span>];
      case "categories":
        return [<span key="kind">Hva som bygges, kategori for kategori</span>];
      case "developers":
        return [<span key="kind">Hvem som bygger, med prosjektene sine</span>];
      case "plans":
        return [<span key="kind">Hva som finansierer og setter i gang prosjektene</span>];
      case "figures":
        return [<span key="kind">Hva som bygges, og hvordan budsjetter og ferdigår har endret seg</span>];
    }
  })();

  // Lesemodus: the way up, over the lead: the overview, the list it's in,
  // what holds it.
  const trail: { name: string; href: string }[] = [
    { name: "Oversikt", href: mapPath },
    ...(entry.kind === "place"
      ? [{ name: "Steder", href: placesPath }, ...(entry.county ? [{ name: entry.county.name, href: placeHref(entry.county.name) }] : [])]
      : entry.kind === "category"
        ? [{ name: "Kategorier", href: categoriesPath }, ...(entry.parent ? [{ name: entry.parent, href: categoryHref(entry.parent) }] : [])]
        : entry.kind === "developer"
          ? [{ name: "Utviklere", href: developersPath }]
          : entry.kind === "plan"
            ? [{ name: "Planer", href: plansPath }]
            : []),
  ];

  // The lists of entries, at the foot of each: the way on to the others.
  const foot = [
    { href: placesPath, name: "Alle steder" },
    { href: categoriesPath, name: "Alle kategorier" },
    { href: developersPath, name: "Alle utviklere" },
    ...(plansKnown ? [{ href: plansPath, name: "Alle planer" }] : []),
    { href: figuresPath, name: "Tall" },
  ].filter((link) => link.href !== entry.path);

  const listName =
    entry.kind === "developers" ? "utviklere" : entry.kind === "plans" ? "planer" : entry.kind === "places" ? "steder" : "kategorier";
  const isList = entry.kind === "developers" || entry.kind === "plans" || entry.kind === "places" || entry.kind === "categories";
  const sortable = (entry.kind === "developers" || entry.kind === "plans") && listTotal > 1;

  return (
    <section
      className="flex min-h-0 flex-1 flex-col"
      aria-labelledby="entry-title"
      data-entry={entry.kind}
      data-entry-path={entry.path}
    >
      <PanelHeader
        id="entry-title"
        title={entry.title}
        icon={icon}
        headingRef={heading}
        actions={
          !reading &&
          (onSearch || readingMode) && (
            <>
              {onSearch && (
                <PanelHeaderButton onClick={onSearch} aria-label="Søk" data-tooltip="Søk (/)" data-entry-search="">
                  <Search size={20} />
                </PanelHeaderButton>
              )}
              {readingMode && (
                // Lesemodus: the entry across the window; its top bar has
                // the way back.
                <PanelHeaderButton
                  onClick={readingMode.toggle}
                  aria-label={readingLabel(false)}
                  data-tooltip={readingLabel(false)}
                  data-reading-toggle=""
                >
                  <BookOpen size={20} />
                </PanelHeaderButton>
              )}
            </>
          )
        }
      />
      <div
        ref={scroller}
        className={cx(panelScroll, underHeaderGap, "@container")}
        data-drawer-scroll
        data-entry-scroll=""
      >
        {reading && (
          <nav aria-label="Plassering" className="mb-1.5 flex flex-wrap items-center text-xs leading-5 text-muted" data-entry-trail="">
            {trail.map((step, index) => (
              <Fragment key={step.href}>
                {index > 0 && <ChevronRight size={12} className="mx-1 shrink-0" aria-hidden="true" />}
                <Link href={step.href} className={cx("text-ink-soft", textLink)}>
                  {step.name}
                </Link>
              </Fragment>
            ))}
          </nav>
        )}
        {/* What it is and what holds it, then how many projects stand
            where: one quiet paragraph under the title. */}
        <p className="text-sm leading-5 text-pretty text-muted">
          <span data-entry-lead="">
            <Dotted items={lead} />
          </span>
          {own && rows.length > 0 && (
            <>
              <span aria-hidden="true"> · </span>
              <span data-entry-summary="">{projectsSummary(rows)}</span>
            </>
          )}
        </p>

        {drift && drift.length > 0 && <FigurePlate figures={drift} className="mt-5" />}
        {sections.length > 0 && <EntrySections sections={sections} />}

        {own && (
          <section className="mt-8" aria-labelledby="entry-projects-title" data-entry-projects="">
            <ProjectTimelines
              projects={rows}
              label={`Prosjektene til ${entry.title}`}
              head={
                <SectionHead id="entry-projects-title" title={`Prosjekter (${rows.length})`}>
                  {rows.length > 1 && (
                    <ChoiceSelect
                      label="Sorter prosjektene"
                      value={sort}
                      className={cx(sortChoiceFlush, "mr-0")}
                      icon={<ArrowDownUp size={14} />}
                      onChange={(value) => keepSort(setSort, value as Sort)}
                      options={sortOptions}
                    />
                  )}
                </SectionHead>
              }
            />
          </section>
        )}

        {isList && listTotal > 0 && (
          <div className="mt-5" data-entry-list={entry.kind}>
            {(filterable || sortable) && (
              <div className="mb-2 flex items-center gap-3">
                {filterable && (
                  <input
                    type="search"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    placeholder={`Filtrer ${listName}`}
                    aria-label={`Filtrer ${listName}`}
                    className={cx(fieldControl, "min-w-0 flex-1 md:text-sm")}
                    data-entry-filter=""
                  />
                )}
                {sortable && (
                  <ChoiceSelect
                    label={`Sorter ${listName}`}
                    value={listSort}
                    className={cx(sortChoiceFlush, "mr-0 ml-auto")}
                    icon={<ArrowDownUp size={14} />}
                    onChange={(value) => keepSort(setListSort, value as ListSort)}
                    options={listSortOptions}
                  />
                )}
              </div>
            )}
            {entry.kind === "plans" ? (
              planKinds.map(({ kind, label }) => {
                const names = new Set(entry.plans.filter((plan) => plan.kind === kind).map((plan) => plan.name));
                const plans = listed.filter((row) => names.has(row.name));
                if (!plans.length) return null;
                return (
                  <section key={kind} className="mt-4 first:mt-0" aria-labelledby={`plans-${kind}-title`} data-plans-group={label}>
                    <SectionHead id={`plans-${kind}-title`} title={label} />
                    <EntryRows rows={plans} label={label} />
                  </section>
                );
              })
            ) : (
              <div className="border-t border-border">
                <EntryRows
                  rows={listed}
                  label={entry.title}
                  mark={
                    entry.kind === "developers"
                      ? (row) => <DeveloperMark slug={row.slug ?? ""} name={row.name} size="xs" />
                      : entry.kind === "categories"
                        ? (row) => <CategoryIcon category={row.name as Category} size={16} className="shrink-0 text-muted" />
                        : undefined
                  }
                />
              </div>
            )}
            {listed.length === 0 && (
              <p className="mt-4 text-sm text-muted" data-entry-empty="">
                Ingen {listName} passer «{filter.trim()}».
              </p>
            )}
          </div>
        )}

        {isList && listTotal === 0 && (
          <p className="mt-6 text-sm text-pretty text-muted" data-entry-empty="">
            {entry.kind === "plans" ? (
              <>
                Ingen prosjekter nevner en plan ennå. Planene leses fra prosjektenes fakta, og du kan foreslå en på et
                prosjekt. Se{" "}
                <Link href={developersPath} className={cx("text-ink-soft", textLink)}>
                  utviklerne
                </Link>{" "}
                i mellomtiden.
              </>
            ) : (
              `Ingen prosjekter nevner ${entry.kind === "developers" ? "en utvikler" : "et sted"} ennå.`
            )}
          </p>
        )}

        {entry.kind === "figures" && <Figures all={all} now={now} />}

        {foot.length > 0 && (
          <p className={cx("mt-8 text-xs leading-5 text-muted", !own && "border-t border-border pt-4")} data-entry-foot="">
            <InlineLinks links={foot} />
          </p>
        )}
      </div>
    </section>
  );
});

/** Tall: what's being built each year, and how budgets and years have moved, by category and by developer. */
function Figures({ all, now }: { all: ListProject[]; now: number }) {
  const { figures, years, categories, developers } = useMemo(() => {
    const own = all.filter((project) => !project.programme);
    const building = own.filter((project) => project.status === "construction");
    const { budget, year } = driftSummary(all);
    return {
      figures: [
        { label: "Under bygging", value: formatBudget(totalBudget(building)), note: `${building.length} prosjekter` },
        {
          label: "Budsjettendring",
          value: budget.median === undefined ? undefined : percentText(budget.median),
          note: `median av ${budget.moved} endrede, av ${budget.of}`,
        },
        {
          label: "Forsinkelse",
          value: year.median === undefined ? undefined : yearsText(year.median),
          note: `median av ${year.moved} endrede, av ${year.of}`,
        },
      ] satisfies PlateFigure[],
      years: buildingByYear(all, now),
      categories: driftByCategory(all),
      developers: driftByDeveloper(all),
    };
  }, [all, now]);
  return (
    <>
      <FigurePlate figures={figures} className="mt-5" />
      <section className="mt-8" aria-labelledby="per-ar-title" data-figures-section="years">
        <SectionHead id="per-ar-title" title="Under bygging per år" />
        <YearChart bars={years} now={now} />
      </section>
      <section className="mt-8" aria-labelledby="per-kategori-title" data-figures-section="categories">
        <SectionHead id="per-kategori-title" title="Per kategori" />
        <DriftTable rows={categories} label="Kategori" />
      </section>
      <section className="mt-8" aria-labelledby="per-utvikler-title" data-figures-section="developers">
        <SectionHead id="per-utvikler-title" title="Per utvikler" />
        <DriftTable rows={developers} label="Utvikler" />
      </section>
    </>
  );
}
