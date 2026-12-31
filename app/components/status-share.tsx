import { cx } from "../lib/cn";
import { type ListProject, type Status, statuses, statusOrder } from "../lib/data";
import { statusTone } from "../lib/ui";

/** How many projects stand at each status, in the statuses' order, those with none left out. */
export type StatusCount = { status: Status; count: number };

/** The bar alone, shared out by status in the map's colours. */
export function StatusBar({ shares, className }: { shares: StatusCount[]; className?: string }) {
  return (
    <div className={cx("flex h-1.5 gap-0.5 overflow-hidden rounded-full", className)} aria-hidden="true">
      {shares.map(({ status, count }) => (
        <span
          key={status}
          // However few, still seen.
          className={cx("min-w-1", statusTone[status].markFill)}
          style={{ flex: `${count} 0 0` }}
        />
      ))}
    </div>
  );
}

/** One status's dot, how many and its name. */
export function StatusTally({ status, count }: StatusCount) {
  return (
    <li className="inline-flex items-center gap-1.5 whitespace-nowrap" data-status-count={status}>
      <i className={statusTone[status].mark} aria-hidden="true" />
      <span>
        <span className="font-medium text-ink tabular-nums">{count}</span> {statuses[status].label}
      </span>
    </li>
  );
}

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
        <StatusBar shares={shares} className="mb-2" />
      )}
      <ul
        // Too narrow for one line, two by two.
        className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs leading-4.5 text-muted @sm:flex @sm:flex-wrap"
        aria-label="Prosjekter etter status">
        {shares.map(({ status, count }) => (
          <StatusTally key={status} status={status} count={count} />
        ))}
      </ul>
    </div>
  );
}
