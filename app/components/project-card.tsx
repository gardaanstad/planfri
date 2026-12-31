import { Fragment, memo, useState, type MouseEvent } from "react";
import {
  finishYear,
  formatBudget,
  formatDayMonth,
  projectHref,
  type ListProject,
  projectPhotos,
  projectPlace,
  statuses,
} from "../lib/data";
import type { CardDensity } from "../lib/explore-state";
import { type ProjectNews, unreadCount, unreadSummary } from "../lib/unread";
import { cx } from "../lib/cn";
import { budgetDrift, budgetDriftText } from "../lib/drift";
import { latestPost, standingNews } from "../lib/project-news";
import { clampRoom, keyboardFocused, rowReach, statusTone, wrapTitle } from "../lib/ui";
import { lazyPart } from "./lazy-part";
import { storedDensity } from "../lib/explore-state";
import { nowIndex, standingLabel, stepLabels } from "../lib/timeline";
import { projectLede } from "../lib/list-project";
import { programmeBudget, programmeSince } from "../lib/programmes";
import { ArrowRight, Bookmark, MessageCircle } from "lucide-react";
import { ConsultationChip } from "./consultation";
import { useToday } from "./relative-time";

/** Where the project is: its name alone, no pin. */
function Place({ project }: { project: ListProject }) {
  return <span className="min-w-0 truncate">{projectPlace(project)}</span>;
}

/**
 * A press on a card's link opens the project in the explorer; with a
 * modifier key or the middle button, the browser opens its page.
 */
export function openInPlace(
  event: MouseEvent<HTMLAnchorElement>,
  open: () => void,
) {
  if (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  event.preventDefault();
  open();
}

type Section = "discussion" | "updates";
/** Where a project opens: a section, or an update or comment in it. */
export type CardTarget = Section | { updateId?: string; commentId?: string };

// Above the stretched card link, for the stat tooltips.
const cardStat = "relative z-1 inline-flex items-center gap-1.25 tabular-nums";
// One line each, so a compact row keeps one height (18 + 4 + 22 + 4 + 18)
// unless its title needs more.
const meta = "flex min-w-0 items-center text-xs leading-4.5 text-muted";
// Expanded: the actions under the photos, quiet until hovered; above the
// card link.
// No fill, so nothing shifts off the text edge; the hit area reaches past it.
const action = cx(
  "relative z-1 inline-flex h-6 items-center gap-1.5 text-ui font-medium whitespace-nowrap tabular-nums",
  "[&>svg]:shrink-0",
  "after:absolute after:-inset-x-1.5 after:-inset-y-1.5 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-focus",
);
// The hover wash and the card link reach 12px past the text sideways (8px
// on phones), 2px short of the row's edge (`rowReach`), and stop 8px short
// of the rules above and below it (6px on phones), its own being 1px of it.
const wash =
  "before:inset-x-0.5 before:top-2 before:bottom-2.25 max-md:before:top-1.5 max-md:before:bottom-1.75";
const reach =
  "after:inset-x-0.5 after:top-2 after:bottom-2.25 max-md:after:top-1.5 max-md:after:bottom-1.75";
// A programme's section in its card: a row of its own, washed as the card
// is on hover, over the card's (in dark mode a light veil, as the card's
// `surface-muted` would hardly show on itself), 8px past the text (6px on
// phones).
const stop = cx(
  "group/stop relative flex gap-2.5 text-ui font-medium text-ink no-underline outline-none",
  "before:absolute before:inset-y-0 before:-inset-x-2 before:-z-1 before:rounded-lg max-md:before:-inset-x-1.5",
  "hover:before:bg-ink/[0.05] dark:hover:before:bg-ink/[0.06]",
  "pointer-coarse:active:before:bg-ink/[0.05] dark:pointer-coarse:active:before:bg-ink/[0.06]",
  "focus-visible:before:outline-2 focus-visible:before:outline-focus",
);

/**
 * From a status's dot down and into the news under it, as a reply hangs from
 * what it answers. A path, not a border, which browsers snap to whole pixels,
 * half of one off the dot: its stroke runs down the dot's middle (4px in) and
 * lands on the middle of the news' line (9px up), 3px clear of the dot and 4
 * of the words: closer, it reads as a dash before the date. Laid over the dot's line and the news' (`top-*` is 3px under the
 * dot), it's as long as they're apart, steps that wrap included.
 */
function NewsElbow({ className }: { className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx("pointer-events-none absolute bottom-0 left-0 w-3.5 overflow-hidden", className)}
      data-news-elbow=""
    >
      <svg width="14" height="80" fill="none" className="absolute bottom-0 left-0 stroke-border-strong">
        <path d="M4 0V67a4 4 0 0 0 4 4h2" />
      </svg>
    </span>
  );
}

/**
 * What is new since the user last opened the project: a dot and a count in
 * the accent colour, at the end of the stats, with the details on hover.
 */
export function UnreadMark({
  news,
  className,
}: {
  news: ProjectNews;
  className?: string;
}) {
  const count = unreadCount(news);
  const summary = unreadSummary(news);
  return (
    <span
      className={cx(
        "relative z-1 inline-flex shrink-0 items-center gap-1.25 font-medium whitespace-nowrap text-accent-strong tabular-nums",
        className,
      )}
      data-tooltip={summary}
      data-unread-mark=""
    >
      <i className="size-1.5 shrink-0 rounded-full bg-accent" />
      <span aria-hidden="true">{count === 1 ? "1 ny" : `${count} nye`}</span>
      <span className="sr-only">{summary} siden sist</span>
    </span>
  );
}

/**
 * A programme's sections in its card, in its order: stops on a line, each
 * its status's dot, its title and the year it's done, opening it in place.
 * Compact, a row each, the year after the title; expanded, the year under
 * it, "Ferdig 2033".
 */
function SectionStops({
  programme,
  sections,
  expanded,
  onOpen,
}: {
  programme: ListProject;
  sections: ListProject[];
  expanded: boolean;
  onOpen: (id: string) => void;
}) {
  return (
    // Above the card link, as its own links.
    <ol
      className="relative z-1 mt-1.5"
      aria-label={`Delstrekninger i ${programme.title}`}
      data-card-sections=""
    >
      {sections.map((section, index) => {
        const year = finishYear(section);
        const first = index === 0;
        const last = index === sections.length - 1;
        return (
          <li
            key={section.id}
            className={cx(
              // The line through the dots, from the first to the last: on
              // the title's line, the middle of a compact row, 14px down an
              // expanded one (18px on a coarse pointer).
              "relative before:absolute before:left-[3.5px] before:w-px before:bg-border-strong",
              expanded
                ? cx(
                    first ? "before:top-3.5 pointer-coarse:before:top-4.5" : "before:top-0",
                    last
                      ? "before:h-3.5 pointer-coarse:before:h-4.5"
                      : "before:bottom-0",
                    first && last && "before:hidden",
                  )
                : cx(
                    first ? "before:top-1/2" : "before:top-0",
                    last ? "before:bottom-1/2" : "before:bottom-0",
                  ),
            )}
            data-section-id={section.id}
          >
            <a
              href={projectHref(section.id, section.slug)}
              className={cx(
                stop,
                expanded
                  ? "items-start py-1 pointer-coarse:py-2"
                  : "h-7 items-center pointer-coarse:h-9",
              )}
              data-press=""
              data-tooltip={section.title}
              data-tooltip-delay="long"
              onClick={(event) => openInPlace(event, () => onOpen(section.id))}
            >
              <i
                className={cx(
                  "relative",
                  statusTone[section.status].mark,
                  // Centred on the title's 20px line.
                  expanded && "mt-1.5",
                )}
              />
              {expanded ? (
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="min-w-0 truncate leading-5" data-tooltip-clip="">
                    {section.title}
                  </span>
                  <span className="sr-only">{`, ${statuses[section.status].label}`}</span>
                  {year && (
                    <span className="text-xs leading-4 font-normal text-muted tabular-nums">
                      {`Ferdig ${year}`}
                    </span>
                  )}
                </span>
              ) : (
                <span className="flex min-w-0 flex-1 items-center gap-0.5">
                  <span className="min-w-0 truncate" data-tooltip-clip="">
                    {section.title}
                  </span>
                  <span className="sr-only">{`, ${statuses[section.status].label}`}</span>
                  {/* The year right after the title. */}
                  {year && (
                    <span className="shrink-0 pl-0.5 text-xs font-normal text-muted tabular-nums before:pr-1 before:content-['·']">
                      {year}
                    </span>
                  )}
                </span>
              )}
            </a>
          </li>
        );
      })}
    </ol>
  );
}

/** What a card is hovered or focused for: a section in it, else itself. */
function hoveredIn(target: EventTarget | null, project: ListProject) {
  const section =
    target instanceof Element
      ? target.closest<HTMLElement>("[data-section-id]")?.dataset.sectionId
      : undefined;
  return section ?? project.id;
}

/**
 * Where a project stands, as a state it's in: "Under planlegging", "Under
 * bygging", "Lagt på is", not when the step began ("Planstart").
 */
function standing(project: ListProject) {
  return project.status === "planned" && !project.shelved
    ? "Under planlegging"
    : standingLabel(project);
}

/**
 * The word before the year the step it's in began: " siden" for a state
 * that lasts ("Under bygging siden 2020"); none for a proposal or a project
 * done ("Ferdigstilt 2020").
 */
function sinceWord(project: ListProject) {
  return project.status === "planned" ||
    project.status === "construction" ||
    project.shelved
    ? " siden"
    : "";
}

/** One project in the results list; the whole card opens the project. */
/** Memoized with stable callbacks, so a list change only renders new cards. */
export default memo(function ProjectCard({
  project,
  commentCount,
  density,
  saved,
  sections,
  news,
  otherYear = false,
  onOpen,
  onSave,
  onHover,
  onPrefetch,
}: {
  project: ListProject;
  commentCount: number;
  density: CardDensity;
  saved: boolean;
  /** A programme's sections, listed in its card: its row stands for them. */
  sections?: ListProject[];
  /** What is new since the user last opened it, for projects they have. */
  news?: ProjectNews;
  /** The list shows another year (Tidsreise): what's new now isn't told. */
  otherYear?: boolean;
  onOpen: (id: string, section?: Section) => void;
  onSave: (id: string) => void;
  /** Pointer or keyboard focus entering (true) or leaving the card. */
  onHover?: (id: string, hovering: boolean) => void;
  /** A touch landing on it, which may be about to open it. */
  onPrefetch?: (id: string) => void;
}) {
  const expanded = density === "expanded";
  const day = useToday();
  const today = otherYear ? null : day;
  const lede = expanded && projectLede(project);
  const fresh = news && unreadCount(news) > 0 ? news : undefined;
  // Expanded: two of its steps and their years, the ones that matter: the
  // one it's in, however it's dated, then Byggestart while that's ahead and
  // dated, else the last dated ahead (most often Ferdig). The one it's in
  // reads as where it stands ("Under planlegging siden 2024"), those ahead
  // by the timeline's names.
  const timeline = project.timeline;
  const now = nowIndex(timeline);
  const labels = stepLabels(timeline);
  const dated = timeline.flatMap((step, index) => {
    const year = (step.date ?? "").slice(0, 4);
    if (!year && index !== now) return [];
    return [
      {
        id: step.id,
        phase: step.phase,
        year,
        label:
          index !== now
            ? labels[index]
            : year
              ? `${standing(project)}${sinceWord(project)}`
              : standing(project),
        when: index < now ? "past" : index === now ? "now" : "next",
      },
    ];
  });
  const current = dated.find((step) => step.when === "now");
  // Before building starts, when it starts says the most; after, when it's
  // done.
  const building = dated.find(
    (step) => step.phase === "construction" && step.when === "next",
  );
  const last = dated.at(-1);
  const then = building ?? (last && last.when === "next" ? last : undefined);
  // A programme with no year it's done says since when it's been where it
  // is, "Under bygging siden 2020", and no more.
  const since = programmeSince(project);
  const steps = since
    ? [{ id: "since", phase: project.status, year: since, label: `${standing(project)}${sinceWord(project)}`, when: "now" }]
    : [...(current ? [current] : []), ...(then ? [then] : [])];
  const [photosMounted, setPhotosMounted] = useState(expanded);
  if (expanded && !photosMounted) setPhotosMounted(true);
  const title = (
    <h2
      className={cx(
        "mt-1 text-item leading-5.5 text-pretty text-ink",
        wrapTitle,
      )}
    >
      {/* Stretched over the whole card; other controls sit above it. A
          link, so it can open in a new tab or be copied. */}
      <a
        href={projectHref(project.id, project.slug)}
        className={cx(
          // Top-aligned: as an inline-block that clips its lines, it would
          // sit on the heading's baseline and add the descent below it,
          // pushing the stats 6px down.
          "text-left align-top text-inherit no-underline outline-none",
          "after:absolute after:rounded-xl",
          reach,
          "focus-visible:after:outline-2 focus-visible:after:outline-focus",
        )}
        aria-label={`${project.title} · ${project.city}${fresh ? ` · ${unreadSummary(fresh)}` : ""}`}
        data-press=""
        // Whole, when the compact title is cut short.
        data-tooltip={expanded ? undefined : project.title}
        data-tooltip-delay="long"
        data-card-link=""
        onClick={(event) => openInPlace(event, () => onOpen(project.id))}
      >
        {/* Compact: up to three lines, then an ellipsis; in a narrow
            sidebar, two in either view. */}
        <span
          className={cx(
            // A block in both views, so its room above (`clampRoom`) is
            // the same and the title stays put as they switch.
            expanded ? "block" : "line-clamp-3",
            "narrow:line-clamp-2",
            clampRoom,
          )}
          data-tooltip-clip=""
        >
          {project.title}
        </span>
      </a>
    </h2>
  );
  // What moved it up "Aktuelt": when it came to where it stands, if that's
  // lately, and its newest post while that's news.
  const lately = project.programme ? undefined : standingNews(project, today);
  const post = latestPost(project, today);
  // The status: its dot, then its name; a programme's name alone, its
  // sections' dots under it saying the rest.
  const status = (
    <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap">
      {!project.programme && (
        <i className={cx("size-2 shrink-0 rounded-full", statusTone[project.status].dot)} />
      )}
      {standingLabel(project)}
      {since ? ` siden ${since}` : lately && ` ${lately}`}
    </span>
  );
  // Done lately, the month says the year.
  const year = lately && project.status === "completed" ? undefined : finishYear(project);
  const budgetFigure = programmeBudget(project, sections ?? []);
  const budget = budgetFigure ? formatBudget(budgetFigure) : undefined;
  // How far its own budget has moved, as its page says it; a sum has no history.
  const drift = budget && project.budget ? budgetDrift(project) : undefined;
  const moved = drift && budgetDriftText(drift);
  // The plate's values without their names, in one quiet line parted by
  // middle dots; a year or budget the project lacks drops out.
  const figures = (
    <span className="flex min-w-0 items-center overflow-hidden whitespace-nowrap tabular-nums">
      {status}
      {year && <span className="before:px-1 before:content-['·']">{year}</span>}
      {budget && <span className="before:px-1 before:content-['·']">{budget}</span>}
      {moved && (
        // Above the card link, for its tooltip.
        <span className="relative z-1 pl-1" data-tooltip={`Budsjettet: ${moved}`} data-budget-moved="">
          {moved.split(" siden ")[0]}
        </span>
      )}
    </span>
  );
  // The post on one line, its day first, in line with the status's name and
  // led to from its dot (`NewsElbow`); a programme has no dot to lead from.
  const led = post && !project.programme;
  const newsLine = post && (
    <p
      className={cx(
        "truncate text-xs leading-4.5 text-ink-soft",
        // 22px from the dot's middle to its own in either view: the steps'
        // line is 2px taller than the compact row's.
        expanded ? "mt-0.75" : "mt-1",
        led && "pl-3.5",
      )}
      data-card-news=""
    >
      <span className="text-muted">{formatDayMonth(post.date)}:</span> {post.title}
    </p>
  );
  const stepLine = steps.map(({ id, phase, year, label, when }, index) => (
    <Fragment key={id}>
      {index > 0 && (
        <ArrowRight size={12} aria-hidden="true" className="shrink-0" />
      )}
      <span
        className={cx(
          "inline-flex items-center gap-1.5 whitespace-nowrap",
          when === "now" && "font-medium text-ink",
        )}
        data-phase={phase}
        data-current={when === "now" || undefined}
      >
        {when === "now" && !project.programme && (
          <i
            aria-hidden="true"
            className={cx(
              "size-2 shrink-0 rounded-full",
              statusTone[project.status].dot,
              // Out in the room its line keeps for it.
              led && "-ml-3.5",
            )}
          />
        )}
        <span>
          {label}
          {year && (
            <>
              {" "}
              <span
                className={cx(
                  "tabular-nums",
                  when !== "now" && "text-ink-soft",
                )}
              >
                {year}
              </span>
            </>
          )}
        </span>
      </span>
    </Fragment>
  ));
  const stops = sections?.length ? (
    <SectionStops
      programme={project}
      sections={sections}
      expanded={expanded}
      onOpen={onOpen}
    />
  ) : null;
  // A programme's mark, at the place line's end, set as the place is: how
  // many sections it's made of, where they aren't listed under it.
  const sectionCount = project.programme ? (project.sections?.length ?? 0) : 0;
  const programmeMark = project.programme && !stops && (
    <span
      className="shrink-0 whitespace-nowrap tabular-nums"
      data-programme-mark=""
    >
      {sectionCount === 1 ? "1 delstrekning" : `${sectionCount} delstrekninger`}
    </span>
  );
  const commentWord = commentCount === 1 ? "kommentar" : "kommentarer";
  const commentLabel =
    commentCount === 0 ? "Ingen kommentarer" : `${commentCount} ${commentWord}`;

  return (
    <li
      className={cx(
        // All it draws lies within it, its wash and its rule too: out of
        // sight it skips its layout (see globals.css), which clips it.
        "relative isolate",
        rowReach,
        // The same padding in both densities, so the place and title stay
        // put when switching; 1px more at the foot, for its rule (below).
        "pt-4 max-md:pt-3.5",
        !expanded && "flex items-center gap-4 max-md:gap-3",
        // A compact row ending on its sections sits as close to the card's
        // wash at the foot as at the sides: 4px (2px on phones).
        !expanded && stops ? "pb-3.25 max-md:pb-2.25" : "pb-4.25 max-md:pb-3.75",
        // Hover wash bleeds slightly past the text edge, like a list row.
        // Instant, so moving down the list reads as a pointer, not a fade.
        "before:absolute before:-z-1 before:rounded-xl",
        wash,
        // As dark as the other hovers in light mode; a touch shows it too.
        "hover:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65",
        "pointer-coarse:active:before:bg-ink/[0.05] dark:pointer-coarse:active:before:bg-surface-muted/65",
        // Its height remembered as laid out (until then the mean of its
        // kind, with photos and without), for whenever it skips its layout,
        // out of sight (see globals.css).
        expanded
          ? "[contain-intrinsic-size:auto_300px]"
          : "[contain-intrinsic-size:auto_99px]",
      )}
      data-card-id={project.id}
      data-density={density}
      data-unread={fresh ? true : undefined}
      // Over rather than enter: where what was under the pointer has gone (a
      // panel closed, the still map as the live one comes), the browser says
      // the pointer came from what's around it, and React, waiting for it
      // to leave that, would miss the card. A programme's section is its own.
      onPointerOver={(event) => {
        if (event.pointerType === "mouse")
          onHover?.(hoveredIn(event.target, project), true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse")
          // What of it was left: React's own target is always the card.
          onHover?.(hoveredIn(event.nativeEvent.target, project), false);
      }}
      // A touch has no hover to read ahead on: what it opens is read from
      // the moment it lands, a tap's tenth of a second or so before it opens
      // (its record and comments, a few kB: a finger landing to scroll the
      // list reads them too).
      onPointerDown={(event) => {
        if (event.pointerType !== "mouse") onPrefetch?.(hoveredIn(event.target, project));
      }}
      // From the keyboard only: a tap focuses the card too.
      onFocus={(event) => {
        if (keyboardFocused(event.target))
          onHover?.(hoveredIn(event.target, project), true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          onHover?.(hoveredIn(event.target, project), false);
      }}
    >
      {/* The card link and its wash stop short of the row's edges; this
          catches presses on the strip between cards, which hovers them. */}
      <span
        aria-hidden="true"
        className="absolute inset-x-0.5 top-0 bottom-px cursor-pointer"
        data-card-gap=""
        data-press=""
        onClick={() => onOpen(project.id)}
      />
      {/* The rule under it, a thing of its own: a phone's sheet moves the
          list as one as it widens and lengthens just the rules, where rows
          drawing their own had each part of them moved (sheet-shape.ts). */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-3.5 bottom-0 h-px bg-border max-md:inset-x-2.5"
        data-sheet-rule=""
      />
      {/* Compact rows have no photos. The expanded view's mount the first
          time it shows, so the compact list neither renders nor fetches
          them; once shown they stay mounted, hidden in the compact view, so
          switching back shows them as they were rather than loading them
          anew. */}
      {expanded && (
        <Fragment key="head">
          <p className={cx(meta, "gap-1")}>
            <Place project={project} />
            <span className="ml-auto flex shrink-0 items-center gap-3 pl-2">
              <ConsultationChip project={project} />
              {programmeMark}
            </span>
          </p>
          {title}
          {/* One line for the budget, the status and the years: the
              budget first, as it keeps its width and the phases don't,
              then the phase it's in, set in ink, and the last, where
              the compact row has the status and the year it's done. */}
          <div
            // A row, so the arrows and dots centre on the words, with room
            // for their descenders.
            className={cx("mt-1 flex gap-x-1.5 text-xs leading-5 text-muted", led ? "items-start" : "flex-wrap items-center")}
            data-phase-line=""
          >
            {budget && (
              <>
                <span className="whitespace-nowrap text-ink-soft tabular-nums">
                  {budget}
                </span>
                {steps.length > 0 && <span aria-hidden="true">·</span>}
              </>
            )}
            {led ? (
              // The post under the steps, the way to it down from the dot,
              // clear of steps that wrap.
              <div className="relative min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-1.5 pl-3.5">{stepLine}</div>
                {newsLine}
                <NewsElbow className="top-4.25" />
              </div>
            ) : (
              stepLine
            )}
          </div>
          {!led && newsLine}
          {lede && (
            // Further from the news than the news is from its status.
            <p className={cx("line-clamp-2 text-sm leading-5 text-ink-soft", post ? "mt-2.5" : "mt-1.5")}>
              {lede}
            </p>
          )}
          {stops}
        </Fragment>
      )}
      {!expanded && (
        <div key="text" className="min-w-0 flex-1">
          <p className={cx(meta, "gap-1")}>
            <Place project={project} />
            {/* The place gives way, so this fits at any width. */}
            {(programmeMark || fresh) && (
              <span className="ml-auto flex shrink-0 items-center gap-3 pl-2">
                {programmeMark}
                {fresh && <UnreadMark news={fresh} />}
              </span>
            )}
          </p>
          {title}
          {/* Stats sit above the card link for their tooltips; forward clicks. */}
          <div className="relative mt-1">
          <div
            // As tall with a deadline's chip in it as without.
            className={cx(meta, "h-4.5 cursor-pointer")}
            data-press=""
            onClick={() => onOpen(project.id)}
          >
            {figures}
            {/* The figures give way, so the counts always show. */}
            <span className="ml-auto flex shrink-0 items-center gap-x-3.5 pl-3 max-md:gap-x-3">
            <ConsultationChip project={project} />
            {commentCount > 0 && (
              <span className={cardStat} data-tooltip={commentLabel}>
                <MessageCircle size={14} aria-hidden="true" />
                {commentCount}
                <span className="sr-only">{` ${commentWord}`}</span>
              </span>
            )}
            </span>
          </div>
          {newsLine}
          {led && <NewsElbow className="top-4" />}
          </div>
          {stops}
        </div>
      )}
      {photosMounted && (
        <Photos
          key="photos"
          project={project}
          onOpen={onOpen}
          hidden={!expanded}
        />
      )}
      {expanded && (
        // Under a photo, close up to it, either side of the gallery's count
        // where it dips below the frame.
        <div
          key="actions"
          className={cx(
            "flex items-center gap-4",
            "mt-3",
          )}
        >
          {/* Shown with none too, as a way into the discussion. */}
          <button
            type="button"
            className={cx(action, "text-muted hover:text-ink")}
            aria-label={commentLabel}
            data-press=""
            // Named here, or in its tooltip where the word gives way.
            data-tooltip={commentLabel}
            onClick={() => onOpen(project.id, "discussion")}
          >
            <MessageCircle size={16} aria-hidden="true" />
            {commentCount === 0 ? (
              <span>
                <span className="hidden max-[359px]:inline narrow:inline">0</span>
                <span
                  className="max-[359px]:hidden narrow:hidden"
                  data-tooltip-label=""
                >
                  Ingen kommentarer
                </span>
              </span>
            ) : (
              <span>
                {commentCount}
                <span
                  className="max-[359px]:hidden narrow:hidden"
                  data-tooltip-label=""
                >{` ${commentWord}`}</span>
              </span>
            )}
          </button>
          {fresh && <UnreadMark news={fresh} className="text-ui" />}
          <button
            type="button"
            className={cx(
              action,
              "ml-auto",
              saved
                ? "text-accent hover:text-accent-strong"
                : "text-muted hover:text-ink",
            )}
            aria-pressed={saved}
            data-save=""
            data-press=""
            data-tooltip={saved ? "Fjern fra lagrede" : undefined}
            onClick={() => onSave(project.id)}
          >
            <Bookmark
              size={16}
              fill={saved ? "currentColor" : "none"}
              aria-hidden="true"
            />
            {saved ? "Lagret" : "Lagre"}
          </button>
        </div>
      )}
    </li>
  );
});

// The gallery, for the expanded view's photos alone, which the server
// never draws (the view is kept in this browser): loaded as the view is
// chosen, at once when it's the one kept.
const galleryPart = lazyPart(() => import("./image-gallery"));
const ImageGallery = galleryPart.component((gallery) => gallery.default);
if (typeof window !== "undefined" && storedDensity() === "expanded")
  void galleryPart.load().catch(() => {});

/** Expanded: every photo, full width; nothing when the project has none. */
function Photos({
  project,
  onOpen,
  hidden,
}: {
  project: ListProject;
  onOpen: (id: string) => void;
  /** Kept mounted in the compact view, so expanding shows them at once. */
  hidden: boolean;
}) {
  const photos = projectPhotos(project);
  if (photos.length === 0) return null;
  return (
    // Above the card link, so the photos page; a press opens the project.
    <div className="relative z-1 mt-3" hidden={hidden}>
      <ImageGallery
        images={photos}
        label={`Bilder av ${project.title}`}
        // The gallery's default sizes, as in the project's own gallery, so
        // opening it reuses the file.
        className="photo-3-2 rounded-lg"
        decoding="sync"
        onPress={() => onOpen(project.id)}
      />
    </div>
  );
}
