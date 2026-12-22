"use client";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { reducedMotion } from "../lib/media";
import { animatePanelBack, animatePanelOut } from "./sidebar-panel";

/** The explorer's panels, bottom to top. */
export type Layer =
  | "saved"
  | "alerts"
  | "suggestions"
  | "users"
  | "account"
  | "transit"
  | "street"
  | "entry"
  | "project"
  | "profile"
  | "editor";
/** A header page over the list, one at a time: under any other panel. */
export type SectionLayer = Extract<Layer, "saved" | "alerts" | "suggestions" | "users" | "account">;
/**
 * The panels' order; an entry (see `lib/entries.ts`) lies under the project
 * opened from it, or over the one it was opened from.
 */
const layerOrder = (entryOverProject: boolean): Layer[] => [
  "saved",
  "alerts",
  "suggestions",
  "users",
  "account",
  "transit",
  "street",
  ...(entryOverProject ? ["project", "entry"] as const : ["entry", "project"] as const),
  "profile",
  "editor",
];

/**
 * The explorer's panel stack as it animates: the open panels (`live`), and
 * those still on their way out. Desktop panels slide away in the sidebar;
 * on phones, drawers animate themselves.
 */
export function usePanelLayers({
  live,
  entryOverProject = false,
  isMobile,
  panelRef,
}: {
  live: Layer[];
  /** The entry lies over the project, not under it. */
  entryOverProject?: boolean;
  isMobile: boolean;
  /** The desktop sidebar the panels are in. */
  panelRef: RefObject<HTMLElement | null>;
}) {
  // Closed panels stay until they have animated away. A panel replaced by
  // another in the same step (Lagret for the profile, say) goes at once on
  // desktop; a phone holds its drawer under the new one until that is up.
  const [exitingState, setExiting] = useState<Layer[]>([]);
  let exiting = exitingState;
  const [heldState, setHeld] = useState<Layer[]>([]);
  let held = heldState;
  const [previousLayers, setPreviousLayers] = useState(live);
  if (previousLayers.join() !== live.join()) {
    const added = live.filter((layer) => !previousLayers.includes(layer));
    const removed = previousLayers.filter((layer) => !live.includes(layer));
    setPreviousLayers(live);
    exiting = [
      ...exiting.filter((layer) => !live.includes(layer)),
      ...(added.length ? [] : removed),
    ];
    setExiting(exiting);
    held = isMobile && added.length ? removed : [];
    setHeld(held);
  }
  const layers = layerOrder(entryOverProject).filter(
    (layer) => live.includes(layer) || exiting.includes(layer),
  );
  const leaving = (layer: Layer) =>
    exiting.includes(layer) || held.includes(layer);

  // Closed panels animate away, then leave; opened again on the way, they
  // come back from where they got to.
  // Phones: drawers animate themselves, and report when they are gone.
  const exits = useRef(new Map<Layer, Animation>());
  useLayoutEffect(() => {
    if (isMobile) return;
    const aside = panelRef.current;
    const reduced = reducedMotion();
    for (const [layer, exit] of exits.current) {
      if (exiting.includes(layer)) continue;
      exits.current.delete(layer);
      const element = aside?.querySelector<HTMLElement>(
        `[data-sidebar-layer="${layer}"]`,
      );
      if (element && previousLayers.includes(layer) && !reduced)
        animatePanelBack(element, exit);
      else exit.cancel();
    }
    for (const layer of exiting) {
      if (exits.current.has(layer)) continue;
      const element = aside?.querySelector<HTMLElement>(
        `[data-sidebar-layer="${layer}"]`,
      );
      if (!element || reduced) {
        setExiting((current) => current.filter((item) => item !== layer));
        continue;
      }
      const exit = animatePanelOut(element);
      exits.current.set(layer, exit);
      exit.finished.then(
        () => {
          if (exits.current.get(layer) !== exit) return;
          exits.current.delete(layer);
          setExiting((current) => current.filter((item) => item !== layer));
        },
        () => {
          /* Opened again. */
        },
      );
    }
  }, [exiting, previousLayers, isMobile, panelRef]);

  // Closing a panel returns focus to what opened it (projects do their own).
  const layerTriggers = useRef(new Map<Layer, HTMLElement>());
  const shownLayers = useRef<Layer[]>([]);
  function rememberTrigger(layer: Layer) {
    if (document.activeElement instanceof HTMLElement)
      layerTriggers.current.set(layer, document.activeElement);
  }
  useEffect(() => {
    const gone = shownLayers.current.filter(
      (layer) => layer !== "project" && !live.includes(layer),
    );
    shownLayers.current = live;
    for (const layer of gone) {
      const trigger = layerTriggers.current.get(layer);
      layerTriggers.current.delete(layer);
      if (trigger?.isConnected)
        requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
    }
  });

  return {
    /** Every panel shown, open or leaving, bottom to top. */
    layers,
    exiting,
    /** Phones: drawers held under the one replacing them until it is up. */
    held,
    setHeld,
    /** A phone's drawer has animated away. */
    exited: (layer: Layer) =>
      setExiting((current) => current.filter((item) => item !== layer)),
    leaving,
    /** Notes what has focus, to return it there when the layer closes. */
    rememberTrigger,
  };
}
