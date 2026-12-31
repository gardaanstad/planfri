"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  storedTransit,
  storedTransitVehicles,
  storedTransitView,
  storeTransit,
  storeTransitVehicles,
  storeTransitView,
  subscribeTransit,
} from "../lib/explore-state";
import { retrying } from "../lib/retrying";
import { type TransitIndex, type TransitLine, transitFiles } from "../lib/transit";
import { loadRoutes, type Routes } from "../lib/transit-routes";
import type { TransitCover, TransitFilter, TransitLayer, TransitPick, TransitVehicle, TransitView } from "./map-api";
import type { StationTab } from "./transit-panel";

const shownAtFirst = () => true;
const linesAtFirst = (): TransitView => "lines";
const none: TransitFilter[] = [];
const offRails: TransitFilter[] = ["ferry", "bus"];

// The station panel's tab, kept in this browser: whoever reads frequencies
// keeps reading them.
const tabKey = "planfri-transit-view";
function storedTab(): StationTab {
  try {
    return localStorage.getItem(tabKey) === "lines" ? "lines" : "departures";
  } catch {
    return "departures";
  }
}

/**
 * Whether vehicles are still to come for where the map has moved: heard as
 * each move ends, and only by the bar that says so, as the explorer, which
 * holds the rest, would be rendered again for it.
 */
let vehiclesLoading = false;
const loadingListeners = new Set<() => void>();
function setVehiclesLoading(loading: boolean) {
  if (loading === vehiclesLoading) return;
  vehiclesLoading = loading;
  for (const listener of loadingListeners) listener();
}
export const useVehiclesLoading = () =>
  useSyncExternalStore(
    (listener) => {
      loadingListeners.add(listener);
      return () => loadingListeners.delete(listener);
    },
    () => vehiclesLoading,
    () => false,
  );

/**
 * The map's transit network: whether it's brought forward (`on`; else it's
 * part of the map, at rest), what its lines are then coloured by, whether it
 * shows its vehicles (both kept in this browser) and which modes
 * it leaves out (for the visit); what's picked on it, and those picked on
 * the way there, a panel each, to step back through; the lines brought out
 * on the map, and its lines once read. `onPick` hears a pick on the map, to
 * open its panel; `onFrame`, a line's stations or a station opened from a
 * panel, to bring into sight; `cover`
 * says where the panel lies over the map, for the map to move what's picked
 * clear of it.
 */
export function useTransit({
  onPick,
  onFrame,
  cover,
  closeOnMapTap = true,
  sheets = false,
  taken,
  year = null,
}: {
  onPick?: (pick: TransitPick) => void;
  onFrame?: (points: [lat: number, lng: number][]) => void;
  cover?: () => TransitCover | null;
  /** A press on the map away from the layer closes the pick. */
  closeOnMapTap?: boolean;
  /** Panels are sheets over the map (phones): a vehicle opens in one too, not in a card on it. */
  sheets?: boolean;
  /** Whether the map's presses pick nothing for now, as over something being written. */
  taken?: () => boolean;
  /** Another year than this that the map's shown in (Tidsreise), or null. */
  year?: number | null;
} = {}) {
  const on = useSyncExternalStore(subscribeTransit, storedTransit, () => false);
  const vehicles = useSyncExternalStore(subscribeTransit, storedTransitVehicles, shownAtFirst);
  const toggleVehicles = useCallback(() => storeTransitVehicles(!vehicles), [vehicles]);
  const view = useSyncExternalStore(subscribeTransit, storedTransitView, linesAtFirst);
  const [hidden, setHidden] = useState<TransitFilter[]>(none);
  const toggleMode = useCallback(
    (mode: TransitFilter) => setHidden((now) => (now.includes(mode) ? now.filter((other) => other !== mode) : [...now, mode])),
    [],
  );
  // What's picked, last, and what was picked from: a line from a station's
  // panel, a station from the line's.
  const [picks, setPicks] = useState<TransitPick[]>([]);
  // The pick was stepped back to, not pressed or opened: its panel stands as it was left.
  const [returned, setReturned] = useState(false);
  const pick = picks.at(-1) ?? null;
  // The network is part of the map from where it shows: read then, or as it's brought forward.
  const [near, setNear] = useState(false);
  const onNear = useCallback(() => setNear(true), []);
  const wanted = on || near;
  const [lines, setLines] = useState<Map<string, TransitLine> | null>(null);
  const [routes, setRoutes] = useState<Routes | null>(null);
  useEffect(() => {
    if (!wanted || lines) return;
    const controller = new AbortController();
    // Departures go by Entur's own colours until they come; vehicles wait.
    void retrying(async () => {
      const response = await fetch(transitFiles.lines, { signal: controller.signal });
      if (!response.ok) throw new Error(`${response.status}`);
      return (await response.json()) as TransitIndex;
    }, controller.signal).then((index) => setLines(new Map(index.lines.map((line) => [line.id, line]))));
    return () => controller.abort();
  }, [wanted, lines]);
  // Then where they go, for a line's panel to open whole.
  const asked = on || picks.length > 0;
  useEffect(() => {
    if (!asked || !lines || routes) return;
    const controller = new AbortController();
    void retrying(loadRoutes, controller.signal).then(setRoutes);
    return () => controller.abort();
  }, [asked, lines, routes]);
  const toggle = useCallback(() => {
    if (on) setPicks([]);
    storeTransit(!on);
  }, [on]);
  // Nothing shows it until a station is picked, after hydration.
  const [tab, setTabState] = useState<StationTab>(() => (typeof window === "undefined" ? "departures" : storedTab()));
  const setTab = useCallback((next: StationTab) => {
    setTabState(next);
    try {
      localStorage.setItem(tabKey, next);
    } catch {
      /* Kept for this visit. */
    }
  }, []);
  // Only lines the layer draws are brought out; a bus has nothing to show.
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const highlight = useMemo(
    () => (highlighted && lines?.has(highlighted) ? [highlighted] : null),
    [highlighted, lines],
  );
  // A project pointed at in a panel: its track is marked.
  const [pointed, setPointed] = useState<string | null>(null);
  // As it was when it was last closed, for a step back to bring back.
  const left = useRef<TransitPick[]>([]);
  useEffect(() => {
    if (picks.length) left.current = picks;
  }, [picks]);
  const close = useCallback(() => {
    setPicks([]);
    setHighlighted(null);
    setPointed(null);
  }, []);
  const reopen = useCallback(() => {
    setPicks(left.current);
    setReturned(true);
    return left.current.length > 0;
  }, []);
  const latest = useRef({ onPick, onFrame, cover, closeOnMapTap, routes, taken });
  useEffect(() => {
    latest.current = { onPick, onFrame, cover, closeOnMapTap, routes, taken };
  });
  const frame = useCallback((next: TransitPick) => {
    const points = next.kind === "line" ? latest.current.routes?.of(next.id)?.stops.map((stop) => stop.point) : [next.point];
    if (points) latest.current.onFrame?.(points);
  }, []);
  /** Picked on the map, in place of what was; or, with null, a press away from it all. */
  const select = useCallback((next: TransitPick | null) => {
    if (!next) {
      if (latest.current.closeOnMapTap) setPicks([]);
      return;
    }
    if (latest.current.taken?.()) return;
    setPicks([next]);
    setReturned(false);
    latest.current.onPick?.(next);
  }, []);
  /** A vehicle pressed on the map, or, with null, closed or gone. */
  const showVehicle = useCallback(
    (next: TransitVehicle | null) => {
      if (next) select(next);
      else setPicks((now) => (now.at(-1)?.kind === "vehicle" ? [] : now));
    },
    [select],
  );
  /** Opened from the panel, which steps back to where it was. */
  const open = useCallback(
    (next: TransitPick) => {
      setPicks((now) => [...now, next]);
      setReturned(false);
      setHighlighted(null);
      setPointed(null);
      frame(next);
    },
    [frame],
  );
  const before = picks.at(-2);
  const back = useCallback(() => {
    setPicks((now) => now.slice(0, -1));
    setReturned(true);
    setHighlighted(null);
    setPointed(null);
    if (before) frame(before);
  }, [before, frame]);
  // In the map's own ink until it's brought forward; what's picked lies over
  // it in its colours. Another year has no timetable: its network is at rest.
  const shown = on && year === null ? view : "rest";
  const rolling = on && year === null && vehicles;
  // Its vehicles gone, there's none to tell of: an open one's sheet goes with them.
  if (!rolling && pick?.kind === "vehicle") setPicks([]);
  const layer = useMemo<TransitLayer>(
    () => ({
      lines,
      vehicles: rolling,
      onVehiclesLoading: setVehiclesLoading,
      view: shown,
      year,
      onNear,
      // The other views are of what runs on rails, all of it and nothing else.
      hidden: shown === "rest" ? none : shown === "lines" ? hidden : offRails,
      selectedId: pick?.id ?? null,
      vehicle: pick?.kind === "vehicle" ? pick.id : null,
      onVehicle: sheets ? showVehicle : undefined,
      // A stretch shows its ends and its lines.
      picked: pick?.kind === "station" ? [pick.id] : pick?.kind === "section" ? pick.ends.map((end) => end.id) : [],
      onSelect: select,
      highlight: pick ? highlight : null,
      kept: pick?.kind === "section" ? pick.lines.map((line) => line.id) : pick?.kind === "line" ? [pick.id] : null,
      cover: () => latest.current.cover?.() ?? null,
    }),
    [lines, rolling, shown, year, onNear, hidden, pick, select, highlight, sheets, showVehicle],
  );
  return {
    on,
    toggle,
    vehicles,
    toggleVehicles,
    view,
    setView: storeTransitView,
    hidden,
    toggleMode,
    pick,
    /** Stepped back to, from what was opened from it. */
    returned,
    /** The network has been near enough to show: its panels may be asked for. */
    near: wanted,
    /** What this was opened from, if it was from another panel. */
    before: before ?? null,
    /** Steps back to what this was opened from, if it was from another panel. */
    back: before && back,
    open,
    close,
    lines,
    routes,
    layer,
    /** Opens the last panel again, what it was opened from behind it; false if there was none. */
    reopen,
    tab,
    setTab,
    setHighlight: setHighlighted,
    /** The project pointed at in the panel, if any, and one pointed at now. */
    pointed: pick ? pointed : null,
    setPointed,
  };
}
export type Transit = ReturnType<typeof useTransit>;
