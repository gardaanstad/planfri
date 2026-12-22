/**
 * Cloudflare's configuration for planfri (docs/hosting.md), as data: what
 * scripts/cloudflare.ts applies to the zone, and what scripts/edge.ts, the
 * local stand-in, does with requests. Each rule is written twice, as
 * Cloudflare's expression and as the stand-in's test, side by side from
 * the same names, so the two can't drift apart unnoticed.
 *
 * What the cache does:
 *
 * 1. A request with a session or any cookie that makes a page someone's
 *    own (app/lib/shared-page.ts), or asking for Markdown by `Accept`,
 *    goes past the cache to the server: members never get a shared page.
 *    Not for files that are everyone's (`everyonesFiles`: built files, the
 *    base map, pictures, the projects' list by its hash), which a
 *    member's browser is given from the cache too. None of those answers
 *    differs by cookie, and those that aren't to be kept say so.
 * 2. Everything else may be kept, for as long as the server's headers say
 *    (`Cloudflare-CDN-Cache-Control` first, then `Cache-Control`'s
 *    `s-maxage`/`max-age`), and not at all without them.
 * 3. Pages are kept per device type (phone, tablet, desktop), which
 *    Cloudflare sends the server as `CF-Device-Type`, as phones get their
 *    own layout in the first HTML (server/pages.tsx). Files are kept once.
 */
import { ownCookies, sessionTokenCookie } from "../app/lib/shared-page";

export const canonicalHost = "www.planfri.no";
export const apexHost = "planfri.no";

/** Cookies that send a request past the cache: the session's (both names) and `ownCookies`. */
export const bypassCookies = [sessionTokenCookie, ...ownCookies];

/**
 * Files that are the same for everyone, cookies or not: kept for members
 * too. The projects' list only by its hash (`/api/projects?v=`), which the
 * server keeps for good where the hash is the list's, and not otherwise.
 */
export const everyonesPrefixes = [
  "/assets/",
  "/basemap/",
  "/transit/",
  "/map-still/",
  "/images/",
  "/_image",
  "/delingsbilde",
  // OpenStreetMap's streets by tile (/api/gater?t=), the same for everyone.
  "/api/gater",
];
const projectList = "/api/projects";

/** Paths whose answers are the same on every device: kept once, not per device type. */
export const deviceFreePrefixes = [...everyonesPrefixes, "/api/"];

/** Cloudflare's own escaping of a string in an expression. */
const quote = (value: string) => JSON.stringify(value);

export type Rule = {
  description: string;
  /** Cloudflare's expression (Rules language). */
  expression: string;
  /** The same, for the stand-in. */
  test: (request: { path: string; query: string; cookie: string; accept: string; host: string }) => boolean;
};

const cookieNamed = (cookie: string, name: string) =>
  cookie.split(";").some((part) => {
    const key = part.split("=")[0].trim();
    return key === name || key === `__Secure-${name}`;
  });

/** Whether a request is for one of everyone's files, as Cloudflare's expression and as the stand-in's test. */
const everyonesExpression = [
  ...everyonesPrefixes.map((prefix) => `starts_with(http.request.uri.path, ${quote(prefix)})`),
  `(http.request.uri.path eq ${quote(projectList)} and starts_with(http.request.uri.query, "v="))`,
].join(" or ");
const everyones = (path: string, query: string) =>
  everyonesPrefixes.some((prefix) => path.startsWith(prefix)) || (path === projectList && query.startsWith("v="));

export const bypassRule: Rule = {
  description: "Members, chosen looks and Markdown past the cache, but for everyone's files",
  // `contains` on the whole header also finds `__Secure-` names; a cookie
  // whose name merely contains one of these would go past too, harmlessly.
  expression: `(${[
    ...bypassCookies.map((name) => `http.cookie contains ${quote(`${name}=`)}`),
    `any(http.request.headers["accept"][*] contains "text/markdown")`,
  ].join(" or ")}) and not (${everyonesExpression})`,
  test: ({ path, query, cookie, accept }) =>
    (bypassCookies.some((name) => cookieNamed(cookie, name)) || accept.includes("text/markdown")) &&
    !everyones(path, query),
};

export const cacheRule: Rule = {
  description: "Everything else by the server's own headers",
  expression: "true",
  test: () => true,
};

export const deviceRule: Rule = {
  description: "Pages per device type",
  expression: `not (${deviceFreePrefixes.map((prefix) => `starts_with(http.request.uri.path, ${quote(prefix)})`).join(" or ")})`,
  test: ({ path }) => !deviceFreePrefixes.some((prefix) => path.startsWith(prefix)),
};

/** The zone's cache rules, in order (phase `http_request_cache_settings`); later ones add to earlier. */
export const cacheRules = [
  {
    ...cacheRule,
    action: "set_cache_settings",
    action_parameters: {
      cache: true,
      // The server's Cache-Control (or Cloudflare-CDN-Cache-Control) says
      // how long; without one, nothing is kept.
      edge_ttl: { mode: "bypass_by_default" },
      browser_ttl: { mode: "respect_origin" },
      // A stale copy is served while one request reads it again.
      serve_stale: { disable_stale_while_updating: false },
      respect_strong_etags: true,
    },
  },
  {
    ...deviceRule,
    action: "set_cache_settings",
    action_parameters: { cache_key: { cache_by_device_type: true } },
  },
  {
    ...bypassRule,
    action: "set_cache_settings",
    action_parameters: { cache: false },
  },
];

/** The apex to www, at the edge, path and query kept. */
export const redirectRules = [
  {
    description: "planfri.no to www.planfri.no",
    expression: `http.host eq ${quote(apexHost)}`,
    action: "redirect",
    action_parameters: {
      from_value: {
        status_code: 308,
        target_url: { expression: `concat("https://${canonicalHost}", http.request.uri.path)` },
        preserve_query_string: true,
      },
    },
  },
];

/** Zone settings (`PATCH /zones/:zone/settings/:id`). */
export const zoneSettings: Record<string, unknown> = {
  ssl: "strict",
  always_use_https: "on",
  min_tls_version: "1.2",
  tls_1_3: "on",
  http3: "on",
  "0rtt": "on",
  early_hints: "on",
  // Rocket Loader and the like rewrite pages; the site's scripts are its own.
  rocket_loader: "off",
  // The server says what's kept; Always Online would serve what it shouldn't.
  always_online: "off",
};

/**
 * Which device type Cloudflare reads a user agent as, for the stand-in:
 * the expressions of Cloudflare's "cache by device type".
 */
export function deviceType(userAgent: string): "mobile" | "tablet" | "desktop" {
  const ua = userAgent.toLowerCase();
  const mobile =
    /(?:phone|windows\s+phone|ipod|blackberry|(?:android|bb\d+|meego|silk|googlebot) .+? mobile|palm|windows\s+ce|opera\smini|avantgo|mobilesafari|docomo|kaios)/;
  const tablet = /(?:ipad|playbook|(?:android|bb\d+|meego|silk)(?! .+? mobile))/;
  if (mobile.test(ua)) return "mobile";
  if (tablet.test(ua)) return "tablet";
  return "desktop";
}
