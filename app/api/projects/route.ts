import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";
import { listForm } from "@/app/lib/project-wire";
import { earlierList, heldSnapshot, listChanges, listParts, projectSnapshot } from "@/app/lib/server/project-snapshot";

const compress = promisify(brotliCompress);

/**
 * The list in the form it travels in, packed as small as it goes: kept for
 * good by browsers and the CDN, it's packed once for each change to the
 * projects, some 30 ms on a thread of its own, and every first visit waits
 * for it to come over its line. An eighth fewer bytes than packed as pages
 * are (server/compress.ts). Its two parts likewise.
 */
const packed = new Map<string, Promise<Uint8Array>>();
function pack(key: string, json: string) {
  let body = packed.get(key);
  if (body) return body;
  const bytes = Buffer.from(json);
  body = compress(bytes, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength,
    },
  }).then((made) => new Uint8Array(made));
  packed.set(key, body);
  if (packed.size > 6) packed.delete(packed.keys().next().value!);
  return body;
}

const forGood = "public, max-age=31536000, immutable";

/** `json`, kept for good and packed for good where the browser takes Brotli. */
async function kept(request: Request, key: string, json: string) {
  const headers = { "Content-Type": "application/json", "Cache-Control": forGood };
  if (!/\bbr\b/.test(request.headers.get("accept-encoding") ?? "")) return new Response(json, { headers });
  return new Response((await pack(key, json)) as BodyInit, {
    headers: { ...headers, "Content-Encoding": "br", Vary: "Accept-Encoding" },
  });
}

/**
 * Every project as the explorer's list carries them, in the form they
 * travel in (see `lib/project-wire.ts`), by the hash a page or a poll names.
 * Asked for so, it never changes and is kept for good, by browsers and the
 * CDN; the lists held, the one now and the few before it, answer it without
 * asking the database. Any other is the list now, kept by no one.
 *
 * - `part=first` and `part=rest`: in two, for a page that opens
 *   (`lib/server/list-parts.ts`). Of a list no longer known, 404: the page
 *   reads the list now instead, whole.
 * - `since=<hash>`: only what's changed since the list a page holds.
 * - without `listForm`, by a page from before there was one, the projects
 *   are answered as they are.
 */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const asked = query.get("v");
  const formed = asked?.endsWith(listForm) ?? false;
  const hash = formed ? asked!.slice(0, -listForm.length) : asked;
  const part = query.get("part");
  if (formed && (part === "first" || part === "rest")) {
    let parts = listParts(hash!);
    if (!parts) {
      // The server may have just started: read, it may be the one now.
      await projectSnapshot();
      parts = listParts(hash!);
    }
    if (!parts) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    return kept(request, `${hash} ${part}`, parts[part]);
  }
  const held = heldSnapshot();
  const isHeld = held !== undefined && held.hash === hash;
  const since = formed ? query.get("since") : null;
  if (since !== null) {
    const snapshot = isHeld ? held : await projectSnapshot();
    const changes = listChanges(snapshot, since);
    return new Response(JSON.stringify(changes), {
      headers: { "Content-Type": "application/json", "Cache-Control": snapshot.hash === hash && !changes.all ? forGood : "no-store" },
    });
  }
  // Few ask for one from before: it's packed as pages are.
  const earlier = formed && !isHeld ? earlierList(hash!) : undefined;
  const snapshot = isHeld ? held : earlier === undefined ? await projectSnapshot() : undefined;
  if (snapshot?.hash === hash && formed) return kept(request, hash!, snapshot.wireJson);
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": snapshot?.hash === hash || earlier !== undefined ? forGood : "no-store",
  };
  return new Response(earlier ?? (formed ? snapshot!.wireJson : snapshot!.projectsJson()), { headers });
}
