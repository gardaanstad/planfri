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
import { textLink } from "../lib/ui";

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
      <p className="text-sm text-muted">{kicker}</p>
      <h1 className="mt-1 text-display text-ink">{title}</h1>
      <p className="mt-2 text-body leading-6 text-ink-soft">{intro}</p>
      <p className="mt-3 text-sm">
        <Link href={mapHref} className={textLink}>
          Se på kartet
        </Link>
      </p>
      {groups.map((group) => (
        <p key={group.title} className="mt-4 text-sm leading-6 text-ink-soft">
          {group.title}: <InlineLinks links={group.links} />
        </p>
      ))}
      {statusSections.map((status) => {
        const shown = projects.filter((project) => project.status === status);
        if (!shown.length) return null;
        return (
          <section key={status} className="mt-7">
            <h2 className="text-heading text-ink">
              {statuses[status].label}{" "}
              <span className="font-normal text-muted">{shown.length}</span>
            </h2>
            <ul className="mt-2 space-y-3">
              {shown.map((project) => (
                <li key={project.id}>
                  <Link
                    href={projectHref(project.id, project.slug)}
                    className={`${textLink} text-item text-ink`}
                  >
                    {project.title}
                  </Link>
                  <p className="text-sm leading-5 text-muted">
                    {[
                      projectPlace(project),
                      showCategory && primaryCategory(project),
                      finishYear(project) && `ferdig ${finishYear(project)}`,
                      project.budget && formatBudget(project.budget),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <p className="mt-8 border-t border-border pt-4 text-xs leading-5 text-muted">
        {others.title}: <InlineLinks links={others.links} />
      </p>
    </AuthShell>
  );
}
