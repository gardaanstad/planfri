"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "./icons";
import {
  datedPhases,
  dateTime,
  finishYear,
  formatBudget,
  projectHref,
  projectPlace,
  type ListProject,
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
import { highlightProject, openProject } from "../lib/project-overlay";
import { cx } from "../lib/cn";
import { keyboardFocused, statusTone } from "../lib/ui";
import { useCommunity } from "./community-provider";
import { openInPlace } from "./project-card";
import { useNow } from "./relative-time";

/** A row that opens another project, washing as list rows do. */
const rowLink = cx(
  "relative block rounded-lg py-2 outline-none",
  "before:absolute before:inset-y-0 before:-inset-x-2 before:-z-1 before:rounded-lg",
  "hover:before:bg-ink/[0.05] pointer-coarse:active:before:bg-ink/[0.05]",
  "focus-visible:before:outline-2 focus-visible:before:outline-focus",
);

/**
 * A row in an outlined card, as `menuItem` in a menu: inset by the card's
 * padding, its wash rounding inside the card's corners. Its reach
 * (`after:`) is stretched over the space between rows by each use.
 */
// Its display and its reach's top and bottom are its users'.
const cardRow = cx(
  "relative rounded-lg px-2.5 py-2 outline-none",
  "after:absolute after:inset-x-0",
  "hover:bg-ink/[0.05] pointer-coarse:active:bg-ink/[0.05]",
  "focus-visible:outline-2 focus-visible:outline-focus",
);

/**
 * Opens the project in the explorer; a modifier key opens its page. Pointed
 * at with a mouse, or focused from the keyboard, it lights up on the map.
 */
function ProjectLink({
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
  const first = datedPhases
    .map((phase) => project.phaseDates?.[phase])
    .find(Boolean)
    ?.slice(0, 4);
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

const year = (time: number) => new Date(time).getUTCFullYear();

/** Round years between two times: a step giving five or so. */
function yearTicks(from: number, to: number) {
  const first = year(from) + 1;
  const last = year(to);
  const step = [1, 2, 5, 10, 20].find((step) => (last - first) / step < 5) ?? 50;
  const ticks: number[] = [];
  for (let at = Math.ceil(first / step) * step; at <= last; at += step)
    ticks.push(at);
  return ticks;
}

/** "Planlegges 2017–2018", "Under bygging siden 2018", "… 2018–2033". */
function spanLabel(name: string, start: number, end: number, running: boolean) {
  if (running) return `${name} siden ${year(start)}`;
  const years =
    year(start) === year(end) ? `${year(start)}` : `${year(start)}–${year(end)}`;
  return `${name} ${years}`;
}

/**
 * When a section is done, beside its status: "ferdig 2027" while it's due,
 * the year alone once it is.
 */
function doneWhen(section: ListProject) {
  const year = finishYear(section);
  if (!year) return "";
  return section.status === "completed" ? year : `ferdig ${year}`;
}

const phaseNames: Record<Status, string> = {
  proposed: "Foreslått",
  planned: "Planlegges",
  construction: "Under bygging",
  completed: "Ferdig",
};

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
  const timelines = sections.map((section) => {
    const { spans, done } = phaseSpans(section, now);
    const finish = finishYear(section);
    // When it's due, if it isn't done yet: a ring where it should finish.
    const due =
      section.status !== "completed" && finish ? dateTime(finish) : undefined;
    return { spans, done, due };
  });
  const times = timelines.flatMap(({ spans, done, due }) => [
    ...spans.flatMap((span) => [span.from, span.to]),
    ...[done, due].filter((time) => time !== undefined),
  ]);
  const charted = times.length > 0;
  const from = Math.min(...times, now);
  // A little room past the last year, so a ring there isn't cut in half.
  const latest = Math.max(...times, now);
  const to = latest + (latest - from) * 0.02;
  const range = to - from || 1;
  const at = (time: number) => `${((time - from) / range) * 100}%`;
  const share = (time: number) => (time - from) / range;
  // Along the bottom: the first and last years at the ends, today where it
  // falls, and round years in between where they have room.
  const todayAt = share(now);
  const showToday = todayAt > 0.1 && todayAt < 0.88;
  const ticks = yearTicks(from, latest).filter((tick) => {
    const place = share(Date.UTC(tick, 0, 1));
    return (
      place > 0.1 &&
      place < 0.88 &&
      tick !== year(latest) &&
      (!showToday || Math.abs(place - todayAt) > 0.12)
    );
  });
  // Today, one dashed line from the first bar down to the axis's "Nå".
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
          className="pointer-events-none absolute bottom-5 z-1 border-l border-dashed border-ink"
          style={{ left: at(now), top: todayTop - 6 }}
          data-programme-today=""
        />
      )}
      <ol className="isolate -my-2" aria-label="Delstrekninger">
        {sections.map((section, index) => {
          const { spans, done, due } = timelines[index];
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
                  <span
                    className="relative mt-1.5 block h-2.5 shadow-[inset_0_0_0_1px_var(--color-ink)]"
                    aria-hidden="true"
                    data-section-bar=""
                  >
                    {spans.flatMap(({ phase, from: start, to: end }) => {
                      const label = spanLabel(
                        phaseNames[phase],
                        start,
                        end,
                        phase === section.status && end === Math.max(now, start),
                      );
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
                          className={cx(
                            "absolute inset-y-0 rounded-none border-x border-surface",
                            // Easier to point at than the bar is tall.
                            "before:absolute before:-inset-y-1.5 before:inset-x-0",
                            statusTone[phase].bar,
                            part.future && "opacity-40",
                          )}
                          style={{
                            left: at(part.start),
                            width: `calc(${at(part.end)} - ${at(part.start)})`,
                          }}
                          data-phase={phase}
                          data-tooltip={label}
                          data-tooltip-follow=""
                        />
                      ));
                    })}
                    {done !== undefined && (
                      <span
                        className={cx(
                          // Done: a line across the bar in its colour.
                          "absolute top-1/2 h-4 w-1 -translate-1/2",
                          statusTone.completed.dot,
                        )}
                        style={{ left: at(done) }}
                        data-phase="completed"
                        data-tooltip={`Ferdigstilt ${year(done)}`}
                      />
                    )}
                    {due !== undefined && (
                      <span
                        // Due: the same line, dashed, as it's still ahead.
                        className="absolute top-1/2 h-4 w-1 -translate-1/2 bg-[repeating-linear-gradient(to_bottom,var(--color-status-completed)_0_3px,transparent_3px_5px)]"
                        style={{ left: at(due) }}
                        data-phase-due=""
                        data-tooltip={`Ferdig ${year(due)}`}
                      />
                    )}
                  </span>
                )}
              </ProjectLink>
            </li>
          );
        })}
      </ol>
      {charted && (
        <div
          // A drawing's scale under the bars: an ink rule, a tick at each
          // year it names, figures in mono.
          className={cx(
            "relative mt-3 h-5 border-t border-ink pt-1.5 font-mono text-2xs leading-4 text-muted tabular-nums",
            "[&>span]:before:absolute [&>span]:before:-top-1.5 [&>span]:before:h-1.25 [&>span]:before:w-px [&>span]:before:bg-ink",
            "[&>span]:before:left-1/2 [&>span:first-child]:before:left-0 [&>span:last-child]:before:right-0 [&>span:last-child]:before:left-auto",
          )}
          aria-hidden="true"
          data-programme-axis=""
        >
          <span className="absolute left-0">{year(from)}</span>
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute -translate-x-1/2"
              style={{ left: at(Date.UTC(tick, 0, 1)) }}
            >
              {tick}
            </span>
          ))}
          {showToday && (
            <span
              className="absolute -translate-x-1/2 font-medium text-ink-soft"
              style={{ left: at(now) }}
            >
              Nå
            </span>
          )}
          {year(latest) !== year(from) && (
            <span className="absolute right-0">{year(latest)}</span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The programme a section belongs to, as one ruled row: "Del 3 av 3 i
 * Ferjefri E39". Pressed, it unfolds the programme, with what its sections
 * add up to, then every section in order, this one marked where it stands
 * and the others opening.
 */
function ProgrammeMembership({
  project,
  programme,
  sections,
}: {
  project: ListProject;
  programme: ListProject;
  sections: ListProject[];
}) {
  const totals = programmeTotals(sections);
  // A programme is only done when all of it is: while any section has no
  // year, it runs from its first start with no end given.
  const last = totals.undated ? undefined : totals.last;
  const span = last
    ? totals.first && totals.first !== last
      ? `${totals.first}–${last}`
      : last
    : totals.first
      ? `Fra ${totals.first}`
      : "";
  const summary = [span, programme.budget ? formatBudget(programme.budget) : ""]
    .filter(Boolean)
    .join(" · ");
  const [open, setOpen] = useState(false);
  const place = sections.findIndex((section) => section.id === project.id);
  const listId = `programme-membership-${project.id}`;
  return (
    <section
      className="mt-5 border-b border-border"
      aria-label={`Del av ${programme.title}`}
      data-programme-membership=""
    >
      <button
        type="button"
        className={cx(
          "flex min-h-11 w-full items-center gap-2 border-t border-border text-left text-ui text-muted",
          "hover:text-ink [&>svg]:shrink-0 [&>svg]:text-muted aria-expanded:[&>svg]:rotate-180",
        )}
        aria-expanded={open}
        aria-controls={listId}
        data-programme-toggle=""
        onClick={() => setOpen(!open)}
      >
        <span className="min-w-0 flex-1">
          <span className="tabular-nums">
            {place >= 0 ? `Del ${place + 1} av ${sections.length} i ` : "Del av "}
          </span>
          <span className="font-medium text-ink">{programme.title}</span>
        </span>
        <ChevronDownIcon size={16} aria-hidden="true" />
      </button>
      <div id={listId} hidden={!open} className="-mx-2.5 pb-2">
      <div data-part-of="">
        <ProjectLink
          project={programme}
          className={cx(cardRow, "flex items-center gap-3 after:top-0 after:-bottom-1.75")}
          data-project-link={programme.id}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-item text-ink">{programme.title}</span>
            <span className="mt-0.5 block text-xs leading-4.5 text-muted tabular-nums">
              {summary}
            </span>
          </span>
          <ChevronRightIcon size={18} aria-hidden="true" className="shrink-0 text-muted" />
        </ProjectLink>
      </div>
      <ol
        className="flex flex-col gap-1"
        aria-label={`Delstrekninger i ${programme.title}`}
        data-sibling-sections=""
      >
        {sections.map((section, index) => {
          const current = section.id === project.id;
          const years = yearSpan(section);
          const body = (
            <span className="flex items-start gap-3">
              <span
                className={cx(
                  "w-4 shrink-0 text-right text-xs leading-5 tabular-nums",
                  current ? "font-medium text-ink" : "text-muted",
                )}
                aria-hidden="true"
              >
                {index + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-ui leading-snug font-medium text-ink">
                  {section.title}
                </span>
                <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs leading-4.5 text-muted">
                  <i
                    className={statusTone[section.status].mark}
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {[statuses[section.status].label, years].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </span>
            </span>
          );
          // Each row's reach takes in half the gap on either side (the
          // whole of it beside this project's row, which opens nothing),
          // and the first row's the space below the hairline.
          const before = sections[index - 1]?.id;
          const after = sections[index + 1]?.id;
          const reach = cx(
            index === 0
              ? "after:-top-1.5"
              : before === project.id
                ? "after:-top-1"
                : "after:-top-0.5",
            !after
              ? "after:bottom-0"
              : after === project.id
                ? "after:-bottom-1"
                : "after:-bottom-0.5",
          );
          return (
            <li key={section.id}>
              {current ? (
                <div
                  className="rounded-lg bg-ink/[0.1] px-2.5 py-2"
                  aria-current="page"
                >
                  {body}
                </div>
              ) : (
                <ProjectLink
                  project={section}
                  className={cx(cardRow, "block", reach)}
                  data-project-link={section.id}
                >
                  {body}
                </ProjectLink>
              )}
            </li>
          );
        })}
      </ol>
      </div>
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
  const siblings = programme ? sectionsOf(programme, projects) : [];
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
        <ProgrammeMembership project={project} programme={programme} sections={siblings} />
      )}
      <LinkList title="Henger sammen med" projects={related} data-related-projects="" />
    </div>
  );
}
