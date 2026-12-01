"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { storedTransit, storeTransit, subscribeTransit } from "../lib/explore-state";
import { type TransitIndex, type TransitLine, transitFiles } from "../lib/transit";
import type { TransitCover, TransitLayer, TransitStation } from "./project-map";
import type { TransitView } from "./transit-panel";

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
 * The map's transit layer: whether it's on (kept in this browser), the
 * station picked on it, what its panel shows, the line brought out on the
 * map, and its lines once read. `onPick` hears a station picked on the
 * map, to open its panel; `cover` says where that panel lies over the map,
 * for the map to move the station clear of it.
 */
export function useTransit({
  onPick,
  cover,
  closeOnMapTap = true,
}: {
  onPick?: (station: TransitStation) => void;
  cover?: () => TransitCover | null;
  /** A press on the map away from stations closes the station. */
  closeOnMapTap?: boolean;
} = {}) {
  const on = useSyncExternalStore(subscribeTransit, storedTransit, () => false);
  const [station, setStation] = useState<TransitStation | null>(null);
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
    if (on) setStation(null);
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
    setStation(null);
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
  const select = useCallback((next: TransitStation | null) => {
    if (!next && !tapCloses.current) return;
    setStation(next);
    if (next) picked.current?.(next);
  }, []);
  const layer = useMemo<TransitLayer | undefined>(
    () =>
      on
        ? {
            lines,
            selectedId: station?.id ?? null,
            onSelect: select,
            highlight: station ? highlight : null,
            cover: () => covered.current?.() ?? null,
          }
        : undefined,
    [on, lines, station, select, highlight],
  );
  return {
    on,
    toggle,
    station: on ? station : null,
    close,
    lines,
    layer,
    view,
    setView,
    setHighlight: setHighlighted,
  };
}
