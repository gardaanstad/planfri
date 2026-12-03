import type { ReactNode } from "react";
import { type LucideIcon } from "lucide-react";
import { getProfile } from "../lib/profiles";
import ProfileAvatar from "./profile-avatar";
import RelativeTime from "./relative-time";

/** Where a row opens its project: at the update or comment it shows. */
export type FeedTarget = { updateId?: string; commentId?: string };

// A wash behind what's pressed, reaching a little past the text.
export const wash =
  "before:absolute before:inset-x-[-8px] before:-z-1 before:rounded-xl";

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
