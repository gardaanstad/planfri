/**
 * Code apart from the page's that the page still renders at once when its
 * address asks for it, as an entry on `/sted/oslo`: it loads with the page
 * then (the server preloads it, server/production.ts, and the module using
 * it waits for it before the page hydrates), or ahead while the page is
 * idle, or as it's asked for.
 *
 * Its components render it in place once it has loaded, rather than by
 * React.lazy: a lazy component suspends on its first render even when its
 * code is in. An update reaching the server's HTML before it resumed would
 * render it anew, and React shows what it waited for no sooner than 0.3 s
 * after what stood in for it: every first press on something was that much
 * slower than the next. Before the code is in, in the browser, they render
 * what's `loading`, if anything; on the server, they wait for it.
 */
import { createElement, lazy, useEffect, useState, type ComponentType, type ReactNode } from "react";

export type LazyPart<M> = {
  /** Loads it, once (again if it failed). */
  load: () => Promise<M>;
  /** The module, once loaded. */
  readonly loaded: M | null;
  /** One of its components, `loading` in its place until its code is in. */
  component: <P extends object>(pick: (module: M) => ComponentType<P>, loading?: ReactNode) => ComponentType<P>;
};

/** What else loads ahead while the page is idle (usePreloadPanels in explorer.tsx), said where it's used. */
export const loadsAhead: (() => Promise<unknown>)[] = [];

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
    component<P extends object>(pick: (module: M) => ComponentType<P>, loading: ReactNode = null) {
      const Lazy = lazy(() => part.load().then((module) => ({ default: pick(module) })));
      const own = {
        load: () => part.load().then(pick),
        get loaded() {
          return loaded && pick(loaded);
        },
      };
      function Part(props: P) {
        const Loaded = useLazyPart(own, true);
        if (Loaded) return createElement(Loaded, props);
        return typeof window === "undefined" ? <Lazy {...props} /> : loading;
      }
      return Part;
    },
  };
  return part;
}

/**
 * A part's code for a component that calls it rather than renders it: null
 * until it's in, loaded once it's `wanted`. One that can't be loaded fails
 * the render, as a component's would (page-errors.ts).
 */
export function useLazyPart<M>(part: Pick<LazyPart<M>, "load" | "loaded">, wanted: boolean): M | null {
  const [loaded, setLoaded] = useState(() => part.loaded);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  useEffect(() => {
    if (!wanted || loaded) return;
    let gone = false;
    part.load().then(
      (module) => !gone && setLoaded(() => module),
      (error: unknown) => !gone && setFailure({ error }),
    );
    return () => {
      gone = true;
    };
  }, [part, wanted, loaded]);
  if (failure) throw failure.error;
  return loaded;
}
