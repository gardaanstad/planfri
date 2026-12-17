import "server-only";

/**
 * What changed in what everyone reads, said by the code that changed it:
 * the projects (a save, a deletion, an approved suggestion, or a read that
 * found them changed by someone else), or one project's discussion. A
 * persistent server (docs/hosting.md) tells the CDN which shared pages to
 * drop (lib/server/cdn.ts) and the open pages to read again
 * (`/api/community/live`); on Vercel nothing listens.
 */
export type Change =
  /** `ids`: those added or changed, as far as the read that found it can tell. */
  | { kind: "projects"; ids?: string[] }
  | { kind: "discussion"; projectId: string }
  | { kind: "votes" };

type Listener = (change: Change) => void;

// On globalThis: in development, modules evaluated again share it.
const store = globalThis as typeof globalThis & { planfriChangeListeners?: Set<Listener> };
const listeners = (store.planfriChangeListeners ??= new Set());

/** Calls `listener` on every change from now on; returns what stops it. */
export function onChange(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether anything listens: on Vercel, nothing does. */
export function listening() {
  return listeners.size > 0;
}

/** Tells whoever listens; a listener that fails is logged, not the writer's error. */
export function changed(change: Change) {
  for (const listener of listeners) {
    try {
      listener(change);
    } catch (error) {
      console.error("A change listener failed:", error);
    }
  }
}
