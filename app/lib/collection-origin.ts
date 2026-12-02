"use client";

import { useSyncExternalStore } from "react";

/**
 * Where a project was opened from, when that was a place's or a category's
 * page: its project page then offers the way back to it (see
 * `ProjectPostHeader`). Kept in memory only: the page hands it over as its
 * link takes the visitor into the explorer, so a project opened any other
 * way, or loaded on its own, never shows it.
 */
export type CollectionOrigin = {
  /** The project opened from the page. */
  id: string;
  /** The page's address, its order included (`/sted/oslo?sorter=ferdig`). */
  href: string;
  title: string;
};

let origin: CollectionOrigin | null = null;

export function rememberOrigin(next: CollectionOrigin) {
  origin = next;
}

const noSubscription = () => () => {};

/** The page project `id` was opened from, if it was. */
export function useCollectionOrigin(id: string) {
  const current = useSyncExternalStore(
    noSubscription,
    () => origin,
    () => null,
  );
  return current?.id === id ? current : null;
}

/**
 * Back to the page: through the history when it's the entry before, so it
 * comes back as it was left, scrolled; else the link's own navigation.
 */
export function returnToOrigin(event: { preventDefault: () => void }, href: string) {
  const navigation = (
    window as {
      navigation?: { currentEntry?: { index: number }; entries: () => { url: string | null }[] };
    }
  ).navigation;
  const index = navigation?.currentEntry?.index ?? -1;
  const previous = index > 0 ? navigation?.entries()[index - 1] : undefined;
  if (previous?.url !== new URL(href, location.href).href) return;
  event.preventDefault();
  history.back();
}
