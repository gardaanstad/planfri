/**
 * Pages everyone shares. An explorer page asked for without any of the
 * cookies that make it someone's own (a session, the theme, Lesemodus, the
 * member view) is the same for everyone who asks the same address on the
 * same kind of device: Cloudflare keeps it (lib/server/cdn.ts), and the
 * server keeps its last render of it too (server/shared-cache.ts).
 * Cloudflare's rules send a request with any of these cookies past its
 * cache (scripts/cloudflare-rules.ts), so a member never gets a shared page.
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

/** Besides the session's, the cookies that make a page someone's own. */
export const ownCookies = [themeCookie, readingCookie, memberViewCookie];

/** Whether a `Cookie` header has one of `ownCookies`. */
export function hasOwnCookie(cookie: string) {
  return cookie.split(";").some((part) => {
    const name = part.split("=")[0].trim();
    return ownCookies.includes(name);
  });
}
