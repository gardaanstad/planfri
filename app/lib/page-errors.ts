/**
 * What goes wrong in the browser once the page is up: code that fails to
 * load, and errors React meets while rendering, which the server hears of
 * (`/api/client-errors`) so a page that broke on someone's phone shows in
 * the logs.
 *
 * The page's code comes in parts (`dynamic()`, `lazyPart`), each loaded as
 * it's first needed or ahead while the page is idle. A part can fail to
 * load: after a deploy, a page left open asks for files the new version
 * doesn't have (Vercel serves the current deployment's alone), and on a
 * phone the network can drop as it's asked for. Loading the page again
 * gets the version that's there, whole.
 */

/** What Vite's loader failed on (`vite:preloadError`), as it rethrows it. */
const failedLoads = new WeakSet<object>();

/**
 * Notes the parts Vite's loader fails to load, so `isCodeError` knows them
 * however the browser words it. Its default, rethrowing the error, is
 * kept: kept from it, the loader resolves the part as `undefined`, which
 * React then fails on as it renders.
 */
export function watchCodeLoads() {
  addEventListener("vite:preloadError", (event) => {
    const error = (event as Event & { payload?: unknown }).payload;
    if (error && typeof error === "object") failedLoads.add(error);
  });
}

// How Chromium, Safari and Firefox word a module that didn't load, and
// Vite a part's stylesheet.
const codeMessages =
  /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i;

/** Whether an error is a part of the page's code that failed to load. */
export function isCodeError(error: unknown) {
  if (error && typeof error === "object" && failedLoads.has(error)) return true;
  return codeMessages.test(error instanceof Error ? error.message : String(error));
}

const reloadedKey = "planfri:reloaded";

/**
 * Loads the page again (or `href`, where a press was headed) for the code
 * that's there now, if `error` is code that failed to load. Not offline,
 * nor again within a minute of the last time: the page would be the same,
 * and fail the same way. Whether it does.
 */
export function reloadForCode(error: unknown, href?: string) {
  if (!isCodeError(error) || !navigator.onLine) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem(reloadedKey) ?? 0) < 60_000) return false;
    sessionStorage.setItem(reloadedKey, String(Date.now()));
  } catch {
    // Without sessionStorage, reload anyway.
  }
  if (href) location.assign(href);
  else location.reload();
  return true;
}

export type ErrorKind = "caught" | "uncaught" | "recoverable" | "map";

// A page that fails over and over tells the server a few times, not on
// every render.
let reports = 0;
const reported = new Set<string>();
// The build, by the name of the file this is in (its hash).
const build = import.meta.url.split("/").pop()?.split("?")[0];

/** Tells the server what went wrong (`/api/client-errors`), once per error, a few at most. */
export function reportError(kind: ErrorKind, error: unknown, componentStack?: string) {
  if (import.meta.env.DEV || reports >= 8) return;
  const message = describe(error);
  if (reported.has(kind + message)) return;
  reported.add(kind + message);
  reports++;
  const body = JSON.stringify({
    kind,
    message,
    stack: error instanceof Error ? error.stack?.slice(0, 4000) : undefined,
    componentStack: componentStack?.slice(0, 4000),
    path: location.pathname,
    code: isCodeError(error),
    online: navigator.onLine,
    visible: document.visibilityState,
    build,
  });
  // `keepalive`: it gets there though the page reloads at once.
  void fetch("/api/client-errors", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {});
}

/** An error's name and message, and its cause's (hydration errors carry one). */
function describe(error: unknown, depth = 0): string {
  if (!(error instanceof Error)) return String(error).slice(0, 1000);
  const own = `${error.name}: ${error.message}`.slice(0, 1000);
  return error.cause && depth < 2 ? `${own} (cause: ${describe(error.cause, depth + 1)})` : own;
}
