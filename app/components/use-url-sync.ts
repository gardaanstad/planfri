"use client";
import { useCallback, useEffect, useRef } from "react";
import {
  exploreSearch,
  type ExploreState,
  type MapView,
} from "../lib/explore-state";
import { replaceUrl } from "../lib/explore-history";
import { isExplorerPath, pathSegments } from "../lib/explore-route";

/**
 * Filters and the map position live in the query string, for sharing and reloads. Each change replaces the entry, so
 * history only holds pages. The map's position and the search as it's
 * typed are written once they have rested, not after every move or key
 * (`syncSoon`); a path made with `withSearch`, and leaving the page, write
 * them at once.
 */
export function useUrlSync({
  state,
  view,
  street,
  paused,
}: {
  state: Omit<ExploreState, "view">;
  /** The map's current view. */
  view: () => MapView | null;
  /** What a project's address says of its street, by its path; nothing for another page's. */
  street: (path: string) => [name: string, value: string][];
  /** Mid-step the entry is changing; the step syncs the URL when it lands. */
  paused: () => boolean;
}) {
  const current = useRef(state);
  const timer = useRef(0);
  const latest = useRef({ view, street, paused });
  useEffect(() => {
    latest.current = { view, street, paused };
  });
  /** The query string for a path in the explorer. */
  const searchFor = useCallback(
    (path: string) => exploreSearch({ ...current.current, view: latest.current.view() }, latest.current.street(path)),
    [],
  );
  const syncUrl = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    if (latest.current.paused()) return;
    const path = window.location.pathname;
    // Stepped back out of the explorer (to a place's page, say): the URL is
    // that page's now, not the explorer's to write.
    if (!isExplorerPath(pathSegments(path))) return;
    const search = searchFor(path);
    if (window.location.search !== search) replaceUrl(path + search);
  }, [searchFor]);
  const syncSoon = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(syncUrl, 300);
  }, [syncUrl]);
  const { query, status, category, sort, year } = state;
  useEffect(() => {
    const last = current.current;
    // The search as it's typed, and Tidsreise's year as it's dragged or
    // played (a write for every year it passes), wait for a pause, as the
    // map does: Safari throws after 100 replacements in 10 seconds, which
    // a few drags across the years reached, and the effect that threw
    // took the page with it.
    const gradual =
      (last.query !== query || last.year !== year) &&
      last.status === status &&
      last.category === category &&
      last.sort === sort;
    current.current = { query, status, category, sort, year };
    if (gradual) syncSoon();
    else syncUrl();
  }, [query, status, category, sort, year, syncUrl, syncSoon]);
  useEffect(() => {
    // Leaving the page (or the tab) writes what's pending, so the entry
    // that's restored, shared or bookmarked is current.
    const flush = () => {
      if (timer.current) syncUrl();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [syncUrl]);
  const withSearch = useCallback(
    (path: string) => {
      syncUrl();
      return path + searchFor(path);
    },
    [searchFor, syncUrl],
  );
  return {
    syncUrl,
    /** Syncs once the map has rested a moment. */
    syncSoon,
    /** A path in the explorer, with the current filters and map position. */
    withSearch,
  };
}
