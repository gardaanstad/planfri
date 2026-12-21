"use client";

import { useEffect, useRef, useState } from "react";
import { Pencil, UserRound } from "lucide-react";
import {
  accountProfile,
  getSeedProfile,
  type Profile,
} from "../lib/profiles";
import { apiRequest } from "../lib/api-client";
import { cx } from "../lib/cn";
import { underHeaderGap, panelScroll } from "../lib/ui";
import { useAuth } from "./auth-provider";
import EmptyState, { LoadingState } from "./empty-state";
import { PanelHeader, PanelHeaderButton, usePanelExpand } from "./panel";
import ProfileEditor from "./profile-editor";
import { ProfileContent } from "./profile-page";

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
  const title = useRef<HTMLHeadingElement>(null);
  // Opened from the page, it takes focus, as an entry and a project do.
  useEffect(() => {
    if (window.history.state?.profileOverlay) title.current?.focus({ preventScroll: true });
  }, []);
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

  const scroll = cx(panelScroll, underHeaderGap);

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
        title="Profil"
        headingRef={title}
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
          <ProfileContent profile={profile} onOpenComment={onOpenComment} />
        ) : profile === null ? (
          <EmptyState
            icon={<UserRound size={24} />}
            title={`Fant ikke @${username}`}
          />
        ) : (
          <LoadingState className="min-h-48">Henter profilen …</LoadingState>
        )}
      </div>
    </article>
  );
}
