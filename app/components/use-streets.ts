"use client";
/**
 * Gatebilde and a project's street on the map: what the map's street layer
 * (`StreetLayer`, map-api.ts) draws and what its press opens.
 *
 * - The mode ("Gatebilde", a button over the map's layers): every street lane by lane from
 *   OpenStreetMap, close in; with "Planlagt", street projects' planned
 *   layouts over them, each along its stretch of its line.
 * - An open project with sections (lib/street-view.ts): the streets round
 *   it as they are, its own as planned while "Planlagt" shows on its page,
 *   so choosing "I dag" changes that street alone; its cuts marked across it.
 * - A press on a street (in the mode) picks it: its cross-section cut from
 *   OpenStreetMap where it was pressed, opened as a panel in a project's
 *   place, with a project's plan for it beside it where there is one. The
 *   mode's "I dag" / "Planlagt" is the panel's too.
 *
 * The explorer's own code: what shows and cuts streets (street-view-layer.ts, street-pick.ts,
 * lib/street-geometry.ts) loads with the first of them.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Point } from "../lib/data";
import {
  storedStreets,
  storedStreetsPlanned,
  storeStreets,
  storeStreetsPlanned,
  subscribeStreets,
} from "../lib/explore-state";
import type { StreetPlans } from "../lib/street";
import type { StreetCutResult } from "../lib/street-cut";
import { onShowOnMap, useOpenStreet } from "../lib/street-view";
import type { StreetLayer, StreetPicked, StreetPress, StreetStatus } from "./map-api";

/** A street picked on the map, as its panel shows it. */
export type StreetPick = {
  /** The way and where: a new press makes a new pick. */
  id: string;
  name: string;
  /** Its section there, from OpenStreetMap. */
  cut: StreetCutResult;
  /** OpenStreetMap's kind of road, for the panel's line. */
  highway?: string;
  /** Where it is on the map, which outlines it and marks the cut. */
  on: StreetPicked;
};

/** Every street project's planned layouts, as the server has them now: tagged, so nothing comes twice. */
async function streetPlans(): Promise<StreetPlans> {
  const response = await fetch("/api/gater/planer", { cache: "no-cache" });
  if (!response.ok) throw new Error(`Plans ${response.status}`);
  return (await response.json()) as StreetPlans;
}

/** A project's street as it's edited, for the map its line is drawn on. */
export function useEditedStreet(projectId: string): StreetLayer | undefined {
  const open = useOpenStreet(projectId);
  return useMemo(() => (open ? { lanes: false, open, plans: [], movable: true } : undefined), [open]);
}

const noPlans: StreetPlans = [];

export function useStreets({
  onPick,
  onShow,
}: {
  /** A street picked on the map, to open its panel. */
  onPick?: (pick: StreetPick) => void;
  /** "Vis i kartet" pressed on a project's section or intersection. */
  onShow?: (places: Point[]) => void;
} = {}) {
  const on = useSyncExternalStore(subscribeStreets, storedStreets, () => false);
  const planned = useSyncExternalStore(subscribeStreets, storedStreetsPlanned, () => false);
  const [status, setStatus] = useState<StreetStatus>("loading");
  const [pick, setPick] = useState<StreetPick | null>(null);
  const [plans, setPlans] = useState<StreetPlans>();
  const [plansInView, setPlansInView] = useState(true);
  const open = useOpenStreet();

  const toggle = useCallback(() => {
    storeStreets(!storedStreets());
    // The panel's code, so a street pressed opens at once.
    if (storedStreets()) void import("./street-panel");
    else setPick(null);
  }, []);
  const setPlanned = useCallback((next: boolean) => storeStreetsPlanned(next), []);
  const close = useCallback(() => setPick(null), []);

  // Every project's plans, as the mode turns on and as "Planlagt" is chosen,
  // so one just saved is there; without them, today's streets alone.
  useEffect(() => {
    if (!on) return;
    let live = true;
    streetPlans().then(
      (read) => live && setPlans(read),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [on, planned]);

  useEffect(() => (onShow ? onShowOnMap(onShow) : undefined), [onShow]);

  const press = useCallback(
    async (at: StreetPress) => {
      const { pickStreet } = await import("./street-pick");
      const next = pickStreet(at);
      if (!next) return;
      setPick(next);
      onPick?.(next);
    },
    [onPick],
  );

  const layer = useMemo(
    (): StreetLayer | undefined =>
      on || open
        ? {
            lanes: true,
            open,
            plans: on && planned ? (plans ?? noPlans).filter(({ projectId }) => projectId !== open?.projectId) : [],
            picked: pick?.on ?? null,
            onPress: on ? (at) => void press(at) : undefined,
            onStatus: setStatus,
            onPlansInView: on && planned && plans ? setPlansInView : undefined,
          }
        : undefined,
    [on, planned, plans, open, pick, press],
  );

  return {
    on,
    toggle,
    planned,
    setPlanned,
    status,
    pick,
    close,
    layer,
    plans: plans ?? noPlans,
    /** "Planlagt" chosen where no plan lies in view: the street shows as it is today. */
    nonePlanned: on && planned && plans !== undefined && !plansInView,
  };
}
