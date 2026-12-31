"use client";
/**
 * The streets on the explorer's map: what the map's street layer
 * (`StreetLayer`, map-api.ts) draws and what its press opens.
 *
 * - Close in, the overview is its streets: every one lane by lane from
 *   OpenStreetMap, as they are today (map-shell.tsx hands them on to the
 *   overview alone).
 * - A project with a planned street is drawn as that street in place of its
 *   line, each layout along its stretch of it, and pressed anywhere on it;
 *   a button over the map changes them all to today's streets and back, or
 *   where none is in sight offers the way to the nearest.
 * - An open project with sections (lib/street-view.ts): as planned while
 *   "Planlagt" shows on its page, so choosing "I dag" changes that street
 *   alone; its cuts marked across it.
 * - A press on any other street picks it: its cross-section cut from
 *   OpenStreetMap where it was pressed, opened as a panel in a project's
 *   place. Not while a project is open: the press is the map's then.
 *
 * The explorer's own code: what shows and cuts streets (street-view-layer.ts, street-pick.ts,
 * lib/street-geometry.ts) loads as the map nears them.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ListProject, Point } from "../lib/data";
import type { StreetPlans } from "../lib/street";
import type { StreetCutResult } from "../lib/street-cut";
import { chooseStreet, onShowOnMap, useOpenStreet } from "../lib/street-view";
import { isLongDone } from "../lib/time-travel";
import type { StreetLayer, StreetPicked, StreetPress } from "./map-api";
import { isOnStreet } from "./native-shapes";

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

/** The streets on the map a project is drawn on, and its own as it's edited. */
export function useEditedStreet(projectId: string): StreetLayer {
  const open = useOpenStreet(projectId);
  return useMemo(() => ({ lanes: true, open, plans: [], movable: true }), [open]);
}

const noPlans: StreetPlans = [];

export function useStreets({
  pressable,
  onPick,
  onShow,
}: {
  /** Whether a press on a street opens it: not over an open project. */
  pressable: boolean;
  /** A street picked on the map, to open its panel. */
  onPick?: (pick: StreetPick) => void;
  /** "Vis i kartet" pressed on a project's section or drawing. */
  onShow?: (places: Point[]) => void;
}) {
  const [near, setNear] = useState(false);
  const [pick, setPick] = useState<StreetPick | null>(null);
  const [plans, setPlans] = useState<StreetPlans>(noPlans);
  // For this visit, as the map's modes are.
  const [planned, setPlanned] = useState(true);
  const [inView, setInView] = useState<boolean>();
  const open = useOpenStreet();
  const close = useCallback(() => setPick(null), []);

  // Every project's plans, as the map first comes in to the streets, and as
  // one is closed again, so what was just saved is there; without them,
  // today's streets alone.
  useEffect(() => {
    if (!near) return;
    let live = true;
    streetPlans().then(
      (read) => live && setPlans(read),
      () => {},
    );
    // The panel's code, so a street pressed opens at once.
    void import("./street-panel");
    return () => {
      live = false;
    };
  }, [near, open?.projectId]);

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
    (): StreetLayer => ({
      lanes: true,
      open,
      plans,
      planned,
      onPlansInView: setInView,
      picked: pick?.on ?? null,
      onPress: pressable ? (at) => void press(at) : undefined,
      onNear: () => setNear(true),
    }),
    [open, plans, planned, pick, pressable, press],
  );

  // Over an open project's street it's that one's "I dag" / "Planlagt" too, as its page has it.
  const openId = open?.projectId;
  const shown = open ? open.side === "after" : planned;
  const toggle = useCallback(() => {
    setPlanned(!shown);
    if (openId) chooseStreet(openId, { side: shown ? "before" : undefined });
  }, [shown, openId]);

  return {
    pick,
    close,
    layer,
    plans,
    /** The planned streets shown or today's, while the map is in close enough for streets; `inView`: there's one in sight to change. */
    switch: useMemo(() => (inView === undefined ? undefined : { on: inView && shown, inView, toggle }), [inView, shown, toggle]),
    planned,
    showPlanned: useCallback(() => setPlanned(true), []),
  };
}

/**
 * The layer with the projects on the map: those with a planned street show
 * it, in the colour of their status there (in Tidsreise, that year's). Not
 * one finished by today (`all` has them as they stand), which is today's
 * street, as OpenStreetMap has it. One on a street that's there with no plan
 * known is that street outlined.
 */
export function useStreetsWith(layer: StreetLayer, projects: readonly ListProject[], all: readonly ListProject[], year: number | null): StreetLayer {
  return useMemo(() => {
    const status = new Map(projects.map((project) => [project.id, project.status]));
    const finished = new Set(all.flatMap((project) => (project.status === "completed" ? [project.id] : [])));
    const plans = layer.plans.flatMap((plan) => {
      const its = status.get(plan.projectId);
      return its && !finished.has(plan.projectId) && plan.projectId !== layer.open?.projectId ? [{ ...plan, status: its }] : [];
    });
    const laid = new Set([...(layer.planned === false ? [] : plans.map(({ projectId }) => projectId)), layer.open?.projectId]);
    const traced = projects.flatMap((project) => (project.geometryType === "line" && project.geometry.length > 1 && !laid.has(project.id) && isOnStreet(project) && !isLongDone(project, year) ? [{ id: project.id, title: project.title, status: project.status, line: project.geometry }] : []));
    return { ...layer, plans, projects, traced };
  }, [layer, projects, all, year]);
}
