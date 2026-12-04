"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowDownUp } from "lucide-react";
import ChoiceSelect from "./choice-select";
import { rememberOrigin } from "../lib/collection-origin";
import { cx } from "../lib/cn";
import { type Status, statuses } from "../lib/data";
import { statusSections } from "../lib/landing";
import { sortChoice, statusTone, wrapTitle } from "../lib/ui";

type TimelineStep = {
  id: string;
  phase: Status;
  label: string;
  year: string;
  /** The step the project is in now. */
  current?: boolean;
};

/** A project as a place's or a category's page lists it. */
export type CollectionRow = {
  id: string;
  href: string;
  title: string;
  place: string;
  category?: string;
  status: Status;
  /** When it's done or due; none while only proposed. */
  year: string;
  /** What it's budgeted to cost, in kroner: the order of Budsjett. */
  budget?: number;
  budgetText?: string;
  /** When it was added, in ms: the order of Nyeste. */
  added: number;
  /** Its description's first paragraph. */
  excerpt: string;
  /** Its steps, drawn small (see `PhaseLine`). */
  timeline: {
    stretches: (TimelineStep & {
      /** Its share of the line. */
      weight: number;
      /** Least room for its name, in em. */
      minimum: number;
      /** How much of it is passed, 0 to 1. */
      passed: number;
    })[];
    /** Ferdig, at the line's end; none when the line runs on. */
    end?: TimelineStep;
  };
};

const sorts = [
  { value: "status", label: "Status" },
  { value: "ferdig", label: "Ferdig" },
  { value: "nyeste", label: "Nyeste" },
  { value: "budsjett", label: "Budsjett" },
  { value: "navn", label: "Alfabetisk" },
] as const;
type Sort = (typeof sorts)[number]["value"];
const defaultSort: Sort = "status";

const byTitle = (a: CollectionRow, b: CollectionRow) => a.title.localeCompare(b.title, "nb");
// What's missing sorts last.
const byYear = (a: CollectionRow, b: CollectionRow) =>
  (Number(a.year) || Infinity) - (Number(b.year) || Infinity) || byTitle(a, b);
const byAdded = (a: CollectionRow, b: CollectionRow) => b.added - a.added || byTitle(a, b);
// Largest first; what's missing sorts last.
const byBudget = (a: CollectionRow, b: CollectionRow) =>
  (b.budget ?? -1) - (a.budget ?? -1) || byTitle(a, b);

const sectionId = (status: Status) => statuses[status].label.toLocaleLowerCase("nb").replace(/ /g, "-");

/** A phase's name over its year, as the project page's timeline sets them. */
function StepLabel({
  step,
  state,
  align,
}: {
  step: TimelineStep;
  state: "passed" | "current" | "ahead";
  align: "start" | "middle" | "end";
}) {
  return (
    <span
      className={cx(
        "absolute top-4 flex flex-col whitespace-nowrap",
        align === "start" && "left-0 items-start",
        align === "middle" && "left-0 -translate-x-1/2 items-center",
        align === "end" && "right-0 items-end",
      )}
    >
      <span
        className={cx(
          state === "current"
            ? "font-medium text-ink"
            : state === "passed"
              ? "text-ink-soft"
              : "text-muted",
        )}
      >
        {step.label}
      </span>
      <span className="text-muted tabular-nums">{step.year || "\u00a0"}</span>
    </span>
  );
}

/** A phase's dot on the line, as the project page's timeline draws it. */
function StepDot({
  state,
  status,
  edge,
}: {
  state: "passed" | "current" | "ahead";
  status: Status;
  edge: "start" | "middle" | "end";
}) {
  const radius = state === "current" ? 5 : 3;
  return (
    <i
      aria-hidden="true"
      className={cx(
        "absolute top-1.25 z-1 block -translate-1/2 rounded-full",
        state === "current"
          ? ["size-2.5 ring-3", statusTone[status].dot, statusTone[status].ring]
          : state === "passed"
            ? "size-1.5 bg-ink-soft/70"
            : "size-1.5 border border-border-strong bg-surface",
        edge === "end" ? "right-0 translate-x-1/2" : "left-0",
      )}
      style={
        edge === "start"
          ? { left: radius }
          : edge === "end"
            ? { right: radius }
            : undefined
      }
    />
  );
}

/**
 * The project page's timeline, small: a thin line, each step passed drawn
 * soft, the one it's in in its colour as far as time has come, what's
 * ahead faint; a dot where each begins, the one it's in larger in its
 * colour, and under each dot the step's name and year.
 */
function PhaseLine({ timeline, status }: { timeline: CollectionRow["timeline"]; status: Status }) {
  const { stretches, end } = timeline;
  const last = stretches.length - 1;
  const tone = statusTone[status];
  const current = Math.max(
    [...stretches, ...(end ? [end] : [])].findIndex((step) => step.current),
    0,
  );
  const stateOf = (index: number) =>
    index === current ? "current" : index < current ? "passed" : "ahead";
  const label = [...stretches, ...(end ? [end] : [])]
    .map((step) => `${step.label}${step.year ? ` ${step.year}` : ""}`)
    .join(", ");
  return (
    <ol
      className="relative flex h-12 text-2xs leading-4"
      aria-label={`Tidslinje: ${label}`}
      data-collection-timeline=""
    >
      {stretches.map((step, index) => (
        <li
          key={step.id}
          className="relative"
          style={{
            flex: `${step.weight} 1 0`,
            minWidth: `min(${step.minimum.toFixed(2)}em, ${100 / stretches.length}%)`,
          }}
          aria-current={step.current ? "step" : undefined}
        >
          <span
            aria-hidden="true"
            className={cx(
              "absolute inset-x-0 top-1.25 h-0.5 -translate-y-1/2 overflow-hidden rounded-full",
              step.passed === 1
                ? index < current
                  ? "bg-ink-soft/55"
                  : tone.dot
                : "bg-border",
              // Never done: the line runs on and fades out.
              index === last &&
                !end &&
                "rounded-r-none mask-[linear-gradient(to_right,black_15%,transparent)]",
            )}
          >
            {step.passed > 0 && step.passed < 1 && (
              <span
                className={cx("absolute inset-y-0 left-0 rounded-full", tone.dot)}
                style={{ width: `${step.passed * 100}%` }}
              />
            )}
          </span>
          <StepDot
            state={stateOf(index)}
            status={status}
            edge={index === 0 ? "start" : "middle"}
          />
          <StepLabel
            step={step}
            state={stateOf(index)}
            align={index === 0 ? "start" : "middle"}
          />
          {index === last && end && (
            <>
              <StepDot state={stateOf(index + 1)} status={status} edge="end" />
              <StepLabel step={end} state={stateOf(index + 1)} align="end" />
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

function Row({
  row,
  showStatus,
  showCategory,
  pageTitle,
}: {
  row: CollectionRow;
  showStatus: boolean;
  showCategory: boolean;
  /** The page's title, for the project's way back to it. */
  pageTitle: string;
}) {
  const where = [row.place, showCategory && row.category].filter(Boolean).join(" · ");
  return (
    <li className="border-b border-border">
      {/* The whole row presses; its wash stops short of the hairlines and
          bleeds past the text, as the list's cards do. */}
      <Link
        href={row.href}
        className={cx(
          "group relative isolate block py-5 max-md:py-4",
          "before:absolute before:inset-x-[-12px] before:inset-y-2 before:-z-1 before:rounded-xl max-md:before:inset-x-[-8px] max-md:before:inset-y-1.5",
          "hover:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65",
          "pointer-coarse:active:before:bg-ink/[0.05] dark:pointer-coarse:active:before:bg-surface-muted/65",
          "focus-visible:outline-none focus-visible:before:outline-2 focus-visible:before:outline-focus",
        )}
        data-collection-row={row.id}
        onClick={(event) => {
          // Opened here, the project offers its way back; not in a tab of
          // its own.
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return;
          rememberOrigin({
            id: row.id,
            href: location.pathname + location.search,
            title: pageTitle,
          });
        }}
      >
        <span className="flex items-center gap-3 text-xs leading-4.5 text-muted">
          <span className="min-w-0 truncate">{where}</span>
          {(showStatus || row.budgetText) && (
            <span className="ml-auto flex shrink-0 items-center gap-3">
              {showStatus && (
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <i className={cx("size-2 shrink-0 rounded-full", statusTone[row.status].dot)} />
                  {statuses[row.status].label}
                </span>
              )}
              {row.budgetText && (
                <span className="whitespace-nowrap tabular-nums">{row.budgetText}</span>
              )}
            </span>
          )}
        </span>
        <span
          className={cx(
            "mt-1 block text-item leading-5.5 text-pretty text-ink",
            wrapTitle,
          )}
        >
          {row.title}
        </span>
        {row.excerpt && (
          <span className="mt-1 line-clamp-2 text-sm leading-5 text-ink-soft">{row.excerpt}</span>
        )}
        <div className="mt-3.5">
          <PhaseLine timeline={row.timeline} status={row.status} />
        </div>
      </Link>
    </li>
  );
}

/**
 * A bar held at the top as the rows under it pass, a hairline under it.
 * Once held, the page's title rides above it, a quiet line that presses
 * back to the top; until then that line keeps its room, unseen, so nothing
 * moves as it shows. `CollectionList` marks it held (`data-stuck`).
 */
function StickyHead({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="group/head sticky top-0 z-10 -mx-8 max-sm:-mx-4.5" data-sticky-head="">
      {/* The card's surface while held, so what passes shows only below
          the bar; the hairline keeps its room, unseen, until then. */}
      <div className="border-b border-transparent group-data-stuck/head:border-border group-data-stuck/head:bg-surface">
        <div className="pointer-events-none flex px-8 pt-2 max-sm:px-4.5">
          <button
            type="button"
            className="pointer-events-auto invisible -mx-1.5 min-w-0 truncate rounded-md px-1.5 py-0.5 text-left text-ui font-semibold text-ink-soft group-data-stuck/head:visible hover:bg-ink/[0.05] hover:text-ink"
            data-tooltip="Til toppen"
            data-sticky-title=""
            onClick={() => window.scrollTo({ top: 0 })}
          >
            {title}
          </button>
        </div>
        <div className="bg-surface px-8 max-sm:px-4.5">{children}</div>
      </div>
    </div>
  );
}

/**
 * A place's or a category's projects: how many stand where, as a plate whose
 * cells lead to their sections, then the list, by status or sorted. The
 * order chosen is kept in the address (`?sorter=`), so going back to the
 * page finds it as it was left.
 */
export default function CollectionList({
  title,
  rows,
  showCategory,
}: {
  /** The page's title, held at the top once its heading has passed. */
  title: string;
  rows: CollectionRow[];
  showCategory: boolean;
}) {
  const [sort, setSort] = useState<Sort>(defaultSort);
  useLayoutEffect(() => {
    const asked = new URLSearchParams(location.search).get("sorter");
    const found = sorts.find(({ value }) => value === asked);
    // From the address, once it can be read: the server sends the usual order.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (found) setSort(found.value);
  }, []);
  const choose = (next: Sort) => {
    setSort(next);
    const url = new URL(location.href);
    if (next === defaultSort) url.searchParams.delete("sorter");
    else url.searchParams.set("sorter", next);
    history.replaceState(history.state, "", url);
  };

  const counts = useMemo(
    () =>
      Object.fromEntries(
        statusSections.map((status) => [status, rows.filter((row) => row.status === status).length]),
      ) as Record<Status, number>,
    [rows],
  );
  const sorted = useMemo(
    () =>
      [...rows].sort(
        sort === "ferdig"
          ? byYear
          : sort === "nyeste"
            ? byAdded
            : sort === "budsjett"
              ? byBudget
              : byTitle,
      ),
    [rows, sort],
  );

  // Which bars are held at the top: a held bar's top is the view's, one
  // not yet reached is below it. Read once a frame while the page scrolls,
  // not by intersection, whose ratios a bar of fractional height may never
  // bring to whole. Marked on the element, so nothing renders.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const heads = list.current?.querySelectorAll<HTMLElement>("[data-sticky-head]");
    if (!heads?.length) return;
    let frame = 0;
    const mark = () => {
      frame = 0;
      for (const head of heads)
        head.toggleAttribute("data-stuck", head.getBoundingClientRect().top <= 0.5);
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(mark);
    };
    mark();
    window.addEventListener("scroll", soon, { passive: true });
    window.addEventListener("resize", soon);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", soon);
      window.removeEventListener("resize", soon);
    };
  }, [sort]);

  // How many, then the order, as the list's count row.
  const countRow = (
    <div className="flex min-h-11 items-center gap-3" data-count-row="">
      <p className="text-sm text-muted tabular-nums">
        {rows.length} {rows.length === 1 ? "prosjekt" : "prosjekter"}
      </p>
      <ChoiceSelect
        label="Sorter prosjektene"
        value={sort}
        className={cx(sortChoice, "ml-auto")}
        menuAlign="end"
        icon={<ArrowDownUp size={14} />}
        onChange={(value) => choose(value as Sort)}
        options={[...sorts]}
      />
    </div>
  );

  return (
    <>
      {/* How many stand where, as the project page's plate sets it. */}
      <dl
        className="mt-7 grid grid-cols-4 gap-2 max-sm:grid-cols-2"
        data-collection-plate=""
      >
        {statusSections.map((status) => (
          <div
            key={status}
            className="relative isolate min-w-0 rounded-xl bg-surface-muted/70"
          >
            <dt className="flex items-center gap-1.5 px-3 pt-2.5 text-xs whitespace-nowrap text-muted">
              <i
                className={cx("size-2 shrink-0 rounded-full", statusTone[status].dot)}
                aria-hidden="true"
              />
              {statuses[status].label}
            </dt>
            <dd
              className={cx(
                "px-3 pb-2.5 text-xl leading-7 font-semibold tabular-nums",
                counts[status] ? "text-ink" : "text-muted",
              )}
            >
              {counts[status] ? (
                // The whole cell leads to the section, listing by status first.
                <a
                  href={`#${sectionId(status)}`}
                  className="after:absolute after:inset-0 after:-z-1 after:rounded-xl hover:after:bg-ink/[0.05] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-focus"
                  onClick={() => {
                    if (sort !== "status") flushSync(() => choose("status"));
                  }}
                >
                  {counts[status]}
                  <span className="sr-only"> {statuses[status].label.toLocaleLowerCase("nb")}</span>
                </a>
              ) : (
                "0"
              )}
            </dd>
          </div>
        ))}
      </dl>

      {/* The count row, as the list's: how many, then the order. Sorted,
          it heads the list, held at the top as the sections' heads are. */}
      {sort === "status" && <div className="mt-3">{countRow}</div>}

      <div ref={list}>
        {sort === "status" ? (
          statusSections.map((status) => {
            const shown = sorted.filter((row) => row.status === status);
            if (!shown.length) return null;
            const id = sectionId(status);
            return (
              <section key={status} id={id} className="mt-2 first-of-type:-mt-2" aria-labelledby={`${id}-title`}>
                {/* Named as the list's rows name a status: its dot, then
                    the count. */}
                <StickyHead title={title}>
                  <h2
                    id={`${id}-title`}
                    className="flex items-center gap-2.5 pt-2.5 pb-2.5 text-heading text-ink"
                  >
                    <i
                      className={cx("size-2.5 shrink-0 rounded-full", statusTone[status].dot)}
                      aria-hidden="true"
                    />
                    {statuses[status].label}
                    <span className="ml-auto text-sm font-normal text-muted tabular-nums">
                      {shown.length}
                    </span>
                  </h2>
                </StickyHead>
                <ul>
                  {shown.map((row) => (
                    <Row
                      key={row.id}
                      row={row}
                      showStatus={false}
                      showCategory={showCategory}
                      pageTitle={title}
                    />
                  ))}
                </ul>
              </section>
            );
          })
        ) : (
          <>
            <StickyHead title={title}>{countRow}</StickyHead>
            <ul>
              {sorted.map((row) => (
                <Row key={row.id} row={row} showStatus showCategory={showCategory} pageTitle={title} />
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}
