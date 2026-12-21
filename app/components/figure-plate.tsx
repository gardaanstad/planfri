import Link from "next/link";
import { cx } from "../lib/cn";
import { plateCell, plateCellLink, plateDetail, plateFigure, plateFigureNone, plateLabel, plateNote } from "../lib/ui";

export type PlateFigure = {
  label: string;
  /** The figure; none reads as a muted dash. */
  value?: string;
  /**
   * Words in the figure's place, a line each (how few have moved, and by
   * how much): what, then of how many, muted; a narrow cell breaks between
   * the two, never inside either.
   */
  detail?: { text: string; of?: string }[];
  /** A line under it: what it's of ("median, 5 av 20 endret"). */
  note?: string;
  /** Where the whole cell leads. */
  href?: string;
};

const columns: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  // The first across both columns: a sum in kroner wants the room; in a
  // page's width, three across.
  3: "grid-cols-2 [&>:first-child]:col-span-2 @2xl:grid-cols-3 @2xl:[&>:first-child]:col-span-1",
  4: "grid-cols-2 @2xl:grid-cols-4",
};

/**
 * An entry's figures as cells (a developer's budget and how its projects
 * have done), two side by side in the sidebar's width: a muted label over
 * each figure, a quiet note under; or words where a figure would say too
 * much (`detail`). Of three, the first leads across both.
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
          {figure.detail ? (
            <dd className={plateDetail}>
              {figure.detail.map((line) => (
                <span key={line.text} className="block">
                  <span className="whitespace-nowrap">{line.text}</span>
                  {/* The space between them is where a narrow cell breaks. */}
                  {line.of && (
                    <>
                      {" "}
                      <span className="whitespace-nowrap text-muted">{line.of}</span>
                    </>
                  )}
                </span>
              ))}
            </dd>
          ) : (
            <dd className={figure.value ? plateFigure : plateFigureNone}>
              {figure.href && figure.value ? (
                <Link href={figure.href} className={plateCellLink}>
                  {figure.value}
                </Link>
              ) : (
                (figure.value ?? "–")
              )}
            </dd>
          )}
          {figure.note && <dd className={plateNote}>{figure.note}</dd>}
        </div>
      ))}
    </dl>
  );
}
