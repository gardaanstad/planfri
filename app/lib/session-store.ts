"use client";
import { useSyncExternalStore } from "react";
import type { authClient as AuthClient } from "./auth-client";

export type SessionUser = typeof AuthClient.$Infer.Session.user;
type Client = typeof AuthClient;

/**
 * Who is signed in, as the page knows it. The server renders it
 * (`initialUser`), so a page needs no session request of its own; this holds
 * what has changed since, on the client: a sign-out, a profile saved, a
 * session ended elsewhere. Written only on the client, after hydration, so
 * the server never shares it between requests.
 */
let known: { user: SessionUser | null } | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = () => known;
const readServer = () => undefined;

/** The signed-in user: the server's until the client learns otherwise. */
export function useSessionUser(initialUser: SessionUser | null) {
  const current = useSyncExternalStore(subscribe, read, readServer);
  return current ? current.user : initialUser;
}

/** Sets who is signed in; the same user again changes nothing. */
export function setSessionUser(user: SessionUser | null) {
  if (known && sameUser(known.user, user)) return;
  known = { user };
  for (const listener of listeners) listener();
}

/** Dates as the server sent them or as JSON: the same either way. */
function sameUser(a: SessionUser | null, b: SessionUser | null) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * better-auth's client (about 11 KB gzipped), loaded only when it's needed:
 * signing in or out, account changes, and, once the page is idle, keeping a
 * signed-in session fresh (AuthProvider).
 */
let client: Promise<Client> | null = null;
let loaded: Client | null = null;
const loadedListeners = new Set<(client: Client) => void>();
export function loadAuthClient() {
  return (client ??= import("./auth-client").then(({ authClient }) => {
    loaded = authClient;
    for (const listener of loadedListeners) listener(authClient);
    return authClient;
  }));
}
/** Runs `listener` with the client once it has loaded, by whoever. */
export function whenAuthClientLoads(listener: (client: Client) => void) {
  if (loaded) listener(loaded);
  else loadedListeners.add(listener);
  return () => {
    loadedListeners.delete(listener);
  };
}

/**
 * Reads the session again from the database, past the cookie's cache. What
 * changed is saved already: a failure here leaves the page as it was.
 */
export async function refreshSession() {
  try {
    const authClient = await loadAuthClient();
    const { data, error } = await authClient.getSession({
      query: { disableCookieCache: true },
    });
    if (!error) setSessionUser(data?.user ?? null);
  } catch {
    /* Offline, or the client didn't load. */
  }
}
