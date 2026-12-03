"use client";

import { useSyncExternalStore } from "react";

/**
 * Where a project was opened from, when that was a place's or a category's
 * page: its project page then offers the way back to it (see
 * `ProjectPostHeader`). The page's links load a new document, so it's handed
 * over in the tab's session storage, keyed by the project, and taken from
 * there once the project's page boots. A project opened any other way, or
 * loaded on its own, never shows it.
 */
export type CollectionOrigin = {
  /** The project opened from the page. */
  id: string;
  /** The page's address, its order included (`/sted/oslo?sorter=ferdig`). */
  href: string;
  title: string;
};

const storageKey = (id: string) => `planfri:origin:${id}`;

let origin: CollectionOrigin | null = null;

export function rememberOrigin(next: CollectionOrigin) {
  origin = next;
  try {
    sessionStorage.setItem(storageKey(next.id), JSON.stringify(next));
  } catch {
    // Storage blocked: the way back shows only without a new document.
  }
}

/** The origin handed over for project `id`, taken so it shows only once. */
function takeStored(id: string) {
  try {
    const key = storageKey(id);
    const stored = sessionStorage.getItem(key);
    if (!stored) return;
    sessionStorage.removeItem(key);
    const parsed = JSON.parse(stored) as Partial<CollectionOrigin>;
    if (
      parsed.id === id &&
      typeof parsed.href === "string" &&
      // Only a page of this site.
      parsed.href.startsWith("/") &&
      !parsed.href.startsWith("//") &&
      typeof parsed.title === "string"
    )
      origin = { id, href: parsed.href, title: parsed.title };
  } catch {
    // Unreadable: no way back.
  }
}

const noSubscription = () => () => {};

/** The page project `id` was opened from, if it was. */
export function useCollectionOrigin(id: string) {
  const current = useSyncExternalStore(
    noSubscription,
    () => {
      if (origin?.id !== id) takeStored(id);
      return origin;
    },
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
