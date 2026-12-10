import Link from "next/link";
import { SectionHead } from "./brief-list";
import type { DeveloperSection, GroupRow, ScheduleRow } from "../lib/developer-page";
import { cx } from "../lib/cn";
import { statusTone, textLink } from "../lib/ui";

const titles: Record<DeveloperSection["kind"], string> = {
  schedule: "Byggetid",
  places: "Steder",
  categories: "Kategorier",
  plans: "Planer",
};

/**
 * When each project is being built: a bar each along the years, in its
 * status's colour, this year marked, the decades and half-decades named.
 */
function Schedule({ from, to, now, rows }: { from: number; to: number; now: number; rows: ScheduleRow[] }) {
  const span = to - from;
  const at = (year: number) => `${((year - from) / span) * 100}%`;
  const ticks: number[] = [];
  for (let year = Math.ceil(from / 5) * 5; year <= to; year += 5) ticks.push(year);
  return (
    <div className="mt-3" data-developer-schedule="">
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 max-sm:grid-cols-1">
        <span className="max-sm:hidden" />
        <div className="relative h-5 text-2xs text-muted tabular-nums" aria-hidden="true">
          {ticks.map((year) => (
            <span key={year} className="absolute -translate-x-1/2" style={{ left: at(year) }}>
              {year}
            </span>
          ))}
        </div>
      </div>
      <ul>
        {rows.map((row) => (
          <li
            key={row.id}
            className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-x-4 border-t border-border py-1.5 max-sm:grid-cols-1 max-sm:gap-y-1"
            data-schedule-row={row.id}
          >
            <Link href={row.href} className={cx("truncate text-sm text-ink", textLink)}>
              {row.title}
            </Link>
            <span
              className="relative block h-5"
              aria-label={`${row.start}–${row.end}`}
              data-tooltip={`${row.title}: bygges ${row.start}–${row.end}`}
            >
              {ticks.map((year) => (
                <i key={year} className="absolute inset-y-0 w-px bg-border" style={{ left: at(year) }} aria-hidden="true" />
              ))}
              <i className="absolute inset-y-0 w-0.5 bg-ink/40" style={{ left: at(now + 0.5) }} aria-hidden="true" />
              <i
                className={cx(
                  "absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full",
                  statusTone[row.status].dot,
                  row.status === "planned" || row.status === "proposed" ? "opacity-55" : "",
                )}
                style={{ left: at(row.start), width: `calc(${at(row.end)} - ${at(row.start)})` }}
                aria-hidden="true"
              />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Its projects by place, category or plan: how many, what they cost, a bar by cost. */
function Groups({ rows }: { rows: GroupRow[] }) {
  const most = Math.max(...rows.map((row) => row.budget), 1);
  return (
    <ul className="mt-1" data-developer-groups="">
      {rows.map((row) => (
        <li
          key={row.name}
          className="grid grid-cols-[minmax(0,1fr)_auto_6rem] items-center gap-x-4 border-b border-border py-2.5 text-sm last:border-b-0 max-sm:grid-cols-[minmax(0,1fr)_auto]"
        >
          <span className="min-w-0 truncate">
            {row.href ? (
              <Link href={row.href} className={cx("text-ink", textLink)}>
                {row.name}
              </Link>
            ) : (
              row.name
            )}
            <span className="ml-2 text-xs text-muted tabular-nums">{row.count}</span>
          </span>
          <span className="text-right text-ink tabular-nums">{row.budgetText ?? "–"}</span>
          <span className="h-1.5 rounded-full bg-surface-muted max-sm:hidden" aria-hidden="true">
            <i className="block h-full rounded-full bg-ink-soft/45" style={{ width: `${(row.budget / most) * 100}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The pieces a developer's profile asks for, each under its heading. */
export default function DeveloperSections({ sections }: { sections: DeveloperSection[] }) {
  return (
    <div className="mt-10 space-y-10" data-developer-sections="">
      {sections.map((section) => (
        <section key={section.kind} aria-labelledby={`${section.kind}-title`} data-developer-section={section.kind}>
          <SectionHead id={`${section.kind}-title`} title={titles[section.kind]} />
          {section.kind === "schedule" ? <Schedule {...section} /> : <Groups rows={section.rows} />}
        </section>
      ))}
    </div>
  );
}
