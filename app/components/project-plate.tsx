import type { ReactNode } from "react";
import { cx } from "../lib/cn";
import { finishYear, formatBudget, type ListProject, statuses } from "../lib/data";
import { statusTone } from "../lib/ui";

/**
 * A project's figures on one line under its metadata: its status by its
 * mark and name, then when it's done and its budget, names in muted sans
 * and figures in mono. A figure the project lacks is left out, so the line
 * never shows a dash. A shelved proposal says so after its status. A
 * programme's figures are read off its sections.
 */
export default function ProjectPlate({
  project,
  budget = project.budget,
  budgetName = "Budsjett",
  budgetNote,
  className,
}: {
  project: ListProject;
  /** In place of the project's own, such as what a programme's sections add up to. */
  budget?: number;
  budgetName?: string;
  /** After the budget: how far it has moved, pressed for its history (see `DriftNote`). */
  budgetNote?: ReactNode;
  className?: string;
}) {
  const year = finishYear(project);
  // Done, or due in a year gone by: it's finished; else when it's due.
  const done =
    project.status === "completed" ||
    (year !== "" && Number(year) < new Date().getFullYear());
  const shelved = project.status === "proposed" && project.shelved;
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
        {/* The mark centred on the name's first line (20px), as an icon
            is beside its words, and stays there if the shelved note wraps. */}
        <dd className="inline-flex items-baseline gap-1.5 font-medium [&>i]:mt-[5px] [&>i]:shrink-0 [&>i]:self-start">
          <i className={statusTone[project.status].mark} aria-hidden="true" />
          {statuses[project.status].label}
          {shelved && (
            <span className="font-normal text-muted" data-shelved="">
              · Lagt på is
            </span>
          )}
        </dd>
      </div>
      {year && (
        <div className="inline-flex items-baseline gap-1.5" data-figure="year">
          <dt className="text-muted">{done ? "Ferdig" : "Planlagt ferdig"}</dt>
          <dd className="font-mono tabular-nums">{year}</dd>
        </div>
      )}
      {budget ? (
        <div className="relative inline-flex flex-wrap items-baseline gap-x-1.5" data-figure="budget">
          <dt className="text-muted">{budgetName}</dt>
          <dd className="font-mono tabular-nums">{formatBudget(budget)}</dd>
          {budgetNote && <dd className="leading-4">{budgetNote}</dd>}
        </div>
      ) : null}
    </dl>
  );
}

/**
 * The figures a project lacks, as the line under its head names them:
 * "budsjett og ferdigår". Empty when it has them all.
 */
export function missingFigures(project: ListProject, budget = project.budget) {
  const missing = [
    !budget && "budsjett",
    project.status !== "proposed" && !project.year && "ferdigår",
  ].filter((name): name is string => Boolean(name));
  return missing.length > 1
    ? `${missing.slice(0, -1).join(", ")} og ${missing.at(-1)}`
    : (missing[0] ?? "");
}
