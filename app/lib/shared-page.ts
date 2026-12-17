/**
 * Pages everyone shares. An explorer page asked for without any of the
 * cookies that make it someone's own (a session, the theme, Lesemodus, the
 * member view) is the same for everyone who asks the same address with
 * the same browser, and Vercel's CDN keeps it (server/app.ts), answering
 * the next visitor at once rather than waking a function to read the
 * database. The CDN leaves cookies out of what it tells pages apart by, so
 * it answers a member too with the shared page: the page's first script
 * (web/head.ts) sees the cookies that say it isn't theirs and asks for
 * their own (`ownParam`), which no cache keeps, before anything paints.
 *
 * The session's cookie is one scripts can't read; `signedInCookie` stands
 * beside it for them, set and cleared with it (server/app.ts). A browser
 * signed in before that cookie existed has the session alone: the shared
 * page's first poll (community-provider.tsx) finds it signed in and asks
 * for its own page then.
 */
import { readingCookie } from "../components/reading-mode";
import { memberViewCookie } from "./member-view";
import { themeCookie } from "./theme";

/**
 * The session token's cookie, as named after any `__Secure-` prefix (Better
 * Auth's): here rather than in lib/auth.ts, for what reads cookie names
 * without the server's code (scripts/cloudflare-rules.ts).
 */
export const sessionTokenCookie = "better-auth.session_token";

/** Says a session's cookie is there, for scripts; not the session itself. */
export const signedInCookie = "planfri-signed-in";

/** The cookies that make a page someone's own, scripts can read them all. */
export const ownCookies = [signedInCookie, themeCookie, readingCookie, memberViewCookie];

/**
 * In an address: the browser's own page, not the shared one. The server
 * reads it as the address without it, and the page's first script takes
 * it out of the address bar again.
 */
export const ownParam = "_p";

/**
 * An address's query with `ownParam` added (`own`) or taken out, the rest
 * as it was written: read and written again whole, a query's commas
 * (`?kart=59.9,10.7,12`) would come back escaped.
 */
export function ownQuery(search: string, own: boolean) {
  const parts = search
    .slice(1)
    .split("&")
    .filter((part) => part && part.split("=")[0] !== ownParam);
  if (own) parts.push(`${ownParam}=`);
  return parts.length ? `?${parts.join("&")}` : "";
}

/** How long the CDN keeps a shared page, and serves it while it reads it again. */
export const sharedCacheControl = "public, max-age=0, s-maxage=60, stale-while-revalidate=604800";

/** Whether a `Cookie` header (or `document.cookie`) has one of `ownCookies`. */
export function hasOwnCookie(cookie: string) {
  return cookie.split(";").some((part) => {
    const name = part.split("=")[0].trim();
    return ownCookies.includes(name);
  });
}

/**
 * When this tab last left a shared page for its own (sessionStorage): it
 * leaves one again only half a minute later, so should its own come back
 * shared after all, it stays rather than asking again and again.
 */
export const leftSharedKey = "planfri-left-shared";

/** Leaves a shared page for this browser's own, as web/head.ts's script does. */
export function leaveSharedPage() {
  try {
    const left = Number(sessionStorage.getItem(leftSharedKey));
    if (Date.now() - left < 30_000) return;
    sessionStorage.setItem(leftSharedKey, String(Date.now()));
  } catch {
    /* Without storage, once per page is all the page itself can do. */
  }
  location.replace(location.pathname + ownQuery(location.search, true) + location.hash);
}
