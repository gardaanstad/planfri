import "server-only";

/**
 * What changed in what everyone reads, said by the code that changed it:
 * the projects (a save, a deletion, an approved suggestion, or a read that
 * found them changed by someone else), one project's discussion, or a
 * member. The server tells Cloudflare which shared pages to drop (lib/server/cdn.ts)
 * and the open pages to read again (`/api/community/live`).
 *
 * Every change, and every other write that may change what a shared page
 * shows (`written`, for those that say nothing of what: an account renamed
 * or deleted), counts up `generation`: what's kept from what everyone
 * reads (server/shared-cache.ts) holds while it stands still.
 */
export type Change =
  /** `ids`: those added or changed, as far as the read that found it can tell. */
  | { kind: "projects"; ids?: string[] }
  | { kind: "discussion"; projectId: string }
  | { kind: "votes" }
  /** A member's profile edited; `everywhere`, an account gone, its comments with it. */
  | { kind: "member"; everywhere?: boolean };

type Listener = (change: Change) => void;

// On globalThis: in development, modules evaluated again share it.
const store = globalThis as typeof globalThis & {
  planfriChangeListeners?: Set<Listener>;
  planfriGeneration?: { count: number };
};
const listeners = (store.planfriChangeListeners ??= new Set());
const counter = (store.planfriGeneration ??= { count: 0 });

/** Calls `listener` on every change from now on; returns what stops it. */
export function onChange(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether anything listens (purges, open pages). */
export function listening() {
  return listeners.size > 0;
}

/** Counts up with every write that may change what everyone reads. */
export function generation() {
  return counter.count;
}

/** A write that may have changed what everyone reads, whatever it was. */
export function written() {
  counter.count++;
}

/** Tells whoever listens; a listener that fails is logged, not the writer's error. */
export function changed(change: Change) {
  written();
  for (const listener of listeners) {
    try {
      listener(change);
    } catch (error) {
      console.error("A change listener failed:", error);
    }
  }
}
