/**
 * Where the base map comes from (app/components/map-style.ts), for the
 * server too: pages with the map ask for its tile index as they load.
 */
export const basemapOrigin = "https://tiles.openfreemap.org";
/** OpenFreeMap's tile index, naming its tiles' current version. */
export const tileIndexUrl = `${basemapOrigin}/planet`;
/** Builds for the specs (NEXT_PUBLIC_BASEMAP=off) leave the base map out. */
export const basemapBuilt = process.env.NEXT_PUBLIC_BASEMAP !== "off";
/**
 * Where the map's own renderer reads the baked overview (scripts/bake.ts):
 * a build's own copy, named by its content and kept for good
 * (scripts/bake/build.ts), or in development, and a build without one,
 * the machine's bake as it lies (server/baked.ts).
 */
export const bakedBase = process.env.NEXT_PUBLIC_BAKED_BASE || "/baked/";

/**
 * Whether the base map is drawn: builds for the specs leave it out (drawing
 * vector tiles with software WebGL is slow there and loads them over the
 * network), unless a spec that needs it opts in with
 * `localStorage["planfri:basemap"] = "on"`.
 */
export function basemapEnabled() {
  if (basemapBuilt) return true;
  try {
    return localStorage.getItem("planfri:basemap") === "on";
  } catch {
    return false;
  }
}

/** The base maps' credits, as the map's corner shows them. */
export const mapAttribution =
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
export const osmAttribution =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
/** The transit layer's, after the base map's. */
export const enturCredit = 'Rutedata <a href="https://entur.no" target="_blank" rel="noreferrer">Entur</a>';
