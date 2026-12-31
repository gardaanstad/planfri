/**
 * What the page's HTML asks for as it's read, before any of its code is in:
 * the data it hydrates with and what the map opens on. A script in its head
 * fetches them (`earlyScript`, written by server/render.tsx) and keeps each
 * answer for whoever asks first (`early`).
 *
 * Not preloads: Safari doesn't give a fetch what a preload still on its way
 * is bringing, and reads the file again from the start. On a phone's line
 * the projects came twice, the page waiting for the second.
 */
type Early = Record<string, Promise<Response> | undefined>;
declare global {
  var planfriEarly: Early | undefined;
}

/** The answer for an address the HTML asked for, the first time; asked for now, after that or if it didn't. */
export function early(url: string, options?: RequestInit): Promise<Response> {
  const held = globalThis.planfriEarly?.[url];
  if (!held) return fetch(url, options);
  delete globalThis.planfriEarly![url];
  return held;
}

/** Asks for something the page reads in a moment (`early`), ahead of the map's files on the line. */
export function askEarly(url: string) {
  const asked = fetch(url, { priority: "high" });
  // A failure is heard of by who asks for it.
  asked.catch(() => {});
  (globalThis.planfriEarly ??= {})[url] = asked;
}

/**
 * The head's script: what the page waits for asked for at once; what can
 * wait (`later`), after all the head's preloads, as a server sends what's
 * as urgent in the order it's asked for.
 */
export const earlyScript = (now: string[], later: string[]) =>
  // A failure is heard of by who asks for it.
  `planfriEarly={};for(const u of ${list(now)})(planfriEarly[u]=fetch(u,{priority:"high"})).catch(()=>{});for(const u of ${list(later)})(planfriEarly[u]=new Promise(r=>addEventListener("DOMContentLoaded",()=>r(fetch(u,{priority:"low"}))))).catch(()=>{})`;
const list = (urls: string[]) => JSON.stringify(urls).replaceAll("<", "\\u003c");
