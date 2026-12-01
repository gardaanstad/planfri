"use client";
import { type CSSProperties, useEffect, useRef } from "react";
import { ChevronRight } from "lucide-react";
import {
  datedPhases,
  dateTime,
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
import { highlightProject, openProject } from "../lib/project-overlay";
import { cn } from "../lib/cn";
import { keyboardFocused, menuSeparator, statusTone } from "../lib/ui";
import { useCommunity } from "./community-provider";
import { openInPlace } from "./project-card";
import { useNow } from "./relative-time";

/** A row that opens another project, washing as list rows do. */
const rowLink = cn(
  "relative block rounded-lg py-2 outline-none",
  "before:absolute before:inset-y-0 before:-inset-x-2.5 before:-z-1 before:rounded-lg",
  "hover:before:bg-ink/[0.05] pointer-coarse:active:before:bg-ink/[0.05]",
  "focus-visible:before:outline-2 focus-visible:before:outline-focus",
);

/**
 * A row in an outlined card, as `menuItem` in a menu: inset by the card's
 * padding, its wash rounding inside the card's corners. Its reach
 * (`after:`) is stretched over the space between rows by each use.
 */
const cardRow = cn(
  "relative block rounded-lg px-2.5 py-2 outline-none",
  "after:absolute after:inset-x-0 after:top-0 after:bottom-0",
  "hover:bg-ink/[0.05] pointer-coarse:active:bg-ink/[0.05]",
  "focus-visible:outline-2 focus-visible:outline-focus",
);

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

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
  project: Project;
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
      href={projectHref(project.id)}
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

/** "Planlegges 2017–2018", "Under bygging siden 2018", "… 2018–2033 (ventet)". */
function spanLabel(name: string, start: number, end: number, now: number, running: boolean) {
  if (running) return `${name} siden ${year(start)}`;
  const years =
    year(start) === year(end) ? `${year(start)}` : `${year(start)}–${year(end)}`;
  return `${name} ${years}${end > now ? " (ventet)" : ""}`;
}

/**
 * When a section is done, beside its status: "ferdig 2027" while it's due,
 * the year alone once it is.
 */
function doneWhen(section: Project) {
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
  // With sections undated, the last year given isn't when it's all done.
  const openEnded = totals.undated > 0;
  const span =
    totals.first && totals.last && !openEnded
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
          {openEnded && (
            <dd className="text-xs text-muted">
              {totals.undated === sections.length
                ? "Ingen har ferdigår"
                : `${plural(totals.undated, "delstrekning", "delstrekninger")} uten ferdigår${
                    totals.last ? `, resten ferdig innen ${totals.last}` : ""
                  }`}
            </dd>
          )}
        </div>
      </dl>
      <ol className="isolate mt-3" aria-label="Delstrekninger">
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
                      className={cn("size-2 shrink-0 rounded-full", statusTone[section.status].dot)}
                      aria-hidden="true"
                    />
                    {[statuses[section.status].label, when].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {charted && (
                  <span
                    className="relative mt-1.5 block h-2 rounded-full bg-ink/[0.05]"
                    aria-hidden="true"
                  >
                    {spans.flatMap(({ phase, from: start, to: end }) => {
                      const label = spanLabel(
                        phaseNames[phase],
                        start,
                        end,
                        now,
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
                          className={cn(
                            "absolute inset-y-0 rounded-[3px] border-x border-surface",
                            // Easier to point at than the bar is tall.
                            "before:absolute before:-inset-y-1.5 before:inset-x-0",
                            statusTone[phase].dot,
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
                        className={cn(
                          "absolute top-1/2 size-2.5 -translate-1/2 rounded-full ring-2 ring-surface",
                          statusTone.completed.dot,
                        )}
                        style={{ left: at(done) }}
                        data-phase="completed"
                        data-tooltip={`Ferdigstilt ${year(done)}`}
                      />
                    )}
                    {due !== undefined && (
                      <span
                        className="absolute top-1/2 size-2.5 -translate-1/2 rounded-full border-2 border-status-completed bg-surface"
                        style={{ left: at(due) }}
                        data-phase-due=""
                        data-tooltip={`Ventet ferdig ${year(due)}`}
                      />
                    )}
                    <span
                      className="pointer-events-none absolute -inset-y-1 w-px bg-ink/35"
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
        <div
          className="relative mt-1 h-4 text-2xs leading-4 text-muted tabular-nums"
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
              I dag
            </span>
          )}
          {year(latest) !== year(from) && (
            <span className="absolute right-0">{year(latest)}</span>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The programme a section belongs to, as a card of its own: the programme
 * at its head, with what its sections add up to, then every section in
 * order, this one marked where it stands and the others opening.
 */
function ProgrammeMembership({
  project,
  programme,
  sections,
}: {
  project: Project;
  programme: Project;
  sections: Project[];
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
  return (
    <section
      className="mt-6 rounded-xl border border-border p-1.5"
      aria-label={`Del av ${programme.title}`}
      data-programme-membership=""
    >
      <div data-part-of="">
        <ProjectLink
          project={programme}
          className={cn(cardRow, "flex items-center gap-3 after:-bottom-1.75")}
          data-project-link={programme.id}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-item text-ink">{programme.title}</span>
            <span className="mt-0.5 block text-xs leading-4.5 text-muted tabular-nums">
              {summary}
            </span>
          </span>
          <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-muted" />
        </ProjectLink>
      </div>
      <div className={menuSeparator} aria-hidden="true" />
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
                className={cn(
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
                    className={cn("size-2 shrink-0 rounded-full", statusTone[section.status].dot)}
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
          const reach = cn(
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
                  className={cn(cardRow, reach)}
                  data-project-link={section.id}
                >
                  {body}
                </ProjectLink>
              )}
            </li>
          );
        })}
      </ol>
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
  const siblings = programme ? sectionsOf(programme, projects) : [];
  const related = relatedOf(project, projects);
  if (!project.programme && !programme && !related.length) return null;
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
        <ProgrammeMembership project={project} programme={programme} sections={siblings} />
      )}
      <LinkList title="Henger sammen med" projects={related} data-related-projects="" />
    </div>
  );
}
