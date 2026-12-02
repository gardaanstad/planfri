import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { finishYear, formatBudget, type Project, statuses } from "../lib/data";
import { statusTone } from "../lib/ui";

/**
 * A project's plate, as a drawing's title block: its status, when it's
 * done and its budget in three even, ruled cells, names in mono capitals
 * over the values. A figure the project lacks reads as a dash. Standing on
 * its top rule, as tabs, boxes of their own (`tabs`): where it is, and who
 * builds it and its site. A programme's are read off its sections.
 */
export default function ProjectPlate({
  project,
  tabs = [],
  budget = project.budget,
  budgetName = "Budsjett",
  budgetNote,
  className,
}: {
  project: Project;
  /** Standing on the plate's top rule from its left, each in a box of its own. */
  tabs?: ReactNode[];
  /** In place of the project's own, such as what a programme's sections add up to. */
  budget?: number;
  budgetName?: string;
  /**
   * In the budget cell, across from its name where there's room, else
   * under the figure: how far it has moved, pressed for its history (see
   * `DriftNote`).
   */
  budgetNote?: ReactNode;
  className?: string;
}) {
  const cells = [
    {
      name: "Status",
      value: (
        <span className="inline-flex items-baseline gap-1.5 [&>i]:shrink-0 [&>i]:self-start [&>i]:mt-[3px]">
          <i className={statusTone[project.status].mark} aria-hidden="true" />
          {statuses[project.status].label}
        </span>
      ),
    },
    { name: "Ferdig", value: finishYear(project) || "–", figure: true },
    {
      name: budgetName,
      value: budget ? formatBudget(budget) : "–",
      figure: true,
      note: budget ? budgetNote : undefined,
    },
  ];
  const boxes = tabs.filter(Boolean);
  return (
    <div className={cn("@container", className)}>
      {boxes.length > 0 && (
        // Boxes standing on the plate's top rule, side by side, each as
        // wide as what it says and wrapping inside its frame once that
        // won't fit. Set as the plate's values are.
        <div className="flex text-sm leading-5 font-medium text-ink max-md:text-[13px]">
          {boxes.map((box, index) => (
            <div
              key={index}
              className={cn(
                "min-w-0 border-t border-r border-ink px-2.5 py-1.5 max-md:px-2 max-md:py-[5px]",
                index === 0 && "border-l",
              )}
            >
              {/* Clipped, so a line that wraps never begins with a
                  separator. */}
              <div className="overflow-x-clip">{box}</div>
            </div>
          ))}
        </div>
      )}
      <dl
        // Three even cells. Ruled by each cell's own border, which lands
        // on whole pixels: ink showing through a gap between cells at
        // fractional widths drew some rules two pixels wide.
        className="grid grid-cols-3 border border-ink"
        data-project-plate=""
      >
        {cells.map(({ name, value, figure, note }, index) => (
          <div
            key={name}
            className={cn(
              "relative flex min-w-0 flex-col border-ink px-2.5 pt-1.5 pb-2 max-md:px-2",
              // A note, pressed, presses the whole cell: washed under a hover.
              note && "has-[button:hover]:bg-ink/[0.04]",
              index > 0 && "border-l",
            )}
          >
            <dt className="text-label text-muted">{name}</dt>
            <dd
              className={cn(
                // Wrapped rather than cut where the cell is narrow.
                "mt-0.5 text-sm leading-5 font-medium text-pretty break-words text-ink max-md:text-[13px]",
                figure && "font-mono tabular-nums",
              )}
            >
              {value}
            </dd>
            {note && (
              // Under the figure; lifted across from the name once there's
              // room beside it.
              <div className="mt-0.5 flex leading-4 @[24rem]:order-first @[24rem]:-mb-4 @[24rem]:h-4 @[24rem]:self-end">
                {note}
              </div>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}
