/**
 * How the map reads the transit layer's packed files (transit-pack.ts).
 * MapLibre reads them at `transitpack://` addresses, unpacked in its own
 * workers, where the code is sent once when this is first loaded; should
 * that fail, its workers ask the page, which unpacks them.
 */
import maplibregl from "maplibre-gl";
import { type TransitFile, transitFiles } from "../lib/transit";
import { type TransitPacked, transitPackCode, unpackFeatures } from "../lib/transit-pack";

const scheme = typeof location === "undefined" ? "https:" : location.protocol;
const pack = transitPackCode(scheme);
const protocol = pack.prefix.slice(0, -1);
if (typeof window !== "undefined") {
  maplibregl.addProtocol(protocol, pack.load);
  const code = `self.addProtocol(${JSON.stringify(protocol)}, (${transitPackCode.toString()})(${JSON.stringify(scheme)}).load);`;
  maplibregl.importScriptInWorkers(URL.createObjectURL(new Blob([code], { type: "text/javascript" }))).catch(() => {
    /* The page unpacks them instead. */
  });
}

/** A packed file's address for a MapLibre source: `transitpack://` and its host and path. */
export const transitSourceData = (file: TransitFile) =>
  `${pack.prefix}${new URL(transitFiles[file], location.href).href.slice(scheme.length)}`;

/** A packed file, unpacked on the page. */
export async function readPacked<T>(file: TransitFile) {
  const response = await fetch(transitFiles[file]);
  if (!response.ok) throw new Error(`${response.status}`);
  return unpackFeatures((await response.json()) as TransitPacked) as T;
}

