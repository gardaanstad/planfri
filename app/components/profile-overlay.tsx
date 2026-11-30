"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Pencil, UserRound } from "lucide-react";
import {
  accountProfile,
  getSeedProfile,
  type Profile,
} from "../lib/profiles";
import { apiRequest } from "../lib/api-client";
import { cn } from "../lib/cn";
import { underHeaderGap } from "../lib/ui";
import { useAuth } from "./auth-provider";
import EmptyState from "./empty-state";
import { PanelHeader, PanelHeaderButton, usePanelExpand } from "./panel";
import ProfileAvatar from "./profile-avatar";
import ProfileEditor from "./profile-editor";
import { ProfileContent } from "./profile-page";
import { sheetScroll } from "@/app/lib/sheet-scroll";

/**
 * A public profile shown over the explorer, like a project. One's own edits
 * in place, as in the account panel.
 */
export default function ProfileOverlay({
  username,
  onOpenComment,
}: {
  username: string;
  onOpenComment: (projectId: string, commentId: string) => void;
}) {
  const { user } = useAuth();
  const [loaded, setLoaded] = useState<{
    username: string;
    profile: Profile | null;
  } | null>(null);
  const [editing, setEditing] = useState(false);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const editHeading = useRef<HTMLHeadingElement>(null);
  // Phones: a form needs the drawer's full height, not the middle one.
  const expand = usePanelExpand();
  // Focus follows a switch once the view it lands on is shown.
  const switched = useRef(false);
  function switchView(edit: boolean) {
    switched.current = true;
    if (edit) expand?.();
    setEditing(edit);
  }
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    (editing ? editHeading : editTrigger).current?.focus({
      preventScroll: true,
    });
  }, [editing]);
  const own =
    user?.username === username ? accountProfile({ ...user, username }) : null;
  const known = own || getSeedProfile(username);

  useEffect(() => {
    if (known) return;
    const controller = new AbortController();
    void apiRequest<{ profile: Profile }>(
      `/api/profiles/${encodeURIComponent(username)}`,
      { signal: controller.signal },
    )
      .then(({ profile }) => setLoaded({ username, profile }))
      .catch(() => {
        if (!controller.signal.aborted) setLoaded({ username, profile: null });
      });
    return () => controller.abort();
  }, [known, username]);

  const profile =
    known || (loaded?.username === username ? loaded.profile : undefined);

  const scroll = cn(
    `min-h-0 flex-1 ${sheetScroll} px-4.5 pb-8 scrollbar-thin md:px-gutter-scroll`,
    underHeaderGap,
  );

  if (editing && own && user)
    return (
      <article
        className="flex h-full min-h-0 flex-1 flex-col"
        aria-labelledby="profile-title"
        data-profile-overlay=""
      >
        <PanelHeader
          id="profile-title"
          title="Rediger profil"
          headingRef={editHeading}
          onBack={() => switchView(false)}
        />
        <div className={scroll} data-drawer-scroll>
          <ProfileEditor
            key={user.id}
            user={user}
            onSaved={() => switchView(false)}
          />
        </div>
      </article>
    );

  return (
    <article
      className="flex h-full min-h-0 flex-1 flex-col"
      aria-labelledby="profile-title"
      data-profile-overlay=""
    >
      <PanelHeader
        id="profile-title"
        title={profile?.username ?? username}
        icon={
          profile && (
            <ProfileAvatar
              name={profile.username}
              tone={profile.tone}
              className="size-9 text-base"
            />
          )
        }
        actions={
          own && (
            <PanelHeaderButton
              ref={editTrigger}
              onClick={() => switchView(true)}
              aria-label="Rediger profil"
              data-tooltip="Rediger profil"
            >
              <Pencil size={18} aria-hidden="true" />
            </PanelHeaderButton>
          )
        }
      />
      <div className={scroll} data-drawer-scroll>
        {profile ? (
          <ProfileContent
            profile={profile}
            header={false}
            onOpenComment={onOpenComment}
          />
        ) : profile === null ? (
          <EmptyState
            icon={<UserRound size={24} />}
            title={`Fant ikke @${username}`}
          />
        ) : (
          <p
            role="status"
            className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted"
          >
            <LoaderCircle
              size={18}
              className="animate-spin text-muted motion-reduce:animate-none"
              aria-hidden="true"
            />
            Henter profilen …
          </p>
        )}
      </div>
    </article>
  );
}
