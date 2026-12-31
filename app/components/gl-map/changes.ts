/**
 * A long list told to the renderer as it changes: those new in it, and for
 * each its place, among the list told before or, below zero, among the new.
 * A project brought out changes a few of some hundreds of strokes; written
 * out whole, they were copied across to the worker each time.
 */
export type Changes<T> = { places: Int32Array; fresh: T[] };

/** The teller's side: what's told, each thing as itself until it's another. Null where nothing changed. */
export function telling<T extends object>() {
  let before = new Map<T, number>();
  return (list: readonly T[]): Changes<T> | null => {
    const places = new Int32Array(list.length);
    const fresh: T[] = [];
    let same = list.length === before.size;
    const now = new Map<T, number>();
    for (const [index, item] of list.entries()) {
      const place = before.get(item);
      if (place !== index) same = false;
      places[index] = place ?? ~(fresh.push(item) - 1);
      now.set(item, index);
    }
    if (same) return null;
    before = now;
    return { places, fresh };
  };
}

/** The hearer's: the list as it is now, from what it was. */
export const heard = <T>(before: readonly T[], { places, fresh }: Changes<T>) => Array.from(places, (place) => (place < 0 ? fresh[~place] : before[place]));
