let arrived: () => void;
/**
 * The page has the data it hydrates with, and is about to
 * (web/entry-client.tsx): the line is free from then for what it asks for
 * next, and the page's thread is busy for a while.
 */
export const dataIn = new Promise<void>((resolve) => (arrived = resolve));
export const dataArrived = () => arrived();
