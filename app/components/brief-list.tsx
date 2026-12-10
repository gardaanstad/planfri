import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { BriefRow } from "../lib/front-page";
import { cx } from "../lib/cn";
import { rowWash, sectionHead, seeAllLink, statusTone, wrapTitle } from "../lib/ui";

/**
 * Projects in a list the front page shows short (open consultations, what
 * changed, overruns): each a row with its status's dot, its title and
 * place, and the list's figure at its end, the whole row its link.
 */
export function BriefRows({ rows, empty }: { rows: BriefRow[]; empty: string }) {
  if (!rows.length) return <p className="py-4 text-sm text-muted">{empty}</p>;
  return (
    <ul>
      {rows.map((row) => (
        <li key={row.key} className="border-b border-border last:border-b-0">
          <Link
            href={row.href}
            className={cx("group relative isolate flex items-start gap-3 py-3", rowWash, "before:inset-y-1")}
            data-brief-row={row.key}
          >
            {row.status && (
              <i
                aria-hidden="true"
                className={cx("mt-1.75 size-2 shrink-0 rounded-full", statusTone[row.status].dot)}
              />
            )}
            <span className="min-w-0 flex-1">
              <span className={cx("block text-sm leading-5 font-medium text-pretty text-ink", wrapTitle)}>
                {row.title}
              </span>
              {row.place && <span className="block truncate text-xs leading-4.5 text-muted">{row.place}</span>}
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-sm leading-5 whitespace-nowrap text-ink tabular-nums" data-brief-figure="">
                {row.figure}
              </span>
              {row.note && (
                <span className="block text-xs leading-4.5 whitespace-nowrap text-muted tabular-nums">
                  {row.note}
                </span>
              )}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** A section's heading, with a way to the whole of it at its end. */
export function SectionHead({
  id,
  title,
  href,
  count,
  hrefLabel,
}: {
  id: string;
  title: string;
  /** All of it; none when this is all. */
  href?: string;
  count?: number;
  /** The link's words, in place of "Alle 12" or "Se alle". */
  hrefLabel?: string;
}) {
  return (
    <div className={sectionHead}>
      <h2 id={id} className="min-w-0 flex-1 text-heading text-ink">
        {title}
      </h2>
      {href && (
        <Link
          href={href}
          className={seeAllLink}
          data-see-all=""
        >
          {hrefLabel ?? (count !== undefined ? `Alle ${count}` : "Se alle")}
          <ChevronRight size={14} aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}
