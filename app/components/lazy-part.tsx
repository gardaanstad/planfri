/**
 * Code apart from the page's that the page still renders at once when its
 * address asks for it, as an entry on `/sted/oslo`: it loads with the page
 * then (the server preloads it, server/production.ts, and the module using
 * it waits for it before the page hydrates), or ahead while the page is
 * idle, or as it's asked for.
 *
 * Its components render it in place once it has loaded, rather than by
 * React.lazy alone: a lazy component suspends on its first render even
 * when its code is in, and an update reaching the server's HTML before it
 * resumed would render it anew. Before then, in the browser, they render
 * nothing until it has; on the server, they wait for it. Each keeps the
 * way it first rendered, so the code coming in doesn't remount it.
 */
import { lazy, Suspense, useState, type ComponentType } from "react";

export type LazyPart<M> = {
  /** Loads it, once (again if it failed). */
  load: () => Promise<M>;
  /** The module, once loaded. */
  readonly loaded: M | null;
  /** One of its components. */
  component: <P extends object>(pick: (module: M) => ComponentType<P>) => ComponentType<P>;
};

export function lazyPart<M>(load: () => Promise<M>): LazyPart<M> {
  let code: Promise<M> | null = null;
  let loaded: M | null = null;
  const part: LazyPart<M> = {
    // A load that failed is forgotten, so the next asks again rather than
    // failing as it did (it may have been the network, for a moment).
    load: () =>
      (code ??= load().then(
        (module) => (loaded = module),
        (error: unknown) => {
          code = null;
          throw error;
        },
      )),
    get loaded() {
      return loaded;
    },
    component<P extends object>(pick: (module: M) => ComponentType<P>) {
      const Lazy = lazy(() => part.load().then((module) => ({ default: pick(module) })));
      function Part(props: P) {
        const [Loaded] = useState(() => loaded && pick(loaded));
        if (Loaded) return <Loaded {...props} />;
        if (typeof window === "undefined") return <Lazy {...props} />;
        return (
          <Suspense fallback={null}>
            <Lazy {...props} />
          </Suspense>
        );
      }
      return Part;
    },
  };
  return part;
}
