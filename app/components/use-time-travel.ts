"use client";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import type { ListProject } from "../lib/data";
import {
  storedTimeTravel,
  storeTimeTravel,
  subscribeTimeTravel,
} from "../lib/explore-state";
import { doneByYear, projectsInYear, yearRange } from "../lib/time-travel";

/**
 * Tidsreise: the map and the list as they stood, or will stand, in a year.
 * It's always there, at this year, until another is picked (`on`), and a
 * link with a year (`ar`) opens on it. Where the map has no room for its
 * rail (phones), a button brings it up (`open`), kept in the browser.
 */
export function useTimeTravel({
  projects,
  initialYear,
}: {
  projects: ListProject[];
  initialYear?: number;
}) {
  const stored = useSyncExternalStore(
    subscribeTimeTravel,
    storedTimeTravel,
    () => false,
  );
  const [linked, setLinked] = useState(initialYear !== undefined);
  const open = stored || linked;
  const [nowYear] = useState(() => new Date().getFullYear());
  const range = useMemo(() => yearRange(projects, nowYear), [projects, nowYear]);
  const [chosen, setYear] = useState(initialYear ?? nowYear);
  const year = Math.min(Math.max(chosen, range.min), range.max);
  /** Another year than this. */
  const on = year !== nowYear;
  // Only what's done in the year: "N åpner i 2030" pressed.
  const [openingOnly, setOpeningOnly] = useState(false);
  const today = useCallback(() => {
    setYear(nowYear);
    setOpeningOnly(false);
  }, [nowYear]);
  const toggle = useCallback(() => {
    today();
    setLinked(false);
    storeTimeTravel(!open);
  }, [open, today]);
  const done = useMemo(() => doneByYear(projects), [projects]);
  // Stepping through the years hands the map the same project wherever its
  // status stays, so it redraws only those that change.
  const shown = useMemo(
    () => (on ? projectsInYear(projects, year, nowYear) : projects),
    [on, projects, year, nowYear],
  );
  return {
    on,
    open,
    /** A year gone by. */
    past: year < nowYear,
    year,
    setYear,
    toggle,
    /** Back to this year. */
    today,
    openingOnly: on && openingOnly,
    setOpeningOnly,
    /** The projects there in the year, each in its status then; all of them while off. */
    projects: shown,
    /** YearSlider's props. */
    slider: { year, min: range.min, max: range.max, nowYear, done, onChange: setYear },
  };
}
