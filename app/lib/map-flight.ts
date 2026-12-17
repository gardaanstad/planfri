/**
 * Whether the map is flying to a project (or back out): the explorer's
 * `fit` and `center`, either engine. Both step their camera on the page's
 * thread, so anything else the page does then (a panel's content committed,
 * its styles worked out, painted) is a frame the flight drops: work that can
 * wait for the map to settle waits on this (`useMapFlight`).
 *
 * A flight ends at the map's `moveend`, or a little after its own length if
 * none comes (a flight cut short by another, an engine handed over), so
 * nothing waits on it for long.
 */
import { useSyncExternalStore } from "react";

let flying = false;
let timer = 0;
const listeners = new Set<() => void>();

function set(next: boolean) {
  if (next === flying) return;
  flying = next;
  for (const listener of listeners) listener();
}

/** A flight of about `duration` ms begins. */
export function flightStarted(duration: number) {
  clearTimeout(timer);
  timer = window.setTimeout(() => set(false), duration + 300);
  set(true);
}

/** The map has settled (its `moveend`). */
export function flightEnded() {
  clearTimeout(timer);
  set(false);
}

/** Whether the map flies now. */
export const mapFlying = () => flying;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** True while the map flies; renders again when it lands. */
export const useMapFlight = () =>
  useSyncExternalStore(
    subscribe,
    mapFlying,
    () => false,
  );
