import "server-only";
import { onChange, type Change } from "./changes";

/**
 * Cloudflare's cache in front of a persistent server (docs/hosting.md),
 * when `CDN=cloudflare`: it keeps the pages everyone shares
 * (lib/shared-page.ts) until what they show changes, then this server
 * purges them by tag. Vercel's CDN, without purges, keeps them a minute
 * and reads them again behind the next visitor (`sharedCacheControl`).
 *
 * Every shared page carries `html`; a project's own page also its
 * project's tag, so a comment there drops that page alone. Cloudflare reads
 * `Cache-Tag` and keeps it from the browser.
 *
 * Purges go out a second after the write (a page rendered from what was
 * there before has gone out by then), and for a burst of writes once
 * every twelve seconds at most, tags gathered meanwhile: Cloudflare's free
 * plan takes five purges by tag a minute (a burst of 25).
 */
export const cdn = process.env.CDN === "cloudflare" ? "cloudflare" : undefined;

/** The tag every shared page carries. */
export const pagesTag = "html";
/** A project's own page's tag, by its id. */
export const projectTag = (id: string) => `prosjekt-${id}`;

/**
 * How long Cloudflare keeps a shared page and serves it while it reads it
 * again: an hour, then a week while one request reads it anew (it serves
 * stale copies only with `max-age`, not beside `s-maxage`). Purges drop it
 * sooner when the projects change; what's the member's own, or changes by
 * the minute (comment counts), the page reads at once (community-provider.tsx).
 */
export const sharedEdgeCacheControl = "max-age=3600, stale-while-revalidate=604800";

/** A shared page's headers for Cloudflare: none elsewhere. */
export function sharedEdgeHeaders(tags: string[] = []): Record<string, string> {
  if (!cdn) return {};
  return {
    "Cloudflare-CDN-Cache-Control": sharedEdgeCacheControl,
    "Cache-Tag": [pagesTag, ...tags].join(","),
  };
}

/**
 * Whether the request comes from a phone, by Cloudflare's reading
 * (`CF-Device-Type`), which the cache key of a shared page includes: the
 * page a phone gets must be the phone's, whatever the server's own reading
 * of the user agent would say. Undefined without Cloudflare's header.
 */
export function edgeDeviceIsPhone(headers: Headers): boolean | undefined {
  if (!cdn) return undefined;
  const type = headers.get("cf-device-type");
  return type ? type === "mobile" : undefined;
}

const delay = 1000;
const gap = 12_000;
/** Past this many, a purge drops every shared page instead. */
const tagLimit = 30;

type Pending = { tags: Set<string>; timer?: ReturnType<typeof setTimeout> };
const state = globalThis as typeof globalThis & {
  planfriPurge?: { pending: Pending; last: number; sent: Promise<void> };
};
const purge = (state.planfriPurge ??= { pending: { tags: new Set() }, last: 0, sent: Promise.resolve() });

function config() {
  const zone = process.env.CLOUDFLARE_ZONE_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  // A stand-in's address (scripts/edge.ts), else Cloudflare's own.
  const api = process.env.CLOUDFLARE_API_URL || "https://api.cloudflare.com/client/v4";
  return zone && token ? { zone, token, api } : undefined;
}

/** Sends one purge by tag; tries again later, once, if Cloudflare says to wait. */
async function send(tags: string[], attempt = 0): Promise<void> {
  const settings = config();
  if (!settings) return;
  const response = await fetch(`${settings.api}/zones/${settings.zone}/purge_cache`, {
    method: "POST",
    headers: { Authorization: `Bearer ${settings.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ tags }),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.ok) return;
  const text = await response.text().catch(() => "");
  if (response.status === 429 && attempt === 0) {
    const wait = Number(response.headers.get("retry-after")) * 1000 || 30_000;
    await new Promise((resolve) => setTimeout(resolve, wait));
    return send(tags, 1);
  }
  throw new Error(`Purge of ${tags.join(", ")} failed: ${response.status} ${text.slice(0, 200)}`);
}

function flush() {
  const tags = purge.pending.tags.has(pagesTag) || purge.pending.tags.size > tagLimit
    ? [pagesTag]
    : [...purge.pending.tags];
  purge.pending = { tags: new Set() };
  purge.last = Date.now();
  purge.sent = send(tags).catch((error) => console.error(error));
}

/**
 * Drops shared pages from the CDN: every one (`pagesTag`), or those with
 * the given tags. A moment later, gathered with others asked for meanwhile.
 */
export function purgeShared(tags: string[]) {
  if (!cdn || !config()) return;
  for (const tag of tags) purge.pending.tags.add(tag);
  if (purge.pending.timer) return;
  const wait = Math.max(delay, purge.last + gap - Date.now());
  purge.pending.timer = setTimeout(flush, wait);
  purge.pending.timer.unref?.();
}

/** What a change drops: the projects are on every page; a discussion on its project's. */
function tagsOf(change: Change): string[] {
  if (change.kind === "projects") return [pagesTag];
  if (change.kind === "discussion") return [projectTag(change.projectId)];
  return [];
}

/** Purges on every change, from now on: a persistent server's, behind a CDN. */
export function purgeOnChange() {
  if (!cdn) return () => {};
  if (!config()) console.warn("CDN=cloudflare without CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN: nothing is purged.");
  return onChange((change) => {
    const tags = tagsOf(change);
    if (tags.length) purgeShared(tags);
  });
}

/** Waits for purges gathered so far to go out (a server stopping). */
export async function purgesSent() {
  const pending = purge.pending;
  if (pending.timer) {
    clearTimeout(pending.timer);
    pending.timer = undefined;
    if (pending.tags.size) flush();
  }
  await purge.sent;
}

/** Purges every shared page now: a new build's pages name new files. */
export async function purgeAllShared() {
  if (!cdn || !config()) return false;
  await send([pagesTag]);
  return true;
}
