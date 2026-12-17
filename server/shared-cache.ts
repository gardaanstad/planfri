/**
 * The server's own copies of the pages everyone shares (lib/shared-page.ts),
 * as last rendered: Cloudflare asks again after each purge, from each of its
 * locations, for each device type, and when it has let a page go; the one
 * process that owns the database answers from here in a millisecond rather
 * than reading and rendering the page again (some 13 ms here, 25–30 ms on
 * the host's shared CPU).
 *
 * A copy holds while nothing has been written that a shared page may show
 * (`generation` in lib/server/changes.ts: the projects, a discussion,
 * votes, and any other write, such as an account renamed), the projects
 * are as the database holds them (asked as a page would ask), and for ten
 * minutes at most, for what moves with the clock (the week's comment
 * counts). A render begun before a write isn't kept.
 *
 * Kept Brotli-compressed, the least recently used dropped past 32 MB
 * (some 2000 pages).
 */
import { promisify } from "node:util";
import { brotliCompress, brotliDecompressSync, constants } from "node:zlib";
import { generation } from "../app/lib/server/changes";
import { heldSnapshot, projectSnapshot } from "../app/lib/server/project-snapshot";

const maxAge = 10 * 60_000;
const limit = 32 * 1024 * 1024;

type Entry = {
  br: Uint8Array;
  headers: [string, string][];
  generation: number;
  hash: string | undefined;
  stored: number;
};

const store = globalThis as typeof globalThis & { planfriSharedPages?: { entries: Map<string, Entry>; bytes: number } };
const kept = (store.planfriSharedPages ??= { entries: new Map(), bytes: 0 });

const compress = promisify(brotliCompress);

function drop(key: string) {
  const entry = kept.entries.get(key);
  if (!entry) return;
  kept.entries.delete(key);
  kept.bytes -= entry.br.byteLength;
}

/** A shared page's key: its address, and whether it's laid out for a phone. */
export function sharedPageKey(url: URL, phone: boolean) {
  return `${phone ? "phone" : "other"} ${url.pathname}${url.search}`;
}

/** The page kept for `key`, if it still holds. */
export async function keptPage(request: Request, key: string): Promise<Response | undefined> {
  const entry = kept.entries.get(key);
  if (!entry) return undefined;
  // Asks the projects' version (once a second at most), and reads them
  // anew if it moved: a change found so counts up `generation`.
  const snapshot = await projectSnapshot();
  if (entry.generation !== generation() || entry.hash !== snapshot.hash || Date.now() - entry.stored > maxAge) {
    if (kept.entries.get(key) === entry) drop(key);
    return undefined;
  }
  // The most recently used last.
  kept.entries.delete(key);
  kept.entries.set(key, entry);
  const headers = new Headers(entry.headers);
  headers.set("Vary", "Accept-Encoding");
  if (request.method === "HEAD") return new Response(null, { headers });
  if (/\bbr\b/.test(request.headers.get("accept-encoding") ?? "")) {
    headers.set("Content-Encoding", "br");
    headers.set("Content-Length", String(entry.br.byteLength));
    return new Response(entry.br as BodyInit, { headers });
  }
  // Rare (Cloudflare asks for Brotli): whole again, for the server's own
  // compression to take as it would.
  return new Response(new Uint8Array(brotliDecompressSync(entry.br)) as BodyInit, { headers });
}

/**
 * The page `render` makes, kept for `key` once compressed, unless anything
 * was written while it rendered or it isn't a plain 200 everyone may have.
 */
export async function keepPage(request: Request, key: string, render: () => Promise<Response>) {
  const began = generation();
  const response = await render();
  if (request.method !== "GET" || response.status !== 200 || response.headers.has("set-cookie") || !response.body)
    return response;
  const body = new Uint8Array(await response.arrayBuffer());
  const headers = [...response.headers].filter(([name]) => name !== "content-length");
  void compress(body, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 6,
      [constants.BROTLI_PARAM_SIZE_HINT]: body.byteLength,
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
    },
  })
    .then((compressed) => {
      if (generation() !== began) return;
      drop(key);
      const br = new Uint8Array(compressed);
      kept.entries.set(key, { br, headers, generation: began, hash: heldSnapshot()?.hash, stored: Date.now() });
      kept.bytes += br.byteLength;
      for (const old of kept.entries.keys()) {
        if (kept.bytes <= limit) break;
        drop(old);
      }
    })
    .catch((error) => console.error("Keeping a shared page failed:", error));
  return new Response(body, { status: response.status, headers: response.headers });
}

/** How many pages are kept, and their bytes: for measuring. */
export const keptPages = () => ({ pages: kept.entries.size, bytes: kept.bytes });
