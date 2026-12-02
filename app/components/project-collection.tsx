import Link from "next/link";
import type { ReactNode } from "react";
import AuthShell from "./auth-shell";
import { JsonLd } from "./json-ld";
import {
  finishYear,
  formatBudget,
  type Project,
  projectHref,
  projectPlace,
  type Status,
  statuses,
} from "../lib/data";
import { primaryCategory } from "../lib/landing";
import { Map as MapIcon } from "lucide-react";
import { cn } from "../lib/cn";
import { pillButton, statusTone, textLink } from "../lib/ui";

/** Building first, then what's next, then ideas; what's done last. */
const statusSections: Status[] = ["construction", "planned", "proposed", "completed"];

/** "12 prosjekter: 3 under bygging, 5 planlagt og 4 foreslått." */
export function collectionSummary(projects: Project[]) {
  const counts = statusSections
    .map((status) => {
      const count = projects.filter((project) => project.status === status).length;
      return count ? `${count} ${statuses[status].label.toLocaleLowerCase("nb")}` : "";
    })
    .filter(Boolean);
  const list =
    counts.length > 1
      ? `${counts.slice(0, -1).join(", ")} og ${counts.at(-1)}`
      : counts[0];
  return `${projects.length} ${projects.length === 1 ? "prosjekt" : "prosjekter"}: ${list}.`;
}

export type CollectionLink = { name: string; href: string; count?: number };

function InlineLinks({ links }: { links: CollectionLink[] }) {
  return (
    <span>
      {links.map((link, index) => (
        <span key={link.href}>
          {index > 0 && ", "}
          <Link href={link.href} className={textLink}>
            {link.name}
          </Link>
          {link.count !== undefined && <span className="text-muted"> ({link.count})</span>}
        </span>
      ))}
    </span>
  );
}

/**
 * A place's or a category's page: its projects by where they stand, each a
 * link to its page, and a way to see them on the map. Plain and server
 * rendered, mostly for search engines and visitors arriving from them.
 */
export default function ProjectCollection({
  kicker,
  title,
  intro,
  mapHref,
  projects,
  groups = [],
  others,
  structuredData,
  showCategory = true,
}: {
  /** Above the title: what kind of page, or the place it's in. */
  kicker: ReactNode;
  title: string;
  intro: string;
  /** The same projects in the explorer. */
  mapHref: string;
  projects: Project[];
  /** Narrower pages within this one: a county's cities, a category's subcategories. */
  groups?: { title: string; links: CollectionLink[] }[];
  /** Pages of the same kind, at the end. */
  others: { title: string; links: CollectionLink[] };
  structuredData: unknown;
  /** Each project's category beside its place; a category's page leaves it out. */
  showCategory?: boolean;
}) {
  return (
    <AuthShell wide>
      <JsonLd data={structuredData} />
      <p className="text-label text-muted">{kicker}</p>
      <h1 className="mt-2 text-display text-balance text-ink">{title}</h1>
      <p className="mt-3 text-body leading-6 text-pretty text-ink-soft">{intro}</p>
      <Link href={mapHref} className={cn(pillButton, "mt-5")}>
        <MapIcon size={16} aria-hidden="true" />
        Se på kartet
      </Link>
      {groups.map((group) => (
        <p key={group.title} className="mt-5 text-sm leading-6 text-ink-soft">
          {group.title}: <InlineLinks links={group.links} />
        </p>
      ))}
      {statusSections.map((status) => {
        const shown = projects.filter((project) => project.status === status);
        if (!shown.length) return null;
        return (
          <section key={status} className="mt-9" aria-labelledby={`status-${status}`}>
            {/* Named as the list's rows name a status: its mark, then the count. */}
            <h2
              id={`status-${status}`}
              className="flex items-center gap-2.5 border-b border-ink pb-2.5 text-heading text-ink"
            >
              <i className={cn(statusTone[status].mark, "size-3")} aria-hidden="true" />
              {statuses[status].label}
              <span className="ml-auto font-mono text-sm font-normal text-muted tabular-nums">
                {shown.length}
              </span>
            </h2>
            <ul>
              {shown.map((project) => {
                const year = finishYear(project);
                const facts = [
                  showCategory && primaryCategory(project),
                  project.budget && formatBudget(project.budget),
                ].filter(Boolean);
                return (
                  <li key={project.id} className="border-b border-border">
                    {/* A list row's wash, bleeding past the text. */}
                    <Link
                      href={projectHref(project.id, project.slug)}
                      className="group -mx-3 block px-3 py-3.5 hover:bg-ink/[0.05] max-md:-mx-2 max-md:px-2 dark:hover:bg-surface-muted/65"
                    >
                      <span className="block text-xs leading-4 text-muted">
                        {projectPlace(project)}
                      </span>
                      <span className="mt-1 block text-item text-pretty text-ink decoration-1 underline-offset-3 group-hover:underline">
                        {project.title}
                      </span>
                      {(facts.length > 0 || year) && (
                        <span className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs leading-4 text-muted">
                          {facts.map((fact, index) => (
                            <span key={index} className="flex items-center gap-x-2">
                              {index > 0 && <span aria-hidden="true">·</span>}
                              {fact}
                            </span>
                          ))}
                          {year && (
                            <span className="flex items-center gap-x-2">
                              {facts.length > 0 && <span aria-hidden="true">·</span>}
                              <span>
                                ferdig <span className="font-mono tabular-nums">{year}</span>
                              </span>
                            </span>
                          )}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <p className="mt-10 border-t border-ink pt-4 text-xs leading-5 text-muted">
        {others.title}: <InlineLinks links={others.links} />
      </p>
    </AuthShell>
  );
}
