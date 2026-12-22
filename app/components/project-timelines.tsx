"use client";
import { memo, type ReactNode, useMemo } from "react";
import { formatBudget, type ListProject, projectPlace } from "../lib/data";
import { standingLabel } from "../lib/timeline";
import { cx } from "../lib/cn";
import { rowWash, statusTone, wrapTitle } from "../lib/ui";
import { barTimeline, doneWhen, PhaseBar, TimeAxis, timeScale } from "./phase-bars";
import { ProjectLink } from "./project-relations";
import { useNow } from "./relative-time";
import { useRevealed } from "./use-project-list";

/** A list longer than this, its axis not kept in sight, has its years under the bars too. */
const axisBelow = 8;

/**
 * A project's card: the whole of it a link, washed as rows are (its row
 * holds the wash's reach, see below).
 */
const card = cx(rowWash, "block py-3");

/**
 * As far past the cards' text as their wash reaches (`rowWash`), so what
 * holds them doesn't cut it: a card's row (its paint contained, below) and
 * the sticky head the cards pass under.
 */
const washReach = "-mx-3 px-3 max-md:-mx-2 max-md:px-2";

/**
 * An entry's projects (see `EntryPanel`), and Lesemodus's list, as compact
 * cards: the title, with what it costs at its end; its status, when it's
 * done and where it is in a muted line; then its timeline across the card,
 * a bar along one time axis all the cards share (twenty years back and
 * fifteen ahead at most), each stretch in its phase's colour, what lies
 * ahead lighter, today a hairline across it, a ring where it's due. The
 * years stand over the list with its heading (`head`), staying at the top
 * of the scroll as the cards pass under them. Each card opens its project
 * over the entry and, pointed at, lights it up on the map.
 */
export default memo(function ProjectTimelines({
  projects,
  label,
  head,
  sticky = true,
}: {
  projects: ListProject[];
  /** Names the list for screen readers. */
  label: string;
  /** Over the axis, staying with it: the list's heading and its order. */
  head?: ReactNode;
  /**
   * Whether the head and axis stay at the scroll's top (under a floating
   * header) while the cards pass under them.
   */
  sticky?: boolean;
}) {
  // Until the reader's clock is known (the server's render, hydration),
  // the latest change among them stands in for today.
  const clock = useNow();
  const now = useMemo(
    () =>
      clock ??
      (Math.max(...projects.map((project) => Date.parse(project.updated) || 0)) ||
        Date.UTC(new Date().getUTCFullYear(), 0, 1)),
    [clock, projects],
  );
  // Memoised, as the explorer renders it again at every step (and the
  // list's memo above skips it then): a long list's bars cost.
  const { timelines, scale } = useMemo(() => {
    const timelines = projects.map((project) => barTimeline(project, now));
    return { timelines, scale: timeScale(timelines, now, { before: 20, after: 15 }) };
  }, [projects, now]);
  const axis = scale.charted && <TimeAxis scale={scale} now={now} data-entry-axis="" />;
  // The first screenful as the page hydrates, the rest after.
  const shown = useRevealed(projects);
  return (
    <div data-project-timelines="">
      {(head || axis) && (
        <div
          className={cx(
            washReach,
            "bg-surface",
            // Sticky offsets count from inside the scroller's padding,
            // which already clears a floating header (`underHeaderGap`,
            // 4px more): up those 4px, flush under it.
            sticky && "sticky -top-1 z-10",
          )}
          data-timelines-head=""
        >
          {head}
          {/* Its own rule under it, the list's top edge. */}
          {axis && <div className="border-b border-border pt-2.5 pb-1.5">{axis}</div>}
        </div>
      )}
      {/* Its cards each hold what they paint. Holding them all as one too
          (`isolate`), Safari gave each a layer as a phone's sheet moved, those
          out of sight with them (see sheet-shape.ts). */}
      <ol className="relative" aria-label={label} data-sheet-rules="">
        {shown.map((project, index) => {
          const when = doneWhen(project);
          const place = projectPlace(project);
          const budget = project.budget ? formatBudget(project.budget) : "";
          const facts = [standingLabel(project), when, place].filter(Boolean).join(" · ");
          return (
            // Off screen, a card is neither laid out nor drawn until it
            // nears (a long list's cost), held at the height it had.
            <li
              key={project.id}
              className={cx(
                washReach,
                "group/card [contain-intrinsic-size:auto_5.75rem] [content-visibility:auto]",
              )}
            >
              <ProjectLink
                project={project}
                className={card}
                data-project-link={project.id}
                data-entry-project={project.id}
                aria-label={[project.title, facts, budget].filter(Boolean).join(", ")}
              >
                <span className="flex items-baseline gap-3">
                  <span className={cx("min-w-0 flex-1 text-item text-pretty text-ink", wrapTitle)}>
                    {project.title}
                  </span>
                  {budget && (
                    <span className="shrink-0 text-xs leading-4.5 whitespace-nowrap text-muted tabular-nums">
                      {budget}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs leading-4.5 text-muted">
                  <i className={statusTone[project.status].mark} aria-hidden="true" />
                  <span className="truncate">{facts}</span>
                </span>
                {scale.charted && (
                  <PhaseBar timeline={timelines[index]} scale={scale} now={now} className="mt-2.5" />
                )}
                {/* The hairline under it, a thing of its own (sheet-shape.ts). */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border group-last-of-type/card:hidden"
                  data-sheet-rule=""
                />
              </ProjectLink>
            </li>
          );
        })}
      </ol>
      {/* A long list that doesn't keep its axis in sight has it under it too. */}
      {axis && !sticky && projects.length > axisBelow && <div className="mb-1">{axis}</div>}
    </div>
  );
});
