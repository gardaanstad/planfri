let arrived: () => void;
/**
 * The page has what it opens with: the line is free from then for what it
 * asks for next, the map's worker and tiles first (explorer.tsx). As it's
 * about to hydrate, where it waited for data (web/entry-client.tsx); once
 * it's live, where that came with it (community-provider.tsx).
 */
export const dataIn = new Promise<void>((resolve) => (arrived = resolve));
export const dataArrived = () => arrived();

let rested: () => void;
const mapDrawn = new Promise<void>((resolve) => (rested = resolve));
/** The map has drawn all of its first view (planfri-map.tsx). */
export const mapRested = () => rested();
/** Once it has, and so left the line free; or after a while, where there's no map or it's slow in coming. */
export const afterMap = () => Promise.race([mapDrawn, new Promise<void>((resolve) => setTimeout(resolve, 5_000))]);
