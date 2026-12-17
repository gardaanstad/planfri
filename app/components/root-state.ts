/**
 * What a map's root says of it for tests and scripts (`data-basemap`,
 * `data-transit-network`): kept while the map is on standby under another
 * (map-shell.tsx), so only the map in use says it, and said once it's in use.
 */
export function rootState() {
  const values = new Map<string, string>();
  let root: Element | null = null;
  let standby = false;
  return {
    /** The root the state goes on, as the map's made. */
    attach(element: Element | null) {
      root = element;
      this.standby(standby);
    },
    set(name: string, value: string | null) {
      // Unchanged, the root isn't touched: even the same value set again
      // invalidates the page's styles, laid out again at the next read.
      if ((values.get(name) ?? null) === value) return;
      if (value === null) values.delete(name);
      else values.set(name, value);
      if (!root || standby) return;
      if (value === null) root.removeAttribute(name);
      else root.setAttribute(name, value);
    },
    standby(on: boolean) {
      standby = on;
      if (!root) return;
      for (const [name, value] of values)
        if (on) root.removeAttribute(name);
        else root.setAttribute(name, value);
    },
  };
}
