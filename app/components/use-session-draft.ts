"use client";
import { useCallback, useSyncExternalStore } from "react";

const prefix = "planfri-draft:";
// Where drafts are held when the tab's storage is blocked: the page's life.
const held = new Map<string, string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function read(key: string) {
  try {
    return sessionStorage.getItem(prefix + key) ?? "";
  } catch {
    return held.get(key) ?? "";
  }
}

function write(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(prefix + key, value);
    else sessionStorage.removeItem(prefix + key);
  } catch {
    if (value) held.set(key, value);
    else held.delete(key);
  }
  for (const listener of listeners) listener();
}

const none = () => "";

/**
 * Text being written that outlives the box it's in: a comment begun on a
 * project, closed and opened again in the same tab, is still there.
 * Emptied (sent, or cleared by hand), it's gone. The server, with no tab
 * to read, renders it empty; the page fills it in as it hydrates.
 */
export function useSessionDraft(key: string) {
  const value = useSyncExternalStore(subscribe, () => read(key), none);
  const set = useCallback((next: string) => write(key, next), [key]);
  return [value, set] as const;
}
