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
  storedTransitPart,
  storeTransit,
  storeTransitPart,
  subscribeTransit,
} from "../lib/explore-state";
import { type TransitIndex, type TransitLine, transitFiles } from "../lib/transit";
import type { TransitCover, TransitLayer, TransitPick } from "./project-map";
import type { TransitView } from "./transit-panel";

const linesShown = () => storedTransitPart("lines");
const vehiclesShown = () => storedTransitPart("vehicles");
const speedsShown = () => storedTransitPart("speeds");
const shownAtFirst = () => true;
const hiddenAtFirst = () => false;

// The panel's view, kept in this browser: whoever reads frequencies keeps
// reading them.
const viewKey = "planfri-transit-view";
function storedView(): TransitView {
  try {
    return localStorage.getItem(viewKey) === "lines" ? "lines" : "departures";
  } catch {
    return "departures";
  }
}

/**
 * The map's transit layer: whether it's on and whether it shows its lines
 * and its vehicles (kept in this browser), the station or stretch of line
 * picked on it, what its panel shows, the lines brought out on the map, and
 * its lines once read. `onPick` hears a pick on the map, to open its panel;
 * `cover` says where that panel lies over the map, for the map to move the
 * pick clear of it.
 */
export function useTransit({
  onPick,
  cover,
  closeOnMapTap = true,
}: {
  onPick?: (pick: TransitPick) => void;
  cover?: () => TransitCover | null;
  /** A press on the map away from the layer closes the pick. */
  closeOnMapTap?: boolean;
} = {}) {
  const on = useSyncExternalStore(subscribeTransit, storedTransit, () => false);
  const network = useSyncExternalStore(subscribeTransit, linesShown, shownAtFirst);
  const vehicles = useSyncExternalStore(subscribeTransit, vehiclesShown, shownAtFirst);
  const toggleNetwork = useCallback(() => storeTransitPart("lines", !network), [network]);
  const toggleVehicles = useCallback(() => storeTransitPart("vehicles", !vehicles), [vehicles]);
  const speeds = useSyncExternalStore(subscribeTransit, speedsShown, hiddenAtFirst);
  // Speeds are the lines' own look: turned on, the lines show too.
  const toggleSpeeds = useCallback(() => {
    if (!speeds && !network) storeTransitPart("lines", true);
    storeTransitPart("speeds", !speeds);
  }, [speeds, network]);
  const [pick, setPick] = useState<TransitPick | null>(null);
  const [lines, setLines] = useState<Map<string, TransitLine> | null>(null);
  useEffect(() => {
    if (!on || lines) return;
    const controller = new AbortController();
    fetch(transitFiles.lines, { signal: controller.signal })
      .then((response) => response.json() as Promise<TransitIndex>)
      .then((index) => setLines(new Map(index.lines.map((line) => [line.id, line]))))
      .catch(() => {
        /* Vehicles and departures fall back on Entur's colours. */
      });
    return () => controller.abort();
  }, [on, lines]);
  const toggle = useCallback(() => {
    if (on) setPick(null);
    storeTransit(!on);
  }, [on]);
  // Nothing shows it until a station is picked, after hydration.
  const [view, setViewState] = useState<TransitView>(() =>
    typeof window === "undefined" ? "departures" : storedView(),
  );
  const setView = useCallback((next: TransitView) => {
    setViewState(next);
    try {
      localStorage.setItem(viewKey, next);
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
  const close = useCallback(() => {
    setPick(null);
    setHighlighted(null);
  }, []);
  const picked = useRef(onPick);
  const covered = useRef(cover);
  const tapCloses = useRef(closeOnMapTap);
  useEffect(() => {
    picked.current = onPick;
    covered.current = cover;
    tapCloses.current = closeOnMapTap;
  });
  const select = useCallback((next: TransitPick | null) => {
    if (!next && !tapCloses.current) return;
    setPick(next);
    if (next) picked.current?.(next);
  }, []);
  const layer = useMemo<TransitLayer | undefined>(
    () =>
      on
        ? {
            lines,
            network,
            vehicles,
            speeds,
            selectedId: pick?.id ?? null,
            // A stretch shows its ends and its lines.
            picked: !pick ? [] : pick.kind === "station" ? [pick.id] : pick.ends.map((end) => end.id),
            onSelect: select,
            // The speed view draws corridors whole: no line of them to bring out.
            highlight: pick && !speeds ? highlight : null,
            kept: pick?.kind === "section" && !speeds ? pick.lines.map((line) => line.id) : null,
            cover: () => covered.current?.() ?? null,
          }
        : undefined,
    [on, lines, network, vehicles, speeds, pick, select, highlight],
  );
  return {
    on,
    toggle,
    network,
    vehicles,
    toggleNetwork,
    toggleVehicles,
    speeds,
    toggleSpeeds,
    pick: on ? pick : null,
    close,
    lines,
    layer,
    view,
    setView,
    setHighlight: setHighlighted,
  };
}
