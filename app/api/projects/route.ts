import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";
import { listForm } from "@/app/lib/project-wire";
import { earlierList, heldSnapshot, projectSnapshot } from "@/app/lib/server/project-snapshot";

const compress = promisify(brotliCompress);

/**
 * The list in the form it travels in, packed as small as it goes: kept for
 * good by browsers and the CDN, it's packed once for each change to the
 * projects, some 30 ms on a thread of its own, and every first visit waits
 * for it to come over its line. An eighth fewer bytes than packed as pages
 * are (server/compress.ts).
 */
let packed: { hash: string; body: Promise<Uint8Array> } | undefined;
function pack(hash: string, json: string) {
  if (packed?.hash === hash) return packed.body;
  const bytes = Buffer.from(json);
  const body = compress(bytes, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength,
    },
  }).then((made) => new Uint8Array(made));
  packed = { hash, body };
  return body;
}

/**
 * Every project as the explorer's list carries them, in the form they
 * travel in (see `lib/project-wire.ts`): what a page hydrates with and what
 * a poll names when they've changed. Asked for by the hash the page or the
 * poll names, it never changes and is kept for good, by browsers and the
 * CDN; the lists held, the one now and the few before it, answer it without
 * asking the database. Any other is the list now, kept by no one.
 * Asked for without `listForm`, by a page from before there was one, the
 * projects are answered as they are.
 */
export async function GET(request: Request) {
  const asked = new URL(request.url).searchParams.get("v");
  const formed = asked?.endsWith(listForm) ?? false;
  const hash = formed ? asked!.slice(0, -listForm.length) : asked;
  const held = heldSnapshot();
  const isHeld = held !== undefined && held.hash === hash;
  // Few ask for one from before: it's packed as pages are.
  const earlier = formed && !isHeld ? earlierList(hash!) : undefined;
  const snapshot = isHeld ? held : earlier === undefined ? await projectSnapshot() : undefined;
  const kept = snapshot?.hash === hash;
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": kept || earlier !== undefined ? "public, max-age=31536000, immutable" : "no-store",
  };
  if (!snapshot) return new Response(earlier, { headers });
  if (!formed) return new Response(snapshot.projectsJson(), { headers });
  if (kept && /\bbr\b/.test(request.headers.get("accept-encoding") ?? ""))
    return new Response((await pack(snapshot.hash, snapshot.wireJson)) as BodyInit, {
      headers: { ...headers, "Content-Encoding": "br", Vary: "Accept-Encoding" },
    });
  return new Response(snapshot.wireJson, { headers });
}
