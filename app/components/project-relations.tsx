"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import {
  finishYear,
  projectHref,
  projectPlace,
  type ListProject,
  statuses,
} from "../lib/data";
import { standingLabel } from "../lib/timeline";
import { programmeOf, relatedOf, sectionsOf } from "../lib/programmes";
import { highlightProject, openProject } from "../lib/project-overlay";
import { cx } from "../lib/cn";
import { keyboardFocused, rowWashTight, statusTone } from "../lib/ui";
import { useCommunity } from "./community-provider";
import { openInPlace } from "./project-card";
import { useNow } from "./relative-time";
import { barTimeline, doneWhen, PhaseBar, TimeAxis, timeScale } from "./phase-bars";

/** A row that opens another project, washing as list rows do. */
export const rowLink = cx(rowWashTight, "block rounded-lg py-2");

/**
 * Opens the project in the explorer; a modifier key opens its page. Pointed
 * at with a mouse, or focused from the keyboard, it lights up on the map.
 */
export function ProjectLink({
  project,
  className,
  children,
  ...props
}: {
  project: ListProject;
  className?: string;
  children: React.ReactNode;
} & Omit<React.ComponentProps<"a">, "href" | "onClick">) {
  const hovering = useRef(false);
  const hover = (on: boolean) => {
    if (hovering.current === on) return;
    hovering.current = on;
    highlightProject(project.id, on);
  };
  // Gone while pointed at, as when it opens: the map lets go of it too.
  useEffect(
    () => () => {
      if (hovering.current) highlightProject(project.id, false);
    },
    [project.id],
  );
  return (
    <a
      {...props}
      href={projectHref(project.id, project.slug)}
      className={className}
      onClick={(event) => openInPlace(event, () => openProject(project.id))}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") hover(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") hover(false);
      }}
      onFocus={(event) => {
        if (keyboardFocused(event.currentTarget)) hover(true);
      }}
      onBlur={() => hover(false)}
    >
      {children}
    </a>
  );
}

/** When a section's work runs, in years: "2019–2025", "fra 2021", "ferdig 2030". */
function yearSpan(project: ListProject) {
  const first = project.timeline
    .find((step) => step.date && step.phase !== "completed")
    ?.date?.slice(0, 4);
  const last = finishYear(project);
  if (first && last) return first === last ? last : `${first}–${last}`;
  if (first) return `fra ${first}`;
  return last ? `ferdig ${last}` : "";
}

/** A project in a list of others: its status, title and where. */
function ProjectRow({ project }: { project: ListProject }) {
  const years = yearSpan(project);
  return (
    <li>
      <ProjectLink project={project} className={rowLink} data-project-link={project.id}>
        <span className="block text-ui leading-snug font-medium text-ink">
          {project.title}
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs leading-4.5 text-muted">
          <i
            className={statusTone[project.status].mark}
            aria-hidden="true"
          />
          <span className="truncate">
            {[standingLabel(project), years, projectPlace(project)]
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
}: { title: string; projects: ListProject[] } & React.ComponentProps<"section">) {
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

/**
 * A programme's sections in order, each with when its phases run as bars
 * along one time axis (a small Gantt chart): in a programme's page, where
 * a project has its phase timeline. Each opens its section.
 */
export function ProgrammeSections({
  programme,
  sections,
  className,
}: {
  programme: ListProject;
  sections: ListProject[];
  className?: string;
}) {
  // Until the reader's clock is known (the server's render, hydration),
  // the programme's last change stands in for today.
  const now = useNow() ?? Date.parse(programme.updated);
  const timelines = sections.map((section) => barTimeline(section, now));
  // Held to twenty years back and fifteen ahead, as entries' timelines
  // are: one section proposed in the 1800s doesn't squeeze the rest into a
  // sliver at the end.
  const scale = timeScale(timelines, now, { before: 20, after: 15 });
  const { charted, at } = scale;
  // Today, one line from the first bar down to the axis's "Nå".
  const chart = useRef<HTMLDivElement>(null);
  const [todayTop, setTodayTop] = useState<number>();
  useLayoutEffect(() => {
    const box = chart.current;
    if (!box || !charted) return;
    const measure = () => {
      const bar = box.querySelector("[data-section-bar]");
      if (bar)
        setTodayTop(
          bar.getBoundingClientRect().top - box.getBoundingClientRect().top,
        );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [charted]);
  return (
    <div
      ref={chart}
      className={cx("relative isolate", className)}
      data-programme-sections=""
      data-phase-strip=""
    >
      {charted && todayTop !== undefined && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-5 z-1 w-px -translate-x-1/2 bg-ink/35"
          style={{ left: at(now), top: todayTop - 4 }}
          data-programme-today=""
        />
      )}
      <ol className="isolate -my-2" aria-label="Delstrekninger">
        {sections.map((section, index) => {
          const when = doneWhen(section);
          return (
            <li key={section.id}>
              <ProjectLink
                project={section}
                className={rowLink}
                data-project-link={section.id}
                aria-label={[section.title, statuses[section.status].label, when]
                  .filter(Boolean)
                  .join(", ")}
              >
                <span className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1 text-ui leading-snug font-medium text-ink">
                    {section.title}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 text-xs leading-4.5 whitespace-nowrap text-muted tabular-nums">
                    <i
                      className={statusTone[section.status].mark}
                      aria-hidden="true"
                    />
                    {[statuses[section.status].label, when].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {charted && (
                  <PhaseBar timeline={timelines[index]} scale={scale} now={now} className="mt-1.5" />
                )}
              </ProjectLink>
            </li>
          );
        })}
      </ol>
      {charted && <TimeAxis scale={scale} now={now} className="mt-3" data-programme-axis="" />}
    </div>
  );
}

/**
 * The programme a section belongs to, as one ruled row: "Dette prosjektet er
 * en del av Ferjefri E39". Pressed, it opens the programme.
 */
function ProgrammeMembership({ programme }: { programme: ListProject }) {
  return (
    <section
      className="mt-5 border-y border-border py-1.5"
      aria-label={`Del av ${programme.title}`}
      data-programme-membership=""
      data-part-of=""
    >
      <ProjectLink
        project={programme}
        className={cx(
          rowLink,
          "flex min-h-11 items-center gap-2 text-ui text-muted",
          "hover:text-ink [&>svg]:shrink-0 [&>svg]:text-muted",
        )}
        data-project-link={programme.id}
      >
        <span className="min-w-0 flex-1">
          Dette prosjektet er en del av{" "}
          <span className="font-medium text-ink">{programme.title}</span>
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </ProjectLink>
    </section>
  );
}

/**
 * How the project hangs together with others: a programme's lack of
 * sections, a section's siblings, and projects linked as related either way round.
 */
export default function ProjectRelations({ project }: { project: ListProject }) {
  const { projects } = useCommunity();
  const sections = sectionsOf(project, projects);
  const programme = programmeOf(project, projects);
  const related = relatedOf(project, projects);
  if (!project.programme && !programme && !related.length) return null;
  return (
    <div data-project-relations="">
      {/* A programme's sections stand under its title; see `ProjectMeta`. */}
      {project.programme && !sections.length && (
        <p className="mt-6 text-ui text-muted">
          Ingen delstrekninger ennå. Rediger programmet for å legge dem til.
        </p>
      )}
      {programme && (
        <ProgrammeMembership programme={programme} />
      )}
      <LinkList title="Henger sammen med" projects={related} data-related-projects="" />
    </div>
  );
}
