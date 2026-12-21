"use client";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import type { EntrySection } from "../lib/entry-sections";
import { cx } from "../lib/cn";
import { rowWashTight } from "../lib/ui";

const titles: Record<EntrySection["kind"], string> = {
  places: "Steder",
  cities: "Byer",
  categories: "Kategorier",
  subcategories: "Underkategorier",
  also: "Også i",
  plans: "Planer",
  developers: "Utviklere",
};

/** How many rows a section shows before "Vis alle"; one more shows them all. */
const folded = 5;

/** A section's heading in an entry, with what it holds at its end (a sort, say). */
export function SectionHead({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-3 border-b border-border">
      <h2 id={id} className="min-w-0 flex-1 text-heading text-ink">
        {title}
      </h2>
      {children}
    </div>
  );
}

/**
 * A list's first rows, the rest behind "Vis alle 13" (and "Vis færre" back),
 * a row of its own under them. Short lists show whole.
 */
function useFolded<T>(rows: T[], first = folded) {
  const [open, setOpen] = useState(false);
  const folds = rows.length > first + 1;
  return {
    shown: folds && !open ? rows.slice(0, first) : rows,
    more: folds ? (
      <li>
        <button
          type="button"
          className={cx(shareRow, "w-full text-left text-muted hover:text-ink")}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          data-rows-more=""
        >
          {open ? "Vis færre" : `Vis alle ${rows.length}`}
        </button>
      </li>
    ) : null,
  };
}

/** A share's row: its name, how many at its end; the whole of it a link. */
const shareRow = cx(rowWashTight, "flex items-baseline gap-3 py-1 text-sm leading-5");

/**
 * One way its projects share out, as Lesemodus's index has its columns: a
 * small muted heading, the names most projects have, each with how many at
 * its end (what they cost on hover), a link to its entry.
 */
function Share({ section }: { section: EntrySection }) {
  const { shown, more } = useFolded(section.rows);
  const id = `entry-${section.kind}-title`;
  return (
    <section className="min-w-0" aria-labelledby={id} data-entry-section={section.kind}>
      <h2 id={id} className="text-xs leading-5 font-medium text-muted">
        {titles[section.kind]}
      </h2>
      <ul className="mt-1" data-entry-groups="">
        {shown.map((row) => {
          const cells = (
            <>
              <span className={cx("min-w-0 flex-1 truncate", row.href ? "text-ink" : "text-muted")}>{row.name}</span>
              <span className="shrink-0 text-xs text-muted tabular-nums">{row.count}</span>
            </>
          );
          return (
            <li key={row.name} data-group-row={row.name}>
              {row.href ? (
                <Link href={row.href} className={shareRow} data-tooltip={row.budgetText}>
                  {cells}
                </Link>
              ) : (
                <div className={shareRow}>{cells}</div>
              )}
            </li>
          );
        })}
        {more}
      </ul>
    </section>
  );
}

/**
 * How an entry's projects share out (by place, category, developer, plan):
 * quiet columns side by side over its projects, two in the sidebar, three
 * across a page; one alone keeps a column's width.
 */
export default function EntrySections({ sections }: { sections: EntrySection[] }) {
  return (
    <div
      className="mt-6 grid grid-cols-2 gap-x-8 gap-y-5 @2xl:grid-cols-3 @max-xs:gap-x-6"
      data-entry-sections=""
    >
      {sections.map((section) => (
        <Share key={section.kind} section={section} />
      ))}
    </div>
  );
}
