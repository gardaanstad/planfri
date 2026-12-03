"use client";

import { useId, useRef, useState } from "react";
import { CheckmarkIcon } from "./icons";
import { LoaderIcon } from "./drawn-icons";
import { authClient } from "../lib/auth-client";
import { apiRequest, errorMessage } from "../lib/api-client";
import type { Profile } from "../lib/profiles";
import { cn } from "../lib/cn";
import { fieldControl, primaryButton } from "../lib/ui";

export default function ProfileEditor({
  user,
  onSaved,
}: {
  user: typeof authClient.$Infer.Session.user;
  /** Leaves the editor once the profile is saved. */
  onSaved?: () => void;
}) {
  const { refetch } = authClient.useSession();
  const id = useId();
  const [bio, setBio] = useState(user.bio || "");
  const [location, setLocation] = useState(user.location || "");
  const [saved, setSaved] = useState({
    bio: user.bio || "",
    location: user.location || "",
  });
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const dirty = bio.trim() !== saved.bio || location.trim() !== saved.location;

  async function save(task: () => Promise<string>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      setFeedback({ text: await task() });
    } catch (error) {
      setFeedback({
        text: errorMessage(error, "Kunne ikke lagre profilen. Prøv igjen."),
        error: true,
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!dirty) return;
          void save(async () => {
            const { profile } = await apiRequest<{ profile: Profile }>(
              "/api/account/profile",
              { method: "PATCH", body: JSON.stringify({ bio, location }) },
            );
            setBio(profile.bio);
            setLocation(profile.location);
            setSaved({ bio: profile.bio, location: profile.location });
            await refetch({ query: { disableCookieCache: true } });
            onSaved?.();
            return "Profilen er oppdatert.";
          });
        }}
      >
        <fieldset disabled={!!busy} className="space-y-5">
          <div>
            {/* The count of what's left sits with the label it counts for. */}
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor={`${id}-bio`} className="text-ui font-medium text-ink">
                Om deg
              </label>
              <p
                id={`${id}-bio-help`}
                className="font-mono text-2xs tabular-nums text-muted"
              >
                {bio.length}/280
              </p>
            </div>
            <textarea
              data-base-ui-swipe-ignore
              id={`${id}-bio`}
              value={bio}
              onChange={(event) => {
                setBio(event.target.value);
                setFeedback(null);
              }}
              maxLength={280}
              rows={3}
              aria-describedby={`${id}-bio-help`}
              className={cn(
                fieldControl,
                "mt-1.5 block resize-none py-2.5 leading-6",
              )}
              placeholder="Hva engasjerer deg i nabolaget?"
            />
          </div>
          <div>
            <label htmlFor={`${id}-location`} className="text-ui font-medium text-ink">
              Sted
            </label>
            <input
              data-base-ui-swipe-ignore
              id={`${id}-location`}
              value={location}
              onChange={(event) => {
                setLocation(event.target.value);
                setFeedback(null);
              }}
              maxLength={80}
              className={cn(fieldControl, "mt-1.5")}
              placeholder="For eksempel Tøyen, Oslo"
            />
          </div>
          <button
            type="submit"
            disabled={!!busy || !dirty}
            className={cn(primaryButton, "max-md:w-full")}
          >
            {busy && (
              <LoaderIcon
                size={18}
                className="animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            )}
            {busy ? "Lagrer …" : "Lagre profil"}
          </button>
        </fieldset>
        <div
          className="mt-2 min-h-6 text-xs leading-6"
          aria-live="polite"
          aria-atomic="true"
        >
          {feedback && (
            <p
              role={feedback.error ? "alert" : "status"}
              className={cn(
                "flex items-start gap-2",
                feedback.error ? "text-danger" : "text-accent",
              )}
            >
              {!feedback.error && (
                <CheckmarkIcon size={16} className="mt-1 shrink-0" aria-hidden="true" />
              )}
              {feedback.text}
            </p>
          )}
        </div>
      </form>
    </div>
  );
}
