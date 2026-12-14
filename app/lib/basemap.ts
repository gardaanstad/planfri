/**
 * Where the base map comes from (app/components/map-style.ts), for the
 * server too: pages with the map ask for its tile index as they load.
 */
export const basemapOrigin = "https://tiles.openfreemap.org";
/** OpenFreeMap's tile index, naming its tiles' current version. */
export const tileIndexUrl = `${basemapOrigin}/planet`;
/** Builds for the specs (NEXT_PUBLIC_BASEMAP=off) leave the base map out. */
export const basemapBuilt = process.env.NEXT_PUBLIC_BASEMAP !== "off";
