"use client";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  use,
  useCallback,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";

/**
 * Desktop: the explorer's map area, where a project is drawn instead of on
 * a small map in the sidebar (see `DrawingMap`). Null on phones, and outside
 * the explorer.
 *
 * Held in a store the context passes (the same one always), not in the
 * context's value: a value set as the page hydrates made React hydrate the
 * whole list at once, as it can't tell whether rows not yet hydrated read
 * it, and rendered the explorer again.
 */
class Surface {
  private element: HTMLElement | null = null;
  private listeners = new Set<() => void>();
  constructor(private off: boolean) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  read = () => (this.off ? null : this.element);
  set(element: HTMLElement | null, off = this.off) {
    if (element === this.element && off === this.off) return;
    this.element = element;
    this.off = off;
    for (const listener of this.listeners) listener();
  }
  setOff(off: boolean) {
    this.set(this.element, off);
  }
}
const SurfaceContext = createContext<Surface | null>(null);
const none = () => () => {};
const nothing = () => null;

export function DrawSurfaceProvider({
  off,
  children,
}: {
  /** Phones draw in the sidebar. */
  off: boolean;
  children: ReactNode;
}) {
  const [surface] = useState(() => new Surface(off));
  useLayoutEffect(() => surface.setOff(off), [surface, off]);
  return <SurfaceContext value={surface}>{children}</SurfaceContext>;
}

/** The element a project is drawn in, under a `DrawSurfaceProvider`. */
export function DrawSurface(props: ComponentProps<"div">) {
  const surface = use(SurfaceContext);
  // Stable, so the explorer's renders don't set it to null and back.
  const ref = useCallback((element: HTMLDivElement | null) => surface?.set(element), [surface]);
  return <div ref={ref} {...props} />;
}

/** The explorer's map area to draw in, or null (see `Surface`). */
export function useDrawSurface() {
  const surface = use(SurfaceContext);
  return useSyncExternalStore(surface?.subscribe ?? none, surface?.read ?? nothing, nothing);
}
