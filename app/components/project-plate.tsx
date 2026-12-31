import type { ReactNode } from "react";
import { cx } from "../lib/cn";
import { finishYear, formatBudget, type ListProject, numberIn } from "../lib/data";
import { finishIndex, standingLabel } from "../lib/timeline";
import { statusTone } from "../lib/ui";
import { programmeSince } from "../lib/programmes";

/** "22,8 km", "850 m". */
const lengthText = (metres: number) =>
  metres < 995 ? `${Math.round(metres / 10) * 10} m` : `${numberIn(metres, 1000, metres < 99_500 ? 1 : 0)} km`;

/**
 * A project's figures on one line under its metadata: its status by its
 * dot and name, then when it's done and its budget, names muted and
 * figures in ink, tabular. A figure the project lacks is left out, so the line
 * never shows a dash. A shelved proposal is "Lagt på is", as in the lists. A
 * programme's figures are read off its sections; with no year it's done
 * (a section says none), it says since when it's been where it is.
 */
export default function ProjectPlate({
  project,
  budget = project.budget,
  budgetName = "Budsjett",
  budgetNote,
  budgetMark,
  length,
  className,
}: {
  project: ListProject;
  /** In place of the project's own, such as what a programme's sections add up to. */
  budget?: number;
  budgetName?: string;
  /** After the budget: how far it has moved, pressed for its history (see `DriftNote`). */
  budgetNote?: ReactNode;
  /** Right after the figure: where it's from (`SourceMark`). */
  budgetMark?: ReactNode;
  /** How much track it made, in metres, where that's what was pressed. */
  length?: number | null;
  className?: string;
}) {
  const year = finishYear(project);
  const since = programmeSince(project);
  return (
    <dl
      className={cx(
        "flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm leading-5 text-ink max-md:text-[13px]",
        className,
      )}
      data-project-plate=""
    >
      <div className="inline-flex min-w-0 items-baseline gap-1.5" data-figure="status">
        <dt className="sr-only">Status</dt>
        {/* The dot centred on the name's first line (20px), as an icon
            is beside its words, and stays there if it wraps. */}
        <dd className="inline-flex items-baseline gap-1.5 font-medium [&>i]:mt-1.5 [&>i]:shrink-0 [&>i]:self-start">
          <i className={statusTone[project.status].mark} aria-hidden="true" />
          {standingLabel(project)}
          {since && (
            <span className="font-normal" data-since="">
              <span className="text-muted">siden</span>{" "}
              <span className="tabular-nums">{since}</span>
            </span>
          )}
        </dd>
      </div>
      {year && (
        <div className="inline-flex items-baseline gap-1.5" data-figure="year">
          <dt className="text-muted">
            {/* What was planned stays a plan: its year going by doesn't
                finish a project still being built. */}
            {project.status === "completed" ? "Ferdig" : "Planlagt ferdig"}
          </dt>
          <dd className="tabular-nums">{year}</dd>
        </div>
      )}
      {length ? (
        <div className="inline-flex items-baseline gap-1.5" data-figure="length">
          <dt className="text-muted">Lengde</dt>
          <dd className="tabular-nums">{lengthText(length)}</dd>
        </div>
      ) : null}
      {budget ? (
        <div className="relative inline-flex flex-wrap items-baseline gap-x-1.5" data-figure="budget">
          <dt className="text-muted">{budgetName}</dt>
          <dd className="tabular-nums">
            {formatBudget(budget)}
            {budgetMark}
          </dd>
          {budgetNote && <dd className="leading-4">{budgetNote}</dd>}
        </div>
      ) : null}
    </dl>
  );
}

/** A figure a project can lack, by its name on the page. */
export const figureNames = { budget: "Budsjett", year: "Ferdigår" } as const;
export type MissingFigure = keyof typeof figureNames;

/**
 * The figures a project lacks. A year only while its timeline has a Ferdig
 * ahead to date (a proposal has none).
 */
export function missingFigures(project: ListProject, budget = project.budget): MissingFigure[] {
  return [
    ...(budget ? [] : ["budget" as const]),
    // A programme's year is its sections': it's theirs that's missing.
    ...(finishIndex(project.timeline) >= 0 && !project.programme && !project.year ? ["year" as const] : []),
  ];
}
