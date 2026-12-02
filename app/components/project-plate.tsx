import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { finishYear, formatBudget, type Project, statuses } from "../lib/data";
import { statusTone } from "../lib/ui";

/**
 * A project's plate, as a drawing's title block: its status, when it's
 * done, its kind and its budget in ruled cells, names in mono capitals over
 * the values. A figure the project lacks reads as a dash. Where it is, who
 * builds it and its site stand on it in a cell of their own (`label`).
 */
export default function ProjectPlate({
  project,
  label,
  className,
}: {
  project: Project;
  /** A cell standing on the plate's top rule at its left. */
  label?: ReactNode;
  className?: string;
}) {
  const cells = [
    {
      name: "Status",
      value: (
        <span className="inline-flex items-center gap-1.5">
          <i className={statusTone[project.status].mark} aria-hidden="true" />
          {statuses[project.status].label}
        </span>
      ),
    },
    { name: "Ferdig", value: finishYear(project) || "–", figure: true },
    { name: "Kategori", value: project.categories[0] ?? "–" },
    {
      name: "Budsjett",
      value: project.budget ? formatBudget(project.budget) : "–",
      figure: true,
    },
  ];
  return (
    <div className={cn("@container", className)}>
      {label}
      <dl
        // The status given the room its name needs; two by two where four
        // don't fit. Ruled by each cell's own border, which lands on whole
        // pixels: ink showing through a gap between cells at fractional
        // widths drew some rules two pixels wide.
        className="grid grid-cols-2 border border-ink @[26rem]:grid-cols-[1.3fr_0.6fr_1fr_1.1fr]"
        data-project-plate=""
      >
        {cells.map(({ name, value, figure }, index) => (
          <div
            key={name}
            className={cn(
              "min-w-0 border-ink px-2.5 pt-1.5 pb-2",
              // Two by two: the right column ruled off, the lower row too.
              index % 2 === 1 && "border-l",
              index >= 2 && "border-t @[26rem]:border-t-0",
              // In a row: every cell after the first.
              index > 0 && "@[26rem]:border-l",
            )}
          >
            <dt className="text-label text-muted">{name}</dt>
            <dd
              className={cn(
                "mt-0.5 truncate text-sm leading-5 font-medium text-ink",
                figure && "font-mono tabular-nums",
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
