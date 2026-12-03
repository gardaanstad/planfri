"use client";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import type { ListProject } from "../lib/data";
import {
  storedTimeTravel,
  storeTimeTravel,
  subscribeTimeTravel,
} from "../lib/explore-state";
import { projectsInYear, yearRange } from "../lib/time-travel";

/**
 * Tidsreise: the map and the list as they stood, or will stand, in a year.
 * The switch is kept in the browser; a link with a year (`ar`) turns it on
 * for the visit. It starts at this year.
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
  const on = stored || linked;
  const [nowYear] = useState(() => new Date().getFullYear());
  const range = useMemo(() => yearRange(projects, nowYear), [projects, nowYear]);
  const [chosen, setYear] = useState(initialYear ?? nowYear);
  const year = Math.min(Math.max(chosen, range.min), range.max);
  // Only what's done in the year: "N åpner i 2030" pressed.
  const [openingOnly, setOpeningOnly] = useState(false);
  const toggle = useCallback(() => {
    if (on) {
      setLinked(false);
      setOpeningOnly(false);
      storeTimeTravel(false);
    } else {
      setYear(nowYear);
      storeTimeTravel(true);
    }
  }, [on, nowYear]);
  // Stepping through the years hands the map the same project wherever its
  // status stays, so it redraws only those that change.
  const shown = useMemo(
    () => (on ? projectsInYear(projects, year, nowYear) : projects),
    [on, projects, year, nowYear],
  );
  return {
    on,
    year,
    nowYear,
    range,
    setYear,
    toggle,
    openingOnly: on && openingOnly,
    setOpeningOnly,
    /** The projects there in the year, each in its status then; all of them while off. */
    projects: shown,
    /** YearSlider's props. */
    slider: { year, min: range.min, max: range.max, nowYear, onChange: setYear },
  };
}
