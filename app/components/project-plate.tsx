import { cn } from "../lib/cn";
import { finishYear, formatBudget, type Project, statuses } from "../lib/data";
import { statusTone } from "../lib/ui";

/**
 * A project's plate, as a drawing's title block: its status, kind, budget
 * and finish year in ruled cells, names in mono capitals over the values.
 * A figure the project lacks reads as a dash.
 */
export default function ProjectPlate({
  project,
  className,
}: {
  project: Project;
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
    { name: "Kategori", value: project.categories[0] ?? "–" },
    {
      name: "Budsjett",
      value: project.budget ? formatBudget(project.budget) : "–",
      figure: true,
    },
    { name: "Ferdig", value: finishYear(project) || "–", figure: true },
  ];
  return (
    <div className={cn("@container", className)}>
      <dl
        // Ruled by the ink behind cells a hairline apart, the status given
        // the room its name needs; two by two where four don't fit.
        className="grid grid-cols-2 gap-px border border-ink bg-ink @[26rem]:grid-cols-[1.35fr_1fr_1.1fr_0.7fr]"
        data-project-plate=""
      >
        {cells.map(({ name, value, figure }) => (
          <div key={name} className="min-w-0 bg-surface px-2.5 pt-1.5 pb-2">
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
