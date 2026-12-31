let arrived: () => void;
/**
 * The page has what it opens with: the line is free from then for what it
 * asks for next, the map's worker and tiles first (explorer.tsx). As it's
 * about to hydrate, where it waited for data (web/entry-client.tsx); once
 * it's live, where that came with it (community-provider.tsx).
 */
export const dataIn = new Promise<void>((resolve) => (arrived = resolve));
export const dataArrived = () => arrived();
