/**
 * The server's side of pages everyone shares (app/lib/shared-page.ts):
 * which requests may have one, the cookie that tells scripts a session is
 * there, and the address that asks for a browser's own page.
 */
import type { Context, MiddlewareHandler } from "hono";
import { carriesSession, sessionTokenCookie } from "../app/lib/auth";
import { hasOwnCookie, ownParam, ownQuery, sharedCacheControl, signedInCookie } from "../app/lib/shared-page";
import { projectTag, sharedEdgeHeaders } from "../app/lib/server/cdn";

/**
 * A shared page's caching: the CDN's, and by browser (`User-Agent`), as
 * phones get their own layout in the first HTML (`mobileHint`). Behind
 * Cloudflare, its own: kept longer and purged by tag when what it shows
 * changes (lib/server/cdn.ts), by device type rather than `Vary`, which
 * Cloudflare doesn't key on. A project's page carries its project's tag.
 */
export function sharedHeaders(projectId?: string) {
  return {
    cacheControl: sharedCacheControl,
    vary: "User-Agent",
    edgeHeaders: sharedEdgeHeaders(projectId ? [projectTag(projectId)] : []),
  };
}

/** Set on a request that asked for its own page (`ownParam`), read as one without it. */
const ownHeader = "x-planfri-own";

/**
 * Whether a request may be answered with the page everyone shares: a read
 * (GET or HEAD) without a session or any cookie that makes a page someone's
 * own, and not one asking for its own.
 */
export function sharedRequest(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (request.headers.has(ownHeader)) return false;
  return !carriesSession(request.headers) && !hasOwnCookie(request.headers.get("cookie") ?? "");
}

/**
 * A request for a browser's own page (`?_p`) goes on as the address
 * without it, marked so it gets its own; nothing it renders names it.
 */
export function ownPage(dispatch: (request: Request) => Response | Promise<Response>): MiddlewareHandler {
  return async (c, next) => {
    const url = new URL(c.req.url);
    if (!url.searchParams.has(ownParam) || (c.req.method !== "GET" && c.req.method !== "HEAD")) return next();
    url.search = ownQuery(url.search, false);
    const headers = new Headers(c.req.raw.headers);
    headers.set(ownHeader, "1");
    return dispatch(new Request(url, { method: c.req.method, headers }));
  };
}

/**
 * Whether a response signs in or out: it sets the session's cookie, or
 * clears it (an empty value, or one that has expired).
 */
function sessionSet(response: Response): "in" | "out" | undefined {
  let found: "in" | "out" | undefined;
  for (const cookie of response.headers.getSetCookie()) {
    const [pair, ...attributes] = cookie.split(";");
    const name = pair.slice(0, pair.indexOf("=")).trim();
    if (name !== sessionTokenCookie && name !== `__Secure-${sessionTokenCookie}`) continue;
    const cleared =
      pair.slice(pair.indexOf("=") + 1).trim() === "" ||
      attributes.some((part) => /^\s*max-age\s*=\s*0\s*$/i.test(part));
    found = cleared ? "out" : "in";
  }
  return found;
}

/**
 * `signedInCookie` beside the session's: set on a response to a browser
 * with a session (or one signing in) that hasn't got it, cleared on one to
 * a browser without (or signing out) that has. From the cookies alone, so
 * a page whose headers went out before it rendered gets it too. Only on
 * a response that signs in or out, or one no shared cache keeps (pages and
 * answers of one's own): never on files or a shared page, which a
 * `Set-Cookie` would keep the CDN from keeping.
 */
export const signedInMark: MiddlewareHandler = async (c: Context, next) => {
  await next();
  const change = sessionSet(c.res);
  if (!change && !/private|no-store|no-cache/.test(c.res.headers.get("cache-control") ?? "")) return;
  const cookie = c.req.header("cookie") ?? "";
  const signedIn = change ? change === "in" : carriesSession(c.req.raw.headers);
  const marked = cookie.split(";").some((part) => part.split("=")[0].trim() === signedInCookie);
  if (signedIn === marked) return;
  const secure = new URL(c.req.url).protocol === "https:" ? "; Secure" : "";
  // A year and a month, as long as browsers keep a cookie: the session's
  // own lasts a month, but is renewed while used.
  const value = signedIn ? `${signedInCookie}=1; Max-Age=34560000` : `${signedInCookie}=; Max-Age=0`;
  c.header("Set-Cookie", `${value}; Path=/; SameSite=Lax${secure}`, { append: true });
};
