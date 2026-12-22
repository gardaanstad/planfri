import { cx } from "../lib/cn";
import { type ListProject, statuses, statusOrder } from "../lib/data";
import { statusTone } from "../lib/ui";

/**
 * How projects stand, at a glance: a bar shared out by status, in the
 * colours the map draws them, from proposed to done, and under it each
 * status's dot, how many and its name. One project alone has no bar.
 */
export default function StatusShare({
  projects,
  className,
}: {
  projects: Pick<ListProject, "status">[];
  className?: string;
}) {
  const shares = statusOrder
    .map((status) => ({ status, count: projects.filter((project) => project.status === status).length }))
    .filter(({ count }) => count > 0);
  return (
    <div className={className} data-status-share="">
      {projects.length > 1 && (
        <div className="mb-2 flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
          {shares.map(({ status, count }) => (
            <span
              key={status}
              // However few, still seen.
              className={cx("min-w-1", statusTone[status].markFill)}
              style={{ flex: `${count} 0 0` }}
            />
          ))}
        </div>
      )}
      <ul
        // Too narrow for one line, two by two.
        className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs leading-4.5 text-muted @sm:flex @sm:flex-wrap"
        aria-label="Prosjekter etter status">
        {shares.map(({ status, count }) => (
          <li key={status} className="inline-flex items-center gap-1.5 whitespace-nowrap" data-status-count={status}>
            <i className={statusTone[status].mark} aria-hidden="true" />
            <span>
              <span className="font-medium text-ink tabular-nums">{count}</span> {statuses[status].label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
