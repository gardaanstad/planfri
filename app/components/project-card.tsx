import { Fragment, memo, useState, type MouseEvent } from "react";
import Image from "next/image";
import { Bookmark, Layers, MapPin, Megaphone, MessageCircle } from "lucide-react";
import {
  finishYear,
  formatDate,
  projectPosts,
  hasPhoto,
  projectHref,
  type Project,
  projectPhotos,
  projectPlace,
  statuses,
} from "../lib/data";
import type { CardDensity } from "../lib/explore-state";
import { type ProjectNews, unreadCount, unreadSummary } from "../lib/unread";
import { cn } from "../lib/cn";
import { keyboardFocused, statusTone, wrapTitle } from "../lib/ui";
import ImageGallery, { thumbSize } from "./image-gallery";
import { ConsultationChip } from "./consultation";

/** Where the project is. */
function Place({ project }: { project: Project }) {
  return (
    <>
      <MapPin size={14} className="shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{projectPlace(project)}</span>
    </>
  );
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
// Expanded: the counts under the photos, quiet until hovered; above the
// card link.
// No fill, so nothing shifts off the text edge; the hit area reaches past it.
const action = cn(
  "relative z-1 inline-flex h-6 items-center gap-1.5 text-ui font-medium text-muted tabular-nums",
  "hover:text-ink [&>svg]:shrink-0",
  "after:absolute after:-inset-x-1.5 after:-inset-y-1.5 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-focus",
);
// The hover wash and the card link reach 12px past the text sideways and
// 8px past the padding's content vertically.
const wash = "before:inset-y-2 max-md:before:inset-y-1.5";
const reach = "after:inset-y-2 max-md:after:inset-y-1.5";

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
      className={cn(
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

/** One project in the results list; the whole card opens the project. */
/** Memoized with stable callbacks, so a list change only renders new cards. */
export default memo(function ProjectCard({
  project,
  commentCount,
  density,
  saved,
  offMap = false,
  first = false,
  news,
  onOpen,
  onSave,
  onHover,
}: {
  project: Project;
  commentCount: number;
  density: CardDensity;
  saved: boolean;
  /** In the place the map is on but out of its view. */
  offMap?: boolean;
  /**
   * Among the first rows, in sight as the page loads: its thumbnail is
   * fetched ahead of the scripts rather than after them.
   */
  first?: boolean;
  /** What is new since the user last opened it, for projects they have. */
  news?: ProjectNews;
  onOpen: (id: string, section?: Section) => void;
  onSave: (id: string) => void;
  /** Pointer or keyboard focus entering (true) or leaving the card. */
  onHover?: (id: string, hovering: boolean) => void;
}) {
  const updates = projectPosts(project);
  const expanded = density === "expanded";
  const fresh = news && unreadCount(news) > 0 ? news : undefined;
  const [photosMounted, setPhotosMounted] = useState(expanded);
  if (expanded && !photosMounted) setPhotosMounted(true);
  const title = (
    <h2
      className={cn(
        "mt-1 text-item leading-5.5 text-pretty text-ink",
        wrapTitle,
      )}
    >
      {/* Stretched over the whole card; other controls sit above it. A
          link, so it can open in a new tab or be copied. */}
      <a
        href={projectHref(project.id, project.slug)}
        className={cn(
          // Top-aligned: as an inline-block that clips its lines, it would
          // sit on the heading's baseline and add the descent below it,
          // pushing the stats 6px down.
          "text-left align-top text-inherit no-underline outline-none",
          "after:absolute after:inset-x-[-12px] after:rounded-xl max-md:after:inset-x-[-8px]",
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
        {/* Compact: beside the photo, up to three lines, then an ellipsis;
            in a narrow sidebar, two in either view. */}
        <span
          className={cn(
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
  const status = (
    <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap">
      <i
        className={cn(
          "size-2 shrink-0 rounded-full",
          statusTone[project.status].dot,
        )}
      />
      {statuses[project.status].label}
      {finishYear(project) && <span>· {finishYear(project)}</span>}
    </span>
  );
  // A programme's mark: how many sections it's made of.
  const sectionCount = project.programme ? (project.sections?.length ?? 0) : 0;
  const programmeMark = project.programme && (
    <span
      className="relative z-1 inline-flex shrink-0 items-center gap-1.25 whitespace-nowrap tabular-nums"
      data-programme-mark=""
    >
      <Layers size={14} aria-hidden="true" />
      {sectionCount === 1 ? "1 delstrekning" : `${sectionCount} delstrekninger`}
    </span>
  );
  const commentWord = commentCount === 1 ? "kommentar" : "kommentarer";
  const commentLabel =
    commentCount === 0 ? "Ingen kommentarer" : `${commentCount} ${commentWord}`;
  const updatesTooltip =
    updates.length > 0
      ? `${updates.length} ${updates.length === 1 ? "oppdatering" : "oppdateringer"} · sist ${formatDate(updates[0].date)}`
      : undefined;

  return (
    <li
      className={cn(
        // The same padding in both densities, so the place and title stay
        // put when switching.
        "relative isolate border-b border-border py-4 max-md:py-3.5",
        !expanded && "flex items-center gap-4 max-md:gap-3",
        // Hover wash bleeds slightly past the text edge, like a list row.
        // Instant, so moving down the list reads as a pointer, not a fade.
        "before:absolute before:inset-x-[-12px] before:-z-1 before:rounded-xl max-md:before:inset-x-[-8px]",
        wash,
        // As dark as the other hovers in light mode; a touch shows it too.
        "hover:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65",
        "pointer-coarse:active:before:bg-ink/[0.05] dark:pointer-coarse:active:before:bg-surface-muted/65",
        offMap && [
          // Out of sight, these rows skip paint and hit tests: a place can
          // list many more of them than the map shows. The margin keeps the
          // hover wash, which bleeds past the row, from being clipped.
          "[content-visibility:auto] [overflow-clip-margin:12px]",
          expanded
            ? "[contain-intrinsic-size:auto_440px]"
            : "[contain-intrinsic-size:auto_99px]",
        ],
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
        className="absolute inset-x-[-12px] inset-y-0 cursor-pointer max-md:inset-x-[-8px]"
        data-card-gap=""
        data-press=""
        onClick={() => onOpen(project.id)}
      />
      {/* The photos of both views stay mounted once shown, hidden in the
          other, so switching shows them as they were rather than loading
          them anew. The expanded view's mount the first time it shows: the
          compact list's first HTML goes without them. */}
      {expanded && (
        <Fragment key="head">
          {/* Where, then where it stands. */}
          <p className={cn(meta, "gap-1")}>
            <Place project={project} />
            <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
              <ConsultationChip project={project} />
              {status}
            </span>
          </p>
          {title}
          {project.description && (
            <p className="mt-1 line-clamp-2 text-sm leading-5 text-ink-soft">
              {project.description.split("\n")[0]}
            </p>
          )}
        </Fragment>
      )}
      {!expanded && (
        <div key="text" className="min-w-0 flex-1">
          <p className={cn(meta, "gap-1")}>
            <Place project={project} />
            {/* The place gives way, so this fits at any width. */}
            {fresh && <UnreadMark news={fresh} className="ml-auto pl-2" />}
          </p>
          {title}
          {/* Stats sit above the card link for their tooltips; forward clicks. */}
          <div
            className={cn(meta, "mt-1 cursor-pointer gap-x-3.5 max-md:gap-x-3")}
            data-press=""
            onClick={() => onOpen(project.id)}
          >
            {status}
            <ConsultationChip project={project} />
            {programmeMark}
            {commentCount > 0 && (
              <span className={cardStat} data-tooltip={commentLabel}>
                <MessageCircle size={14} aria-hidden="true" />
                {commentCount}
                <span className="sr-only">{` ${commentWord}`}</span>
              </span>
            )}
            {updates.length > 0 && (
              <span className={cardStat} data-tooltip={updatesTooltip}>
                <Megaphone size={14} aria-hidden="true" />
                {updates.length}
                <span className="sr-only"> oppdateringer</span>
              </span>
            )}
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
        <div key="actions" className="mt-3 flex items-center gap-4">
          {programmeMark && (
            <span className="text-ui text-muted">{programmeMark}</span>
          )}
          {/* Shown with none too, as a way into the discussion. */}
          <button
            type="button"
            className={action}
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
          {updates.length > 0 && (
            <button
              type="button"
              className={action}
              aria-label={updatesTooltip}
              data-tooltip={updatesTooltip}
              data-press=""
              onClick={() => onOpen(project.id, "updates")}
            >
              <Megaphone size={16} aria-hidden="true" />
              <span>
                {updates.length}
                <span className="max-[359px]:hidden narrow:hidden">
                  {updates.length === 1 ? " oppdatering" : " oppdateringer"}
                </span>
              </span>
            </button>
          )}
          {fresh && <UnreadMark news={fresh} className="text-ui" />}
          <button
            type="button"
            className={cn(
              action,
              "ml-auto",
              saved && "text-accent hover:text-accent-strong",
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
      {/* As tall as the text beside it, at 4:3. Presses pass through to the
          card link beneath, so the photo opens the project like the text. */}
      {hasPhoto(project) && (
        <div
          key="thumb"
          className={cn(
            "pointer-events-none relative h-16.5 w-22 shrink-0 overflow-hidden rounded-lg bg-surface-muted",
            expanded && "hidden",
          )}
        >
          <Image
            src={project.image}
            alt=""
            {...thumbSize}
            // Small, so loaded while hidden too, ready for the compact view;
            // painted with the frame it shows in, not a frame after.
            loading="eager"
            fetchPriority={first && !expanded ? "high" : "low"}
            decoding="sync"
            className="size-full object-cover"
          />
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
  project: Project;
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
        // As in the project's own gallery, so opening it reuses the file.
        sizes="(max-width: 768px) 100vw, 560px"
        className="aspect-3/2 rounded-lg"
        decoding="sync"
        onPress={() => onOpen(project.id)}
      />
    </div>
  );
}
