/**
 * `fn` worked out once per list, held while the list is: the projects'
 * list is one array per read of them (`decodeList` holds one per wire
 * list, and the server one wire list per snapshot), so what's derived from
 * the whole list is worked out once per snapshot on the server, and once
 * per read in the browser, however many renders ask for it.
 */
export function perList<L extends object, R>(fn: (list: L) => R): (list: L) => R {
  const held = new WeakMap<L, R>();
  return (list) => {
    if (held.has(list)) return held.get(list)!;
    const result = fn(list);
    held.set(list, result);
    return result;
  };
}
