import Link from "next/link";
import AuthShell from "./auth-shell";
import CollectionList, { type CollectionRow } from "./collection-list";
import { JsonLd } from "./json-ld";
import {
  finishYear,
  formatBudget,
  type Project,
  projectAddedAt,
  projectHref,
  projectPlace,
  statuses,
} from "../lib/data";
import { primaryCategory, statusSections } from "../lib/landing";
import { phaseTrack, trackProgress } from "../lib/phase-track";
import { nowIndex, stepLabels } from "../lib/timeline";
import { textLink } from "../lib/ui";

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
 * Its steps as the project page's timeline draws them, small: each
 * stretch's room, how much of it is passed as of `now`, and the step's
 * name and year under where it begins; a Ferdig at the end under the end.
 */
function timelineOf(project: Project, now: number): CollectionRow["timeline"] {
  const labels = stepLabels(project.timeline);
  const current = nowIndex(project.timeline);
  const steps = project.timeline.map((step, index) => ({
    id: step.id,
    phase: step.phase,
    label: labels[index],
    year: (step.date ?? "").slice(0, 4),
    ...(index === current && { current: true }),
  }));
  const track = phaseTrack(
    project,
    steps.map(({ label, year }) => ({ label, date: year })),
  );
  const stretches = track.open ? steps : steps.slice(0, -1);
  return {
    stretches: stretches.map((step, index) => ({
      ...step,
      weight: track.weights[index],
      minimum: track.minimums[index],
      passed:
        index < current
          ? 1
          : index === current && track.active
            ? trackProgress(track.active, now)
            : 0,
    })),
    end: track.open ? undefined : steps.at(-1),
  };
}

/** What a row needs, and no more: the page sends it to the browser to sort. */
function rowOf(project: Project, now: number): CollectionRow {
  return {
    id: project.id,
    href: projectHref(project.id, project.slug),
    title: project.title,
    place: projectPlace(project),
    category: primaryCategory(project),
    status: project.status,
    year: finishYear(project),
    added: Date.parse(projectAddedAt(project)) || 0,
    budget: project.budget,
    budgetText: project.budget ? formatBudget(project.budget) : undefined,
    excerpt: project.description.split("\n")[0].trim(),
    timeline: timelineOf(project, now),
  };
}

/**
 * Every project's row, its band as of now: worked out on the server
 * (server/pages.tsx), which sends the rows, not the projects, so the
 * browser hydrates with the same moment.
 */
export function collectionRows(projects: Project[]) {
  const now = Date.now();
  return projects.map((project) => rowOf(project, now));
}

/**
 * A place's or a category's page: its projects by where they stand, each a
 * link to its page, sortable, and a way to see them on the map. Server
 * rendered, mostly for visitors arriving from a search engine, who look
 * through the list and open a few.
 */
export default function ProjectCollection({
  title,
  intro,
  mapHref,
  rows,
  groups = [],
  others,
  structuredData,
  showCategory = true,
}: {
  /** In the words people search with: "Byutvikling og infrastruktur i Oslo". */
  title: string;
  intro: string;
  /** The same projects in the explorer. */
  mapHref: string;
  /** Its projects' rows (collectionRows). */
  rows: CollectionRow[];
  /** Narrower pages within this one: a county's cities, a category's subcategories. */
  groups?: { title: string; links: CollectionLink[] }[];
  /** Pages of the same kind, at the end. */
  others: { title: string; links: CollectionLink[] };
  structuredData: unknown;
  /** Each project's category beside its place; a category's page leaves it out. */
  showCategory?: boolean;
}) {
  return (
    <AuthShell wide column="max-w-3xl">
      <JsonLd data={structuredData} />
      <h1 id="collection-title" className="text-display text-balance text-ink">
        {title}
      </h1>
      <p className="mt-3 text-body leading-6 text-pretty text-ink-soft">
        {intro}{" "}
        <Link href={mapHref} className={textLink}>
          Se dem på kartet
        </Link>
        .
      </p>
      {groups.map((group) => (
        <p key={group.title} className="mt-4 text-sm leading-6 text-ink-soft">
          {group.title}: <InlineLinks links={group.links} />
        </p>
      ))}
      <CollectionList title={title} rows={rows} showCategory={showCategory} />
      <p className="mt-10 border-t border-border pt-4 text-xs leading-5 text-muted">
        {others.title}: <InlineLinks links={others.links} />
      </p>
    </AuthShell>
  );
}
