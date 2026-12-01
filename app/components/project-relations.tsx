"use client";
import type { CSSProperties } from "react";
import { Layers } from "lucide-react";
import {
  datedPhases,
  finishYear,
  formatBudget,
  projectHref,
  projectPlace,
  type Project,
  type Status,
  statuses,
} from "../lib/data";
import {
  phaseSpans,
  programmeOf,
  programmeTotals,
  relatedOf,
  sectionsOf,
} from "../lib/programmes";
import { openProject } from "../lib/project-overlay";
import { cn } from "../lib/cn";
import { statusTone } from "../lib/ui";
import { useCommunity } from "./community-provider";
import { openInPlace } from "./project-card";
import { useNow } from "./relative-time";

/** A link within reading text, its line quiet until pointed at. */
const inlineLink =
  "text-ink underline decoration-border-strong decoration-1 underline-offset-3 transition-[text-decoration-color] duration-150 hover:decoration-current";

/** A row that opens another project, washing as list rows do. */
const rowLink = cn(
  "relative block rounded-lg py-2 outline-none",
  "before:absolute before:inset-y-0 before:-inset-x-2.5 before:-z-1 before:rounded-lg",
  "hover:before:bg-ink/[0.05] pointer-coarse:active:before:bg-ink/[0.05]",
  "focus-visible:before:outline-2 focus-visible:before:outline-focus",
);

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** Opens the project in the explorer; a modifier key opens its page. */
function ProjectLink({
  project,
  className,
  children,
  ...props
}: {
  project: Project;
  className?: string;
  children: React.ReactNode;
} & Omit<React.ComponentProps<"a">, "href" | "onClick">) {
  return (
    <a
      {...props}
      href={projectHref(project.id)}
      className={className}
      onClick={(event) => openInPlace(event, () => openProject(project.id))}
    >
      {children}
    </a>
  );
}

/** When a section's work runs, in years: "2019–2025", "fra 2021", "ferdig 2030". */
function yearSpan(project: Project) {
  const first = datedPhases
    .map((phase) => project.phaseDates?.[phase])
    .find(Boolean)
    ?.slice(0, 4);
  const last = finishYear(project);
  if (first && last) return first === last ? last : `${first}–${last}`;
  if (first) return `fra ${first}`;
  return last ? `ferdig ${last}` : "";
}

/** "Del av <programme>", under a section's title. */
export function PartOf({ project }: { project: Project }) {
  const { projects } = useCommunity();
  const programme = programmeOf(project, projects);
  if (!programme) return null;
  return (
    <p
      className="mb-1.5 flex items-center gap-1.5 text-ui leading-normal text-muted max-md:text-xs"
      data-part-of=""
    >
      <Layers size={14} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0">
        Del av{" "}
        <ProjectLink project={programme} className={inlineLink}>
          {programme.title}
        </ProjectLink>
      </span>
    </p>
  );
}

/** A project in a list of others: its status, title and where. */
function ProjectRow({ project }: { project: Project }) {
  const years = yearSpan(project);
  return (
    <li>
      <ProjectLink project={project} className={rowLink} data-project-link={project.id}>
        <span className="block text-ui leading-snug font-medium text-ink">
          {project.title}
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs leading-4.5 text-muted">
          <i
            className={cn("size-2 shrink-0 rounded-full", statusTone[project.status].dot)}
            aria-hidden="true"
          />
          <span className="truncate">
            {[statuses[project.status].label, years, projectPlace(project)]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </ProjectLink>
    </li>
  );
}

function LinkList({
  title,
  projects,
  ...props
}: { title: string; projects: Project[] } & React.ComponentProps<"section">) {
  if (!projects.length) return null;
  return (
    <section className="mt-6" aria-label={title} {...props}>
      <h2 className="text-item">{title}</h2>
      <ul className="isolate mt-1">
        {projects.map((project) => (
          <ProjectRow key={project.id} project={project} />
        ))}
      </ul>
    </section>
  );
}

const year = (time: number) => new Date(time).getUTCFullYear();

/** Year ticks along the axis: a round step, five ticks at most. */
function yearTicks(from: number, to: number) {
  const first = year(from) + 1;
  const last = year(to);
  const step = [1, 2, 5, 10, 20].find((step) => (last - first) / step < 5) ?? 50;
  const ticks: number[] = [];
  for (let at = Math.ceil(first / step) * step; at <= last; at += step)
    ticks.push(at);
  return ticks;
}

const phaseNames: Record<Status, string> = {
  proposed: "Foreslått",
  planned: "Planlegges",
  construction: "Under bygging",
  completed: "Ferdig",
};

/**
 * A programme's sections in order, each with when its phases run as bars
 * along one time axis (a small Gantt chart), what they add up to, and the
 * span from the first start to the last done. Each opens its section.
 */
function ProgrammeSections({
  programme,
  sections,
}: {
  programme: Project;
  sections: Project[];
}) {
  // Until the reader's clock is known (the server's render, hydration),
  // the programme's last change stands in for today.
  const now = useNow() ?? Date.parse(programme.updated);
  const totals = programmeTotals(sections);
  const timelines = sections.map((section) => phaseSpans(section, now));
  const times = timelines.flatMap(({ spans, done }) => [
    ...spans.flatMap((span) => [span.from, span.to]),
    ...(done === undefined ? [] : [done]),
  ]);
  const charted = times.length > 0;
  const from = Math.min(...times, now);
  const to = Math.max(...times, now);
  const range = to - from || 1;
  const at = (time: number) => `${((time - from) / range) * 100}%`;
  const phasesShown = new Set(
    timelines.flatMap(({ spans, done }) => [
      ...spans.map((span) => span.phase),
      ...(done === undefined ? [] : ["completed" as const]),
    ]),
  );
  const ahead = timelines.some(({ spans }) => spans.some((span) => span.to > now));
  const span =
    totals.first && totals.last
      ? `${totals.first}–${totals.last}`
      : totals.first
        ? `Fra ${totals.first}`
        : totals.last
          ? `Til ${totals.last}`
          : "–";
  return (
    <section
      className="mt-6"
      aria-labelledby={`sections-${programme.id}`}
      data-programme-sections=""
    >
      <h2 id={`sections-${programme.id}`} className="text-item">
        {plural(sections.length, "delstrekning", "delstrekninger")}
      </h2>
      <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-surface-subtle px-3.5 py-3">
        <div data-programme-budget="">
          <dt className="text-xs text-muted">Samlet budsjett</dt>
          <dd className="text-body font-medium text-ink tabular-nums">
            {totals.budget ? formatBudget(totals.budget) : "Ikke oppgitt"}
          </dd>
          {totals.unbudgeted > 0 && totals.budget > 0 && (
            <dd className="text-xs text-muted">
              {totals.unbudgeted === sections.length
                ? "Ingen har budsjett"
                : `${plural(totals.unbudgeted, "delstrekning", "delstrekninger")} uten budsjett`}
            </dd>
          )}
        </div>
        <div data-programme-span="">
          <dt className="text-xs text-muted">Fra start til ferdig</dt>
          <dd className="text-body font-medium text-ink tabular-nums">{span}</dd>
          {totals.undated > 0 && totals.last && (
            <dd className="text-xs text-muted">
              {plural(totals.undated, "delstrekning", "delstrekninger")} uten ferdigår
            </dd>
          )}
        </div>
      </dl>
      <ol className="isolate mt-3" aria-label="Delstrekninger">
        {sections.map((section, index) => {
          const { spans, done } = timelines[index];
          const years = yearSpan(section);
          return (
            <li key={section.id}>
              <ProjectLink
                project={section}
                className={rowLink}
                data-project-link={section.id}
                aria-label={[section.title, statuses[section.status].label, years]
                  .filter(Boolean)
                  .join(", ")}
              >
                <span className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1 text-ui leading-snug font-medium text-ink">
                    {section.title}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 text-xs leading-4.5 whitespace-nowrap text-muted tabular-nums">
                    <i
                      className={cn("size-2 shrink-0 rounded-full", statusTone[section.status].dot)}
                      aria-hidden="true"
                    />
                    {statuses[section.status].label}
                    {years && <span>· {years}</span>}
                  </span>
                </span>
                {charted && (
                  <span
                    className="relative mt-1.5 block h-2 rounded-full bg-ink/[0.05]"
                    aria-hidden="true"
                  >
                    {spans.flatMap(({ phase, from: start, to: end }) => {
                      // What lies ahead is lighter than what has been.
                      const parts =
                        start < now && end > now
                          ? [
                              { start, end: now, future: false },
                              { start: now, end, future: true },
                            ]
                          : [{ start, end, future: start >= now }];
                      return parts.map((part) => (
                        <span
                          key={`${phase}-${part.start}`}
                          className={cn(
                            "absolute inset-y-0 rounded-[3px] border-x border-surface",
                            statusTone[phase].dot,
                            part.future && "opacity-40",
                          )}
                          style={{
                            left: at(part.start),
                            width: `calc(${at(part.end)} - ${at(part.start)})`,
                          }}
                          data-phase={phase}
                        />
                      ));
                    })}
                    {done !== undefined && (
                      <span
                        className={cn(
                          "absolute top-1/2 size-2.5 -translate-1/2 rounded-full ring-2 ring-surface",
                          statusTone.completed.dot,
                        )}
                        style={{ left: at(done) }}
                        data-phase="completed"
                      />
                    )}
                    <span
                      className="absolute -inset-y-1 w-px bg-ink/35"
                      style={{ left: at(now) } as CSSProperties}
                    />
                  </span>
                )}
              </ProjectLink>
            </li>
          );
        })}
      </ol>
      {charted && (
        <div aria-hidden="true">
          <div className="relative mt-1 h-4 text-2xs leading-4 text-muted tabular-nums">
            {yearTicks(from, to).map((tick) => (
              <span
                key={tick}
                className="absolute -translate-x-1/2"
                style={{ left: at(Date.UTC(tick, 0, 1)) }}
              >
                {tick}
              </span>
            ))}
          </div>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            {(Object.keys(phaseNames) as Status[])
              .filter((phase) => phasesShown.has(phase))
              .map((phase) => (
                <span key={phase} className="inline-flex items-center gap-1.5">
                  <i className={cn("size-2 rounded-full", statusTone[phase].dot)} />
                  {phaseNames[phase]}
                </span>
              ))}
            <span className="inline-flex items-center gap-1.5">
              <i className="h-2.5 w-px bg-ink/35" />I dag
            </span>
            {ahead && <span>Lysere: planlagt fram i tid</span>}
          </p>
        </div>
      )}
    </section>
  );
}

/**
 * How the project hangs together with others: a programme's sections, a
 * section's siblings, and projects linked as related either way round.
 */
export default function ProjectRelations({ project }: { project: Project }) {
  const { projects } = useCommunity();
  const sections = sectionsOf(project, projects);
  const programme = programmeOf(project, projects);
  const siblings = programme
    ? sectionsOf(programme, projects).filter((section) => section.id !== project.id)
    : [];
  const related = relatedOf(project, projects);
  if (!project.programme && !siblings.length && !related.length) return null;
  return (
    <div data-project-relations="">
      {project.programme &&
        (sections.length ? (
          <ProgrammeSections programme={project} sections={sections} />
        ) : (
          <p className="mt-6 text-ui text-muted">
            Ingen delstrekninger ennå. Rediger programmet for å legge dem til.
          </p>
        ))}
      {programme && (
        <LinkList
          title={`Andre delstrekninger i ${programme.title}`}
          projects={siblings}
          data-sibling-sections=""
        />
      )}
      <LinkList title="Henger sammen med" projects={related} data-related-projects="" />
    </div>
  );
}
