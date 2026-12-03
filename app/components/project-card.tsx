import { Fragment, memo, useState, type MouseEvent } from "react";
import {
  finishYear,
  formatBudget,
  projectHref,
  type ListProject,
  projectPhases,
  projectPhotos,
  projectPlace,
  statuses,
} from "../lib/data";
import type { CardDensity } from "../lib/explore-state";
import { type ProjectNews, unreadCount, unreadSummary } from "../lib/unread";
import { cx } from "../lib/cn";
import { keyboardFocused, statusTone, wrapTitle } from "../lib/ui";
import ImageGallery from "./image-gallery";
import { phaseDate } from "../lib/phase-track";
import { phaseLabels } from "../lib/project-timeline";
import { projectLede } from "../lib/list-project";
import { CommentIcon, SaveIcon } from "./drawn-icons";
import { ConsultationChip } from "./consultation";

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

// Above the stretched card link, for the stat tooltips: a drawn icon and
// its count.
const cardStat = "relative z-1 inline-flex items-center gap-1.25 tabular-nums";
// One line each, so a compact row keeps one height (18 + 2 + 22 + 4 + 18)
// unless its title needs more.
const meta = "flex min-w-0 items-center text-xs leading-4.5 text-muted";
// Expanded: the actions under the photos, quiet: sans, regular, soft until
// hovered; above the card link.
// Under the pointer each washes a step darker than the card behind it, the
// wash reaching past the text so nothing shifts off its edge.
const actionBase = cx(
  "relative z-1 inline-flex h-6 items-center gap-1.5 text-sm leading-5 whitespace-nowrap tabular-nums",
  "[&>svg]:shrink-0",
  "before:absolute before:-inset-x-1.5 before:inset-y-0 before:-z-1 hover:before:bg-ink/[0.07] dark:hover:before:bg-surface-muted",
  "after:absolute after:-inset-x-1.5 after:-inset-y-1.5 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-focus",
);
// Its ink, or the accent once saved.
const actionInk = "text-ink-soft hover:text-ink";
// The hover wash and the card link reach 12px past the text sideways and
// 6px past the padding's content vertically.
const wash = "before:inset-y-1.5";
const reach = "after:inset-y-1.5";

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
      <i className="size-1.5 shrink-0 rounded-none bg-accent" />
      <span aria-hidden="true">{count === 1 ? "1 ny" : `${count} nye`}</span>
      <span className="sr-only">{summary} siden sist</span>
    </span>
  );
}

/** One project in the results list; the whole card opens the project. */
/** Memoized with stable callbacks, so a list change only renders new cards. */
export default memo(function ProjectCard({
  project,
  commentCount,
  density,
  saved,
  offMap = false,
  news,
  onOpen,
  onSave,
  onHover,
}: {
  project: ListProject;
  commentCount: number;
  density: CardDensity;
  saved: boolean;
  /** In the place the map is on but out of its view. */
  offMap?: boolean;
  /** What is new since the user last opened it, for projects they have. */
  news?: ProjectNews;
  onOpen: (id: string, section?: Section) => void;
  onSave: (id: string) => void;
  /** Pointer or keyboard focus entering (true) or leaving the card. */
  onHover?: (id: string, hovering: boolean) => void;
}) {
  const expanded = density === "expanded";
  const lede = expanded && projectLede(project);
  const fresh = news && unreadCount(news) > 0 ? news : undefined;
  const hasPhotos = projectPhotos(project).length > 0;
  // Expanded: its phases by the timeline's names and years, the one it's
  // in among them however it's dated; other undated ones left out. The
  // one it's in, undated, takes the status's name ("Under bygging").
  const phases = projectPhases(project);
  const now = phases.indexOf(project.status);
  const steps = phases.flatMap((phase, index) => {
    const year = phaseDate(project, phase).slice(0, 4);
    if (!year && index !== now) return [];
    return [
      {
        phase,
        year,
        label:
          index === now && !year ? statuses[phase].label : phaseLabels[phase],
        when: index < now ? "past" : index === now ? "now" : "next",
      },
    ];
  });
  const [photosMounted, setPhotosMounted] = useState(expanded);
  if (expanded && !photosMounted) setPhotosMounted(true);
  const title = (
    <h2
      className={cx(
        "mt-0.5 text-item leading-5.5 text-pretty text-ink",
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
          "after:absolute after:inset-x-[-8px] after:rounded-xl",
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
            expanded ? undefined : "line-clamp-3",
            "narrow:line-clamp-2",
          )}
          data-tooltip-clip=""
        >
          {project.title}
        </span>
      </a>
    </h2>
  );
  // The status in words; its mark is the band down the row's edge.
  const status = (
    <span className="min-w-0 whitespace-nowrap">
      {statuses[project.status].label}
    </span>
  );
  const year = finishYear(project);
  const budget = project.budget ? formatBudget(project.budget) : undefined;
  // The plate's values without their names, in one quiet line parted by
  // faint hairlines; a year or budget the project lacks drops out.
  const figures = (
    <span className="flex min-w-0 items-center overflow-hidden whitespace-nowrap [&>*+*]:ml-2.5 [&>*+*]:border-l [&>*+*]:border-border [&>*+*]:pl-2.5">
      {status}
      {year && <span className="font-mono tabular-nums">{year}</span>}
      {budget && <span className="font-mono tabular-nums">{budget}</span>}
    </span>
  );
  // A programme's mark, at the place line's end, set as the place is: how
  // many sections it's made of.
  const sectionCount = project.programme ? (project.sections?.length ?? 0) : 0;
  const programmeMark = project.programme && (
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
        // The same padding in both densities, so the place and title stay
        // put when switching.
        // Room on the left for the status band.
        "relative isolate border-b border-border py-3.5 pl-4.5 max-md:py-3",
        !expanded && "flex items-center gap-4 max-md:gap-3",
        // Hover wash bleeds slightly past the text edge, like a list row.
        // Instant, so moving down the list reads as a pointer, not a fade.
        "before:absolute before:inset-x-[-8px] before:-z-1 before:rounded-xl",
        wash,
        // As dark as the other hovers in light mode; a touch shows it too.
        "hover:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65",
        "pointer-coarse:active:before:bg-ink/[0.05] dark:pointer-coarse:active:before:bg-surface-muted/65",
        // Its height remembered as laid out (until then the mean of its
        // kind, with photos and without), for whenever it skips its layout:
        // out of the map's view, or out of sight while the sidebar is
        // dragged wider or narrower (`data-resizing`, see globals.css).
        // The margin keeps the hover wash, which bleeds past the row, and
        // focus rings from being clipped then.
        "[overflow-clip-margin:12px]",
        expanded
          ? "[contain-intrinsic-size:auto_290px]"
          : "[contain-intrinsic-size:auto_93px]",
        // Out of sight, these rows skip paint and hit tests: a place can
        // list many more of them than the map shows.
        offMap && "[content-visibility:auto]",
      )}
      data-card-id={project.id}
      data-off-map={offMap || undefined}
      data-density={density}
      data-unread={fresh ? true : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") onHover?.(project.id, true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") onHover?.(project.id, false);
      }}
      // From the keyboard only: a tap focuses the card too.
      onFocus={(event) => {
        if (keyboardFocused(event.target)) onHover?.(project.id, true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          onHover?.(project.id, false);
      }}
    >
      {/* The card link and its wash stop short of the row's edges; this
          catches presses on the strip between cards, which hovers them. */}
      <span
        aria-hidden="true"
        className="absolute inset-x-[-8px] inset-y-0 cursor-pointer"
        data-card-gap=""
        data-press=""
        onClick={() => onOpen(project.id)}
      />
      {/* The status, as a band of its mark's hatching down the row's
          edge: it scans down the list as a drawing's revision column, and
          reads without colour. */}
      <i
        aria-hidden="true"
        className={cx(
          statusTone[project.status].mark,
          "absolute top-4 bottom-4 left-0 h-auto w-1.5 max-md:top-3.5 max-md:bottom-3.5",
        )}
        data-status-band={project.status}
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
              then the phases in order, the one it's in set in ink, where
              the compact row has the status and the year it's done. */}
          <p
            className="mt-1 text-xs leading-4.5 text-muted"
            data-phase-line=""
          >
            {budget && (
              <span className="mr-2.5 inline-block border-r border-border pr-2.5 font-mono whitespace-nowrap text-ink-soft tabular-nums">
                {budget}
              </span>
            )}
            {steps.map(({ phase, year, label, when }, index) => (
              <Fragment key={phase}>
                {index > 0 && (
                  <span aria-hidden="true" className="px-1.5">
                    →
                  </span>
                )}
                <span
                  className={cx(
                    "whitespace-nowrap",
                    when === "now" && "font-medium text-ink",
                  )}
                  data-phase={phase}
                  data-current={when === "now" || undefined}
                >
                  {label}
                  {year && (
                    <>
                      {" "}
                      <span
                        className={cx(
                          "font-mono tabular-nums",
                          when !== "now" && "text-ink-soft",
                        )}
                      >
                        {year}
                      </span>
                    </>
                  )}
                </span>
              </Fragment>
            ))}
          </p>
          {lede && (
            <p className="mt-1.5 line-clamp-2 text-sm leading-5 text-ink-soft">
              {lede}
            </p>
          )}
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
          <div
            className={cx(meta, "mt-1 cursor-pointer")}
            data-press=""
            onClick={() => onOpen(project.id)}
          >
            {figures}
            {/* The figures give way, so the counts always show. */}
            <span className="ml-auto flex shrink-0 items-center gap-x-3.5 pl-3 max-md:gap-x-3">
            <ConsultationChip project={project} />
            {commentCount > 0 && (
              <span className={cardStat} data-tooltip={commentLabel}>
                <CommentIcon size={14} aria-hidden="true" />
                {commentCount}
                <span className="sr-only">{` ${commentWord}`}</span>
              </span>
            )}
            </span>
          </div>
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
            hasPhotos ? "mt-1.5" : "mt-2.5",
          )}
        >
          {/* Shown with none too, as a way into the discussion. */}
          <button
            type="button"
            className={cx(actionBase, commentCount === 0 ? "text-muted hover:text-ink" : actionInk)}
            aria-label={commentLabel}
            data-press=""
            // Named here, or in its tooltip where the word gives way.
            data-tooltip={commentLabel}
            onClick={() => onOpen(project.id, "discussion")}
          >
            <CommentIcon size={16} aria-hidden="true" />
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
              actionBase,
              "ml-auto",
              saved ? "text-accent hover:text-accent-strong" : actionInk,
            )}
            aria-pressed={saved}
            data-save=""
            data-press=""
            data-tooltip={saved ? "Fjern fra lagrede" : undefined}
            onClick={() => onSave(project.id)}
          >
            <SaveIcon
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
    // The gallery's count dips below its frame between the actions, so it
    // keeps no room of its own under it.
    <div className="relative z-1 mt-3 [&_figure]:pb-0" hidden={hidden}>
      <ImageGallery
        images={photos}
        label={`Bilder av ${project.title}`}
        // The gallery's default sizes, as in the project's own gallery, so
        // opening it reuses the file.
        className="photo-3-2"
        decoding="sync"
        onPress={() => onOpen(project.id)}
      />
    </div>
  );
}
