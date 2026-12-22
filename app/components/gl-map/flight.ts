/** How the map's animations move: the paces they go at, and a flight's path. */

/** A point of the view in CSS pixels from its top-left corner, or of the world in its pixels at zoom 0. */
export type Spot = { x: number; y: number };
/** A view to be at, its size aside: the middle of it in world pixels at zoom 0, and its zoom. */
export type Place = { x: number; y: number; zoom: number };

export const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** MapLibre's inertia's easing, bezier(0, 0, 0.3, 1): the curve's x for a parameter u solved for t by Newton's method. */
export function inertiaEase(t: number) {
  let u = t;
  for (let i = 0; i < 8; i++) {
    const slope = 6 * (1 - u) * u * 0.3 + 3 * u * u * 0.7;
    if (Math.abs(slope) < 1e-6) break;
    u -= (3 * (1 - u) * u * u * 0.3 + u ** 3 - t) / slope;
    u = Math.max(0, Math.min(1, u));
  }
  return 3 * (1 - u) * u * u + u ** 3;
}

/**
 * The way from one view to another as MapLibre's flyTo goes (van Wijk and
 * Nuij's smooth zooming and panning): far apart, it zooms out on the way and
 * back in. `size` is the view's longer side in pixels, `rho` how far it
 * zooms out. Null where the two are the same.
 */
export function flightPath(from: Place, to: Place, size: number, rho: number): ((t: number) => Place) | null {
  // In pixels at the starting zoom.
  const w0 = size;
  const w1 = w0 / 2 ** (to.zoom - from.zoom);
  const u1 = Math.hypot(to.x - from.x, to.y - from.y) * 2 ** from.zoom;
  const rho2 = rho * rho;
  const r = (i: 0 | 1) => {
    const b = (w1 * w1 - w0 * w0 + (i ? -1 : 1) * rho2 * rho2 * u1 * u1) / (2 * (i ? w1 : w0) * rho2 * u1);
    return Math.log(Math.sqrt(b * b + 1) - b);
  };
  const r0 = r(0);
  let w = (s: number) => Math.cosh(r0) / Math.cosh(r0 + rho * s);
  let u = (s: number) => (w0 * ((Math.cosh(r0) * Math.tanh(r0 + rho * s) - Math.sinh(r0)) / rho2)) / u1;
  let length = (r(1) - r0) / rho;
  if (Math.abs(u1) < 1e-6 || !Number.isFinite(length)) {
    // No way to go: a zoom in place.
    if (Math.abs(w0 - w1) < 1e-6) return null;
    const k = w1 < w0 ? -1 : 1;
    length = Math.abs(Math.log(w1 / w0)) / rho;
    u = () => 0;
    w = (s: number) => Math.exp(k * rho * s);
  }
  return (t) => {
    const share = u(t * length);
    return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share, zoom: from.zoom - Math.log2(w(t * length)) };
  };
}
