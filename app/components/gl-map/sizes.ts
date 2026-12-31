/**
 * How large what's drawn of a project is, by the zoom: for the renderer, and
 * for the page, which says what's drawn where. Apart from the shapes' own
 * drawing (shapes.ts), which is the worker's alone.
 */
import { ladderAt, type TransitLadder } from "../../lib/transit";

/** So many CSS pixels, at every zoom or by it (the app's). */
export type Size = number | TransitLadder;
export const sizeAt = (size: Size, zoom: number) => (typeof size === "number" ? size : ladderAt(size, zoom));

/** How large the projects' dots are of their size close in, by the app's zoom: farther out a city's lie close, and small ones leave the map to be seen between them. */
const dotScale: TransitLadder = [[5, 0.8], [10.5, 0.62], [12, 0.7], [13, 0.86], [14, 1]];
export const dotSizeAt = (zoom: number) => ladderAt(dotScale, zoom);

/** How strong a stroke or a dot is now: `aside`, if it's told one, while it's to step back for a project that's open. */
export const strengthNow = ({ opacity, aside }: { opacity: number; aside?: number }, stepBack: boolean) => (stepBack && aside !== undefined ? aside : opacity);
