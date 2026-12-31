/**
 * What a page that opens with its first projects alone says of them all
 * (lib/server/first-projects.ts): what the explorer draws of them before
 * the rest are in.
 */
export type ProjectsToCome = {
  /** Rows the list will have. */
  rows: number;
  /** The time rail's last year, and how many are done in each. */
  max: number;
  done: [year: number, count: number][];
};
