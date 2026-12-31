/**
 * How large what's drawn of a project is, by the zoom: for the renderer, and
 * for the page, which says what's drawn where. Apart from the shapes' own
 * drawing (shapes.ts), which is the worker's alone.
 */
import { ladderAt, type TransitLadder } from "../../lib/transit";

/** So many CSS pixels, at every zoom or by it (the app's). */
export type Size = number | TransitLadder;
export const sizeAt = (size: Size, zoom: number) => (typeof size === "number" ? size : ladderAt(size, zoom));

/** On the way between these zooms (the app's) the projects go from their far look, every line one plain stretch of its colour, to being drawn as the roads and railways they are: between two of the steps the map rests on, so it never rests halfway. */
export const farUntil = [9.05, 9.5] as const;
/** Farther out than this, what's drawn of the projects lies under the map's names, which stay on their places. */
export const underNames = (zoom: number) => zoom < farUntil[1];

/** How large the projects' dots are of their size close in, by the app's zoom: specks seen from far off, and in a city, where they lie close, small enough for the map to be seen between them. */
const dotScale: TransitLadder = [[5, 0.4], [6.5, 0.38], [10.5, 0.62], [12, 0.7], [13, 0.86], [14, 1]];
export const dotSizeAt = (zoom: number) => ladderAt(dotScale, zoom);

/** How strong a stroke or a dot is now: `aside`, if it's told one, while it's to step back for a project that's open. */
export const strengthNow = ({ opacity, aside }: { opacity: number; aside?: number }, stepBack: boolean) => (stepBack && aside !== undefined ? aside : opacity);
