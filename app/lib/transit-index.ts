/**
 * The transit network's index (network-index.json, written with it by
 * scripts/transit.ts: ids, no geometry), read once: which features show
 * each line, which are stations and names, and stations by stop place.
 */
import { transitFiles, type TransitNetworkIndexFile } from "./transit";

export type TransitNetworkIndex = {
  /** Stations and names, drawn from their own source: what fades by feature state. */
  marks: Set<number>;
  /** For each line, the features showing it: for a corridor piece, its slots as bits. */
  lines: Map<string, Map<number, number>>;
  /** Station features by the stop place departures are read for. */
  stations: Map<string, number[]>;
};

let loading: Promise<TransitNetworkIndex> | null = null;
/** The network's index, read once; again after a failure. */
export function loadNetworkIndex() {
  loading ??= fetch(transitFiles.networkIndex)
    .then((response) => {
      if (!response.ok) throw new Error(`${response.status}`);
      return response.json() as Promise<TransitNetworkIndexFile>;
    })
    .then((file) => {
      const lines = new Map<string, Map<number, number>>();
      for (const [line, pairs] of Object.entries(file.lines)) {
        const shown = new Map<number, number>();
        for (let at = 0; at < pairs.length; at += 2) shown.set(pairs[at], pairs[at + 1]);
        lines.set(line, shown);
      }
      const marks = new Set<number>();
      for (let at = 0; at < file.marks.length; at += 2)
        for (let id = file.marks[at]; id <= file.marks[at + 1]; id++) marks.add(id);
      return {
        marks,
        lines,
        stations: new Map(Object.entries(file.stations)),
      };
    })
    .catch((error) => {
      loading = null;
      throw error;
    });
  return loading;
}

