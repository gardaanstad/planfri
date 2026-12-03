"use client";

import Link from "next/link";
import { useId } from "react";
import { ChatIcon } from "./icons";
import { cx } from "../lib/cn";
import RelativeTime from "./relative-time";
import { type Profile } from "../lib/profiles";
import { projectHref } from "../lib/data";
import { useComments, useCommunity } from "./community-provider";
import { authorComments } from "../lib/community";
import { useAuth } from "./auth-provider";
import ProfileAvatar from "./profile-avatar";
import EmptyState from "./empty-state";

export function ProfileContent({
  profile: initialProfile,
  header = true,
  onOpenComment,
}: {
  profile: Profile;
  /**
   * The who-block at the top of the body: the account card's hatched
   * cover, the avatar standing on its rule, name, place and bio. False
   * when the panel's header already shows the avatar and name.
   */
  header?: boolean;
  /** Opens a comment in its project in place instead of navigating. */
  onOpenComment?: (projectId: string, commentId: string) => void;
}) {
  const id = useId();
  const { projects } = useCommunity();
  const { user } = useAuth();
  const ownProfile = user?.username === initialProfile.username;
  const profile = ownProfile
    ? { ...initialProfile, bio: user.bio || "", location: user.location || "" }
    : initialProfile;
  const comments = useComments(authorComments(profile.username));
  const contributions = [...(comments ?? [])].sort((a, b) =>
    b.date.localeCompare(a.date),
  );
  const projectsById = new Map(projects.map((item) => [item.id, item]));
  const joined = new Intl.DateTimeFormat("nb-NO", {
    month: "long",
    year: "numeric",
  }).format(new Date(profile.joined));
  const meta = (
    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-4.5 text-muted [&>span]:min-w-0">
      {[
        `Medlem siden ${joined}`,
        profile.location,
        profile.example && "Eksempelprofil",
      ]
        .filter(Boolean)
        .map((part, index) => (
          <span key={index} className="wrap-anywhere">
            {index > 0 && (
              <span aria-hidden="true" className="mr-1.5">
                ·
              </span>
            )}
            {part}
          </span>
        ))}
    </p>
  );

  return (
    <div data-public-profile>
      {header ? (
        <header data-profile-who="">
          {/* A drawing's hatched band as a cover, between ink rules on
              the content's width, the avatar standing on its lower rule,
              framed in paper: as the account's card. */}
          <div
            aria-hidden="true"
            className="h-16 border-y border-ink text-ink/25 hatch-diagonal"
          />
          <span className="relative -mt-9 ml-3 inline-flex bg-surface p-[3px]">
            <ProfileAvatar
              name={profile.username}
              tone={profile.tone}
              className="size-16 text-2xl"
            />
          </span>
          {/* In line with the avatar's face, as on the account's card. */}
          <div className="px-[15px]">
            <h2 className="mt-1.5 text-heading wrap-anywhere text-ink">
              {profile.username}
            </h2>
            {meta}
            {profile.bio && (
              <p className="mt-3 text-body leading-[1.65] whitespace-pre-wrap wrap-anywhere text-ink-soft">
                {profile.bio}
              </p>
            )}
          </div>
        </header>
      ) : (
        meta
      )}
      {!header && profile.bio && (
        <p className="mt-3 text-body leading-[1.65] whitespace-pre-wrap wrap-anywhere text-ink-soft">
          {profile.bio}
        </p>
      )}

      <section className="mt-6" aria-labelledby={`${id}-contributions`}>
        <h2
          id={`${id}-contributions`}
          className="border-b border-border pb-2 text-item"
        >
          Kommentarer
        </h2>
        {!comments ? null : contributions.length ? (
          <ol>
            {contributions.map((comment) => {
              const commented = projectsById.get(comment.projectId);
              const title = commented?.title;
              return (
                <li
                  key={comment.id}
                  className="border-b border-border last:border-b-0"
                >
                  <Link
                    href={projectHref(comment.projectId, commented?.slug)}
                    data-press=""
                    data-profile-comment=""
                    onClick={(event) => {
                      if (
                        !onOpenComment ||
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey
                      )
                        return;
                      event.preventDefault();
                      onOpenComment(comment.projectId, comment.id);
                    }}
                    className={cx(
                      "-mx-2 my-1 block rounded-lg px-2 py-2",
                      "hover:bg-ink/[0.05] pointer-coarse:active:bg-ink/[0.05] dark:hover:bg-surface-muted/65 dark:pointer-coarse:active:bg-surface-muted/65",
                    )}
                  >
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="min-w-0 truncate text-ui font-semibold text-ink">
                        {title || "Se prosjektet"}
                      </span>
                      <RelativeTime
                        date={comment.date}
                        className="shrink-0 text-xs text-muted"
                      />
                    </span>
                    <span className="mt-0.5 block text-sm leading-normal whitespace-pre-wrap wrap-anywhere text-ink-soft">
                      {comment.text}
                    </span>
                    {comment.parentId && (
                      <span className="mt-1 block text-xs text-muted">
                        Svar på kommentar
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ol>
        ) : (
          <EmptyState
            icon={<ChatIcon size={24} />}
            title="Ingen kommentarer ennå"
          />
        )}
      </section>
    </div>
  );
}
