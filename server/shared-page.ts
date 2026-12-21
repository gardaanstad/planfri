/**
 * The server's side of pages everyone shares (app/lib/shared-page.ts):
 * which requests may have one, the device it's laid out for, and the
 * headers that let Cloudflare keep it.
 */
import { carriesSession } from "../app/lib/auth";
import { hasOwnCookie } from "../app/lib/shared-page";
import { pagesTag, profilesTag, projectTag } from "../app/lib/server/cdn";
import { isMobile } from "./user-agent";

/**
 * How long Cloudflare keeps a shared page and serves it while it reads it
 * again: an hour, then a week while one request reads it anew (it serves
 * stale copies only with `max-age`, not beside `s-maxage`). Purges drop it
 * sooner when what it shows changes (lib/server/cdn.ts); what's the
 * viewer's own, or changes by the minute (comment counts), the page reads
 * at once (community-provider.tsx).
 */
export const sharedEdgeCacheControl = "max-age=3600, stale-while-revalidate=604800";

/**
 * A shared page's caching. Browsers check again each time (no one else's
 * cache sits between them and Cloudflare). Cloudflare reads its own header,
 * keeps the page per device type (its cache key, not `Vary`, which it
 * doesn't key pages on), and keeps `Cache-Tag` from the browser: every
 * shared page carries `html`, a project's page also its project's tag, a
 * profile's `profil`.
 */
export function sharedHeaders(shown: { projectId?: string; profile?: boolean } = {}) {
  return {
    cacheControl: "public, max-age=0",
    edgeHeaders: {
      "Cloudflare-CDN-Cache-Control": sharedEdgeCacheControl,
      "Cache-Tag": [
        pagesTag,
        ...(shown.projectId ? [projectTag(shown.projectId)] : []),
        ...(shown.profile ? [profilesTag] : []),
      ].join(","),
    },
  };
}

/**
 * Whether a request may be answered with the page everyone shares: a read
 * (GET or HEAD) without a session or any cookie that makes a page someone's
 * own.
 */
export function sharedRequest(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  return !carriesSession(request.headers) && !hasOwnCookie(request.headers.get("cookie") ?? "");
}

/**
 * Whether a page is laid out for a phone: by Cloudflare's reading of the
 * device (`CF-Device-Type`), which a shared page's cache key includes, so
 * the copy a phone gets is the phone's; else by the user agent (tablets
 * aren't phones, in either reading).
 */
export function pageIsPhone(headers: Headers) {
  const type = headers.get("cf-device-type");
  return type ? type === "mobile" : isMobile(headers.get("user-agent"));
}
