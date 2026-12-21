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
 * project's tag, so a comment there drops that page alone, and profiles',
 * which list their member's comments, `profil`. Cloudflare reads
 * `Cache-Tag` and keeps it from the browser.
 *
 * Purges go out a second after the write (a page rendered from what was
 * there before has gone out by then), and for a burst of writes once
 * every twelve seconds at most, tags gathered meanwhile: Cloudflare's free
 * plan takes five purges by tag a minute (a burst of 25). One that fails is
 * sent again with the next, or by itself after a while, longer each time.
 */

/** The tag every shared page carries. */
export const pagesTag = "html";
/** A project's own page's tag, by its id. */
export const projectTag = (id: string) => `prosjekt-${id}`;
/** Every profile's page's tag. */
export const profilesTag = "profil";

const delay = 1000;
const gap = 12_000;
/** Past this many, a purge drops every shared page instead. */
const tagLimit = 30;

type Pending = { tags: Set<string>; timer?: ReturnType<typeof setTimeout> };
const state = globalThis as typeof globalThis & {
  planfriPurge?: { pending: Pending; last: number; sent: Promise<void>; failures: number };
};
const purge = (state.planfriPurge ??= { pending: { tags: new Set() }, last: 0, sent: Promise.resolve(), failures: 0 });
/** How long after a purge failed it's sent again, doubling to ten minutes. */
const retry = () => Math.min(600_000, 15_000 * 2 ** (purge.failures - 1));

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

/** Sends one purge by tag. */
async function send(tags: string[]): Promise<void> {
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
  throw new Error(`Purge of ${tags.join(", ")} failed: ${response.status} ${text.slice(0, 200)}`);
}

function flush() {
  const tags = purge.pending.tags.has(pagesTag) || purge.pending.tags.size > tagLimit
    ? [pagesTag]
    : [...purge.pending.tags];
  purge.pending = { tags: new Set() };
  purge.last = Date.now();
  purge.sent = send(tags).then(
    () => void (purge.failures = 0),
    (error) => {
      console.error(error);
      // Else what changed would stay as it was for an hour or more.
      purge.failures++;
      gather(tags, retry());
    },
  );
}

/** Adds tags to the purge waiting to go out, or to one of their own in `wait` ms. */
function gather(tags: string[], wait: number) {
  for (const tag of tags) purge.pending.tags.add(tag);
  if (purge.pending.timer) return;
  purge.pending.timer = setTimeout(flush, wait);
  purge.pending.timer.unref?.();
}

/**
 * Drops shared pages from the CDN: every one (`pagesTag`), or those with
 * the given tags. A moment later, gathered with others asked for meanwhile.
 */
export function purgeShared(tags: string[]) {
  if (config()) gather(tags, Math.max(delay, purge.last + gap - Date.now()));
}

/** What a change drops: the projects are on every page; a discussion on its project's and its members'. */
function tagsOf(change: Change): string[] {
  if (change.kind === "projects") return [pagesTag];
  if (change.kind === "discussion") return [projectTag(change.projectId), profilesTag];
  if (change.kind === "member") return [change.everywhere ? pagesTag : profilesTag];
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
