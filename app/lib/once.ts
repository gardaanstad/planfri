/**
 * Something made as it's first asked for, and kept. A language's collator
 * or clock takes the browser some 10 ms to get ready for, 40 or more of a
 * slow phone's: made as the code around it loads, it's paid for by
 * everyone, most of whom never see what it's for.
 */
export function once<T>(make: () => T) {
  let made: { is: T } | null = null;
  return () => (made ??= { is: make() }).is;
}
