/**
 * Compression for the local servers (server/start.ts; Vercel compresses at
 * its edge): Brotli where the browser takes it, as Vercel serves it, else
 * gzip. Pages and data are made per request, so Brotli at level 4, which
 * beats gzip's default on the explorer's page in both size and time;
 * the client's built files never change, so each is compressed once, at
 * level 6, and kept (11 is 7% smaller but took eight seconds, all told, for
 * a first page load's files; Vercel serves them at its own).
 *
 * A tagged response is compressed too, its tag marked weak (`W/"…"`), as
 * nginx does: the app compares tags weakly (`matchesTag` in
 * app/lib/server/http.ts).
 */
import { promisify } from "node:util";
import { brotliCompress, constants, createBrotliCompress, createGzip, gzip } from "node:zlib";
import { Readable } from "node:stream";
import type { MiddlewareHandler } from "hono";
import { COMPRESSIBLE_CONTENT_TYPE_REGEX as compressible } from "hono/utils/compress";

/** Below this, a compressed body saves less than its own framing. */
const threshold = 1024;

type Encoding = "br" | "gzip";

function chosen(accept: string | undefined): Encoding | undefined {
  if (!accept) return;
  const offered = accept.split(",").map((part) => part.trim().split(";")[0].trim());
  if (offered.includes("br")) return "br";
  if (offered.includes("gzip")) return "gzip";
}

/** Built files (`/assets/…`), compressed once at the best level. */
const kept = new Map<string, Uint8Array>();
const keptLimit = 500;

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

/** Off the main thread, in libuv's pool: a first page load asks for ninety files at once. */
async function compressWhole(body: Uint8Array, encoding: Encoding) {
  return new Uint8Array(
    encoding === "br"
      ? await brotliAsync(body, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: 6,
            [constants.BROTLI_PARAM_SIZE_HINT]: body.byteLength,
          },
        })
      : await gzipAsync(body, { level: 9 }),
  );
}

function compressStream(body: ReadableStream<Uint8Array>, encoding: Encoding) {
  const transform =
    encoding === "br"
      ? createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 4 } })
      : createGzip({ level: 6 });
  return Readable.toWeb(Readable.fromWeb(body as never).pipe(transform)) as unknown as ReadableStream<Uint8Array>;
}

export function compression(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    const response = c.res;
    const headers = response.headers;
    const type = headers.get("content-type") ?? "";
    const length = Number(headers.get("content-length") ?? NaN);
    if (
      c.req.method === "HEAD" ||
      !response.body ||
      response.status === 204 ||
      response.status === 206 ||
      response.status === 304 ||
      headers.has("content-encoding") ||
      headers.get("cache-control")?.includes("no-transform") ||
      !compressible.test(type) ||
      length < threshold
    )
      return;
    const encoding = chosen(c.req.header("accept-encoding"));
    const vary = headers.get("vary");
    if (!vary?.toLowerCase().includes("accept-encoding"))
      headers.set("Vary", vary ? `${vary}, Accept-Encoding` : "Accept-Encoding");
    if (!encoding) return;
    const path = new URL(c.req.url).pathname;
    const immutable = path.startsWith("/assets/") && response.status === 200;
    let body: ReadableStream<Uint8Array> | Uint8Array;
    if (immutable) {
      const key = `${encoding}:${path}`;
      let whole = kept.get(key);
      if (!whole) {
        whole = await compressWhole(new Uint8Array(await response.arrayBuffer()), encoding);
        if (kept.size >= keptLimit) kept.delete(kept.keys().next().value!);
        kept.set(key, whole);
      }
      body = whole;
    } else body = compressStream(response.body, encoding);
    // Hono's setter carries the old response's headers over: set, then fix.
    c.res = new Response(body as BodyInit, response);
    const out = c.res.headers;
    out.delete("Content-Length");
    out.set("Content-Encoding", encoding);
    const etag = out.get("ETag");
    if (etag && !etag.startsWith("W/")) out.set("ETag", `W/${etag}`);
    if (body instanceof Uint8Array) out.set("Content-Length", String(body.byteLength));
  };
}
