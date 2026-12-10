import Link from "next/link";
import { cx } from "../lib/cn";
import { plateCell, plateCellLink, plateFigure, plateFigureNone, plateLabel, plateNote } from "../lib/ui";

export type PlateFigure = {
  label: string;
  /** The figure; none reads as a muted dash. */
  value?: string;
  /** A line under it: what it's of ("median av 5"). */
  note?: string;
  /** Where the whole cell leads. */
  href?: string;
};

const columns: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3 max-sm:grid-cols-2",
  4: "grid-cols-4 max-sm:grid-cols-2",
};

/**
 * A page's figures as cells side by side, as a place's page counts its
 * projects by status: a muted label over each figure, a quiet note under.
 */
export default function FigurePlate({
  figures,
  className,
}: {
  figures: PlateFigure[];
  className?: string;
}) {
  return (
    <dl className={cx("grid gap-2", columns[Math.min(figures.length, 4)], className)} data-figure-plate="">
      {figures.map((figure) => (
        <div key={figure.label} className={plateCell} data-plate-figure={figure.label}>
          <dt className={plateLabel}>{figure.label}</dt>
          <dd className={figure.value ? plateFigure : plateFigureNone}>
            {figure.href && figure.value ? (
              <Link href={figure.href} className={plateCellLink}>
                {figure.value}
              </Link>
            ) : (
              (figure.value ?? "–")
            )}
          </dd>
          {figure.note && <dd className={plateNote}>{figure.note}</dd>}
        </div>
      ))}
    </dl>
  );
}
