/**
 * A district's band inside its edge (map-projects.ts's `bandAt`): as wide as
 * its cap, or halfway across the district where that's less, read at each
 * of MapLibre's whole zooms and interpolated by powers of two between them.
 */

/** `cap` in CSS pixels; `inner`, the district's width inside, in world pixels at zoom 0. */
export type Band = { cap: number; inner: number };

/** The band's width at MapLibre's zoom; `share` 1 for the band, 0.5 for its offset inward. */
export function bandWidth({ cap, inner }: Band, share: number, glZoom: number) {
  const at = (z: number) => Math.min(cap * share, inner * 2 ** z * share);
  const last = 18;
  if (glZoom <= 0) return at(0);
  if (glZoom >= last) return at(last);
  const z0 = Math.floor(glZoom);
  return at(z0) + (at(z0 + 1) - at(z0)) * (2 ** (glZoom - z0) - 1);
}
