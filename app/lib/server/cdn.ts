import "server-only";
import { onChange, type Change } from "./changes";

/**
 * Cloudflare's cache in front of the server (docs/hosting.md): it keeps the
 * pages everyone shares (lib/shared-page.ts, server/shared-page.ts) until
 * what they show changes, then this server purges them by tag, with the
 * zone and a token that may purge it (`CLOUDFLARE_ZONE_ID`,
 * `CLOUDFLARE_API_TOKEN`). Without them (development, the specs) nothing
 * is purged, and nothing needs to be.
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

/** The tag every shared page carries. */
export const pagesTag = "html";
/** A project's own page's tag, by its id. */
export const projectTag = (id: string) => `prosjekt-${id}`;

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

/** Whether Cloudflare's cache is purged from here: it is set up. */
export const cdn = config() ? "cloudflare" : undefined;
if (!cdn && process.env.FLY_APP_NAME)
  console.warn("No CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN: Cloudflare keeps shared pages for an hour after they change.");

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
  if (!config()) return;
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

/** Purges on every change, from now on, where Cloudflare is set up. */
export function purgeOnChange() {
  if (!cdn) return () => {};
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
  if (!cdn) return false;
  await send([pagesTag]);
  return true;
}
