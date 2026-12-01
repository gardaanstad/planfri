import { memo, type ReactNode } from "react";
import Image from "next/image";
import { Megaphone, Plus, ScrollText, type LucideIcon } from "lucide-react";
import { daysLeft, daysLeftText, formatDay } from "../lib/consultations";
import { useOsloToday } from "./consultation";
import { hasPhoto, type Project } from "../lib/data";
import type { ProjectActivity } from "../lib/community";
import {
  eventTime,
  latestEvent,
  type ProjectEvent,
} from "../lib/project-events";
import { type ProjectNews, unreadCount, unreadSummary } from "../lib/unread";
import { cn } from "../lib/cn";
import { keyboardFocused } from "../lib/ui";
import { getProfile } from "../lib/profiles";
import { thumbSize } from "./image-gallery";
import ProfileAvatar from "./profile-avatar";
import RelativeTime from "./relative-time";

export type FeedEntry = { project: Project; event: ProjectEvent };

/** Projects by what last happened on them, newest first. */
export function feedEntries(
  projects: Project[],
  activity: Record<string, ProjectActivity>,
): FeedEntry[] {
  return projects
    .map((project) => ({
      project,
      event: latestEvent(project, activity[project.id]),
    }))
    .sort((a, b) => eventTime(b.event) - eventTime(a.event));
}

export type FeedSection = { key: string; label: string; entries: FeedEntry[] };

const day = 86_400_000;
const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);

/** "I dag", "I går", then the past week and month, then the rest. */
function dayLabel(time: number, now: number) {
  const days = Math.round((startOfDay(now) - startOfDay(time)) / day);
  if (days <= 0) return "I dag";
  if (days === 1) return "I går";
  if (days < 7) return "Siste uke";
  if (days < 30) return "Siste måned";
  return "Tidligere";
}

/**
 * The feed in sections: what the user hasn't read on the projects they
 * follow first, "Siden sist", then the rest by day. Before the reader's
 * clock is known (`now` null, while server-rendered), the rest is one
 * section without a heading.
 */
export function feedSections(
  entries: FeedEntry[],
  news: ReadonlyMap<string, ProjectNews>,
  now: number | null,
): FeedSection[] {
  const sections: FeedSection[] = [];
  const unread: FeedEntry[] = [];
  const rest: FeedEntry[] = [];
  for (const entry of entries) {
    const item = news.get(entry.project.id);
    (item && unreadCount(item) > 0 ? unread : rest).push(entry);
  }
  if (unread.length)
    sections.push({ key: "unread", label: "Siden sist", entries: unread });
  for (const entry of rest) {
    const label = now === null ? "" : dayLabel(eventTime(entry.event), now);
    const last = sections.at(-1);
    if (last && last.key !== "unread" && last.label === label)
      last.entries.push(entry);
    else sections.push({ key: label || "all", label, entries: [entry] });
  }
  return sections;
}

/**
 * Between the feed's sections, as the list's other groups are set apart
 * (see `OffMapGroup`): a quiet line, centred.
 */
export function FeedHeading({ id, label }: { id: string; label: string }) {
  return (
    <h2
      id={id}
      className="flex w-full items-center justify-center gap-1.5 border-b border-border py-2.5 text-xs leading-4.5 font-medium text-muted"
      data-feed-heading=""
    >
      {label}
    </h2>
  );
}

/** Where a row opens its project: at the update or comment it shows. */
export type FeedTarget = { updateId?: string; commentId?: string };

const firstParagraph = (text: string) => text.split("\n")[0].trim();

// A wash behind what's pressed, reaching a little past the text.
export const wash =
  "before:absolute before:inset-x-[-12px] before:-z-1 before:rounded-xl max-md:before:inset-x-[-8px]";

/** " · for 2 timer siden", and the unread mark while it's unread. */
export function When({ date, fresh }: { date: string; fresh?: boolean }) {
  return (
    <>
      <span className="shrink-0 text-xs text-muted" aria-hidden="true">
        ·
      </span>
      {/* Relative throughout, so the list reads in one way. */}
      <RelativeTime
        date={date}
        mode="relative"
        className="shrink-0 text-xs whitespace-nowrap text-muted"
      />
      {fresh && (
        <i
          className="size-1.5 shrink-0 self-center rounded-full bg-accent"
          data-unread-mark=""
          aria-hidden="true"
        />
      )}
    </>
  );
}

/**
 * One happening, the way a comment reads in a thread: a symbol where the
 * avatar would be, then who or what and when on the first line, the words
 * under it, indented past the symbol.
 */
export function Entry({
  icon: Icon,
  author,
  head,
  date,
  fresh,
  children,
}: {
  icon?: LucideIcon;
  /** A comment's: their avatar stands where the symbol would. */
  author?: string;
  head: ReactNode;
  /** Its time beside the head; without one, the head may take two lines. */
  date?: string;
  /** Marks the newest happening while it's unread. */
  fresh?: boolean;
  children?: ReactNode;
}) {
  // Spans only: it sits inside a button when comments are grouped.
  return (
    <span className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5 text-left">
      {author ? (
        <ProfileAvatar
          name={author}
          tone={getProfile(author).tone}
          className="size-5 text-2xs"
        />
      ) : (
        Icon && (
          <Icon
            size={14}
            className="mt-0.75 justify-self-center text-muted"
            aria-hidden="true"
          />
        )
      )}
      {date ? (
        <span className="flex min-w-0 items-baseline gap-1.5 text-ui leading-5">
          <span className="min-w-0 truncate font-medium text-ink">{head}</span>
          <When date={date} fresh={fresh} />
        </span>
      ) : (
        <span className="line-clamp-2 text-ui leading-5 font-medium text-ink">
          {head}
        </span>
      )}
      {children && (
        <span className="col-start-2 mt-0.5 line-clamp-2 text-sm leading-5 wrap-anywhere text-ink-soft">
          {children}
        </span>
      )}
    </span>
  );
}

/**
 * One project in the "Nytt" view: the project quietly on top, then what
 * happened on it. Comments within a week of the newest gather under it,
 * each opening the project at itself.
 */
export const FeedRow = memo(function FeedRow({
  entry: { project, event },
  news,
  onOpen,
  onHover,
}: {
  entry: FeedEntry;
  news?: ProjectNews;
  onOpen: (id: string, target: FeedTarget) => void;
  onHover?: (id: string, hovering: boolean) => void;
}) {
  const fresh = news && unreadCount(news) > 0 ? news : undefined;
  const unread = fresh ? `, ${unreadSummary(fresh)} siden sist` : "";
  const grouped = event.kind === "comment" && event.comments.length > 1;
  const cover = hasPhoto(project) ? project.image : undefined;
  const photo =
    event.kind === "update"
      ? (event.image ?? cover)
      : event.kind === "added" || event.kind === "consultation"
        ? cover
        : undefined;
  // While it's open, how long is left; after, the day it closed (its year
  // only when it isn't the year it opened).
  const today = useOsloToday();
  const deadline =
    event.kind !== "consultation"
      ? ""
      : today && daysLeft(event.deadline, today) >= 0
        ? `Frist ${daysLeftText(event.deadline, today)}`
        : `Frist ${formatDay(event.deadline, event.date)}`;
  const target: FeedTarget =
    event.kind === "update" || event.kind === "consultation"
      ? { updateId: event.updateId }
      : event.kind === "comment"
        ? { commentId: event.comments[0].id }
        : {};
  const label =
    event.kind === "update"
      ? `${project.title}: oppdatering, ${event.title}`
      : event.kind === "consultation"
        ? `${project.title}: høring, ${event.title}. ${deadline}`
      : event.kind === "comment"
        ? `${project.title}: ${event.comments.length + event.more} ${event.comments.length + event.more === 1 ? "ny kommentar" : "nye kommentarer"}, sist fra ${event.comments[0].author}`
        : `Nytt prosjekt: ${project.title}`;
  return (
    <li
      className={cn(
        "relative isolate border-b border-border py-3.5",
        // A single happening is one press; grouped, each comment is its own.
        !grouped && [
          wash,
          "before:inset-y-1.5 hover:before:bg-ink/[0.05] pointer-coarse:active:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65 dark:pointer-coarse:active:before:bg-surface-muted/65",
        ],
      )}
      data-feed-id={project.id}
      data-event={event.kind}
      data-unread={fresh ? true : undefined}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") onHover?.(project.id, true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") onHover?.(project.id, false);
      }}
      onFocus={(e) => {
        if (keyboardFocused(e.target)) onHover?.(project.id, true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget))
          onHover?.(project.id, false);
      }}
    >
      {!grouped && (
        <button
          type="button"
          className={cn(
            // The whole row, to the dividers, so a press between two rows
            // lands on one; the ring is drawn where the wash is.
            "absolute inset-x-[-12px] inset-y-0 z-1 outline-none max-md:inset-x-[-8px]",
            "after:absolute after:inset-x-0 after:inset-y-1.5 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:outline-focus",
          )}
          aria-label={`${label}${unread}`}
          data-press=""
          onClick={() => onOpen(project.id, target)}
        />
      )}
      <div className="flex gap-3">
        <div className="min-w-0 flex-1">
          {/* The project on top; a new project is itself the news, so that
          is said instead. */}
          <p className="mb-2 flex min-w-0 items-baseline gap-1.5 text-xs leading-4 text-muted">
            <span className="min-w-0 truncate" data-feed-context="">
              {event.kind === "added" ? "Nytt prosjekt" : project.title}
            </span>
            {/* An update or a new project has its time up here, leaving
                its title room for two lines beside the photo; comments
                keep theirs by their writers. */}
            {event.kind !== "comment" && (
              <When date={event.date} fresh={!!fresh} />
            )}
          </p>
          {event.kind === "update" ? (
            <div aria-hidden="true">
              <Entry
                icon={Megaphone}
                head={event.title}
              >
                {firstParagraph(event.body)}
              </Entry>
            </div>
          ) : event.kind === "consultation" ? (
            <div aria-hidden="true">
              <Entry icon={ScrollText} head={`Høring: ${event.title}`}>
                {deadline}
              </Entry>
            </div>
          ) : event.kind === "comment" ? (
            <ul className={grouped ? "space-y-1" : undefined}>
              {event.comments.map((comment, index) => (
                <li key={comment.id} className="relative isolate">
                  {grouped ? (
                    <button
                      type="button"
                      className={cn(
                        "block w-full outline-none",
                        wash,
                        "before:-inset-y-1.5 hover:before:bg-ink/[0.05] pointer-coarse:active:before:bg-ink/[0.05] dark:hover:before:bg-surface-muted/65 dark:pointer-coarse:active:before:bg-surface-muted/65",
                        "after:absolute after:inset-x-[-12px] after:-inset-y-1.5 after:rounded-xl max-md:after:inset-x-[-8px] focus-visible:after:outline-2 focus-visible:after:outline-focus",
                      )}
                      aria-label={`${project.title}: kommentar fra ${comment.author}${index === 0 ? unread : ""}`}
                      data-press=""
                      data-feed-comment={comment.id}
                      onClick={() =>
                        onOpen(project.id, { commentId: comment.id })
                      }
                    >
                      {/* The first reaches up over the project's name to
                          the row's top, the last down to its bottom, so
                          the row has no strip that takes no press. */}
                      {(index === 0 ||
                        index === event.comments.length - 1) && (
                        <span
                          className={cn(
                            "absolute inset-x-[-12px] max-md:inset-x-[-8px]",
                            index === 0 ? "-top-9.5" : "top-0",
                            index === event.comments.length - 1
                              ? event.more > 0
                                ? "-bottom-9"
                                : "-bottom-3.5"
                              : "bottom-0",
                          )}
                          aria-hidden="true"
                        />
                      )}
                      <Entry
                        author={comment.author}
                        head={comment.author}
                        date={comment.date}
                        fresh={index === 0 && !!fresh}
                      >
                        {comment.text}
                      </Entry>
                    </button>
                  ) : (
                    <div aria-hidden="true">
                      <Entry
                        author={comment.author}
                        head={comment.author}
                        date={comment.date}
                        fresh={!!fresh}
                      >
                        {comment.text}
                      </Entry>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <div aria-hidden="true">
              <Entry
                icon={Plus}
                head={project.title}
              >
                {firstParagraph(project.description)}
              </Entry>
            </div>
          )}
          {event.kind === "comment" && event.more > 0 && (
            <p
              className="mt-1.5 pl-7.5 text-xs leading-4 text-muted"
              aria-hidden="true"
            >
              {event.more === 1
                ? "1 kommentar til"
                : `${event.more} kommentarer til`}
            </p>
          )}
        </div>
        {/* An update's photo, or a new project's, as the list's cards show
          theirs; comments have their writers' faces instead. */}
        {photo && (
          <div className="pointer-events-none relative h-16.5 w-22 shrink-0 overflow-hidden rounded-lg bg-surface-muted">
            <Image
              src={photo}
              alt=""
              {...thumbSize}
              fetchPriority="low"
              className="size-full object-cover"
            />
          </div>
        )}
      </div>
    </li>
  );
});
