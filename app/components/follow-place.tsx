"use client";
import Link from "next/link";
import { Bell, BellRing, MapPin, X } from "lucide-react";
import { errorMessage } from "../lib/api-client";
import { placeHref } from "../lib/landing";
import { cx } from "../lib/cn";
import { keptButton, tag, tagRemove } from "../lib/ui";
import { useAuth } from "./auth-provider";
import { useCommunity } from "./community-provider";
import { notify } from "./toast";

/** Follows a place, or stops, at once; a failure puts it back and says so. */
function useFollowPlace() {
  const { requireLogin } = useAuth();
  const { follows, mutate } = useCommunity();
  const set = (place: string, following: boolean) =>
    mutate({ action: "follow", place, following }).catch((error) =>
      notify(errorMessage(error, `Kunne ikke ${following ? "følge" : "slutte å følge"} ${place}.`), { error: true }),
    );
  return {
    follows,
    toggle: (place: string) => {
      if (!requireLogin("Du må være logget inn for å følge steder.", { type: "follow", place })) return;
      const following = !follows.includes(place);
      void set(place, following);
      notify(following ? `Du varsles når noe skjer i ${place}` : `Du følger ikke lenger ${place}`, {
        undo: () => void set(place, !following),
      });
    },
  };
}

/** On a place's entry: "Følg Oslo", for alerts of new projects there and those that move on. */
export function FollowPlace({ place, className }: { place: string; className?: string }) {
  const { follows, toggle } = useFollowPlace();
  const following = follows.includes(place);
  const Icon = following ? BellRing : Bell;
  return (
    <button
      type="button"
      className={cx(keptButton, className)}
      aria-pressed={following}
      data-tooltip={following ? "Slutt å følge" : "Få varsel om nye prosjekter og når noe går videre"}
      data-follow-place={place}
      onClick={() => toggle(place)}
    >
      <Icon size={16} aria-hidden="true" />
      {following ? `Følger ${place}` : `Følg ${place}`}
    </button>
  );
}

/** Lagret's head: the places followed, each to its entry, its ✕ to stop. None while there are none. */
export function FollowedPlaces({ className }: { className?: string }) {
  const { follows, toggle } = useFollowPlace();
  if (!follows.length) return null;
  return (
    <section aria-label="Steder du følger" className={cx("flex flex-wrap items-center gap-1.5", className)} data-followed-places="">
      <span className="mr-1 text-xs text-muted" aria-hidden="true">
        Du følger
      </span>
      {follows.map((place) => (
        <span key={place} className={tag}>
          <Link href={placeHref(place)} className="inline-flex min-w-0 items-center gap-1.5 text-ink hover:underline hover:underline-offset-3">
            <MapPin size={12} className="shrink-0 text-muted" aria-hidden="true" />
            <span className="truncate">{place}</span>
          </Link>
          <button type="button" className={tagRemove} aria-label={`Slutt å følge ${place}`} onClick={() => toggle(place)}>
            <X size={12} aria-hidden="true" />
          </button>
        </span>
      ))}
    </section>
  );
}
