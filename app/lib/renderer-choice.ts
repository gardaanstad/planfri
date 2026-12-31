/**
 * Which engine draws the explorer's map. By default its shell
 * (map-shell.tsx): the map's own renderer, drawing in a worker (in Firefox
 * on the page's thread), wherever it can, MapLibre where it can't yet.
 * Chosen otherwise for a build by NEXT_PUBLIC_RENDERER, or in one browser by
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

const workerlessKey = "planfri:renderer-workerless";
let workerless = false;
/** Whether this browser has shown it can't draw from a worker. Asked again once it's another version. */
function knownWorkerless() {
  try {
    return workerless || localStorage.getItem(workerlessKey) === navigator.userAgent;
  } catch {
    return workerless;
  }
}
/**
 * The worker couldn't draw: the own renderer draws on the page's thread
 * for the rest of the visit, and on later ones (`kept`) where the browser
 * has no WebGL in workers at all (Safari before 17, which older iPhones
 * stay on). There's no asking it: one may have it on the page alone.
 */
export function forgoWorker(kept: boolean) {
  workerless = true;
  if (!kept) return;
  try {
    localStorage.setItem(workerlessKey, navigator.userAgent);
  } catch {
    /* Found out anew next time. */
  }
}
export const glWorkerChosen = () => chosen() !== "gl" && !drawsApart && !knownWorkerless();

/**
 * Firefox, and those made of it (Zen), show what a worker draws on its own
 * time, not with the page's frame: the map came up to several frames after
 * the groups and markers over it, which slid off their places as it zoomed.
 * Drawn on the page's thread, they're shown together.
 */
const drawsApart = typeof navigator !== "undefined" && / Gecko\/.* Firefox\//.test(navigator.userAgent);

/** Whether the browser has any WebGL to draw a map with, now: MapLibre makes do with the first version. */
export function hasWebGL() {
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}
