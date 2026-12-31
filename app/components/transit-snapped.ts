/** The network's corridors as live vehicles are put on their lines (lib/transit-snap.ts), made once a visit. */
import { type SnapNetwork, snapCorridors } from "../lib/transit-snap";
import { transitNetwork } from "./gl-transit";

let made: Promise<SnapNetwork> | null = null;
export const transitSnapNetwork = () =>
  (made ??= transitNetwork().then(async ({ corridors }) => {
    // In a task of its own.
    await new Promise((resolve) => setTimeout(resolve));
    return snapCorridors(corridors);
  }));
