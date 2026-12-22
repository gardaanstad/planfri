/**
 * What's known of the live vehicle that's open, for the sheet that tells of
 * it on phones (transit-panel.tsx). It changes every few seconds, so it's
 * kept here for the sheet alone to read: in the explorer's state, each
 * report would draw the whole page again.
 */
import { useSyncExternalStore } from "react";
import type { VehicleMode } from "../lib/entur-vehicles";

/** A vehicle in words, as its card on the map and its sheet say it. */
export type VehicleFacts = {
  mode: VehicleMode;
  /** Its line's code on its colour; its mode, where it has none. */
  code: string;
  color: string;
  /** Where it's going: "Oslo S", or null. */
  destination: string | null;
  /** Its line's name, and where it's from. */
  line: string | null;
  origin: string | null;
  /** "2 min forsinket", and whether it's off its time. */
  status: string;
  late: boolean;
  /** "God plass", if its operator says. */
  occupancy: string | null;
  /** "posisjon kl. 19:36". */
  seen: string | null;
  /** What there is to say of its place on the map but for when it was there: "omtrentlig posisjon"; null where it reported it. */
  about: string | null;
};

let facts: VehicleFacts | null = null;
const listeners = new Set<() => void>();

/** Kept once it's closed, for its sheet to slide away with. */
export function tellOfVehicle(next: VehicleFacts) {
  if (facts && (Object.keys(next) as (keyof VehicleFacts)[]).every((key) => facts![key] === next[key])) return;
  facts = next;
  for (const listener of listeners) listener();
}

export const useOpenVehicle = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => facts,
    () => null,
  );
