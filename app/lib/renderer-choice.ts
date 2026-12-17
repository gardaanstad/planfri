/**
 * Which engine draws the explorer's map. By default its shell
 * (map-shell.tsx): the map's own renderer, drawing in a worker, wherever
 * it can, MapLibre where it can't yet. Chosen otherwise for a build by
 * NEXT_PUBLIC_RENDERER, or in one browser by
 * `localStorage["planfri:renderer"]`: "maplibre" for MapLibre alone (the
 * map as it was, to compare with), "gl" for the own renderer drawing on the
 * page's thread.
 */
const built = process.env.NEXT_PUBLIC_RENDERER ?? "";
/** Builds with MapLibre alone. */
export const maplibreBuild = built === "maplibre";

function chosen() {
  try {
    return (typeof localStorage !== "undefined" && localStorage.getItem("planfri:renderer")) || built;
  } catch {
    return built;
  }
}

export const maplibreChosen = () => chosen() === "maplibre";
export const glWorkerChosen = () => chosen() !== "gl";
