"use client";
import { useState } from "react";

/** The page another was opened from, and how far down it was then. */
export type From = { id: string; scroll: number };

/**
 * Lesemodus on phones (`on`): a page opened from another of its kind (an
 * entry from an entry, a project from a project) lies over it, so one pulled
 * down parts from the page it goes back to, not from the list with that one
 * put in its place once it's let go. `under` stays mounted, scrolled as it
 * was; gone back to, it is the `current` page at once, and the one over it
 * is `leaving` until its sheet is gone (`left`).
 *
 * One page deep: what `under` was opened from comes back under it as it is
 * gone back to.
 */
export function useTrail(on: boolean, current: string | null, from: From | null) {
  const [was, setWas] = useState({ current, from });
  const [leaving, setLeaving] = useState<string | null>(null);
  if (was.current !== current || was.from?.id !== from?.id) {
    setWas({ current, from });
    if (was.current !== current)
      setLeaving(on && current && was.from?.id === current ? was.current : null);
  }
  return {
    under: on && current && from && from.id !== current && from.id !== leaving ? from : null,
    leaving: on && leaving !== current ? leaving : null,
    left: () => setLeaving(null),
  };
}
