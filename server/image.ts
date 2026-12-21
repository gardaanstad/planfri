/**
 * The image optimizer `next/image` points at (shims/next/image.tsx):
 * `/_image?url=/api/uploads/…&w=640&q=75`, the source resized with sharp to
 * that width, as WebP: every browser the site runs in reads it, and one
 * answer per address is what a CDN that keys on the address alone (as
 * Cloudflare does) can keep. Only the site's own images,
 * read through the app itself, so private uploads stay private. sharp
 * (libvips) loads on the first image asked for, not with the app.
 */
import { deviceSizes, imageMaxAge, imageSizes } from "../shims/next/image";

const widths = new Set([...deviceSizes, ...imageSizes]);
/**
 * Images made, kept in memory by bytes (the least recent out first): a
 * persistent server also keeps uploads' on disk (server/origin-cache.ts),
 * which answers before this, so this holds mostly public/images' few.
 */
const cache = new Map<string, { body: Uint8Array; type: string }>();
const cacheBytes = 24 * 1024 * 1024;
let cached = 0;

/**
 * sharp, loaded once. libvips' own cache of operations (50 MB by default)
 * is off: each image is made once and kept above, so it would only ever
 * hold what's never asked for again, on a 1 GB machine.
 */
let loaded: Promise<(typeof import("sharp"))["default"]> | undefined;
const loadSharp = () =>
  (loaded ??= import("sharp").then(({ default: sharp }) => {
    sharp.cache(false);
    return sharp;
  }));

export async function optimizeImage(request: Request, fetchLocal: (path: string) => Promise<Response>) {
  const params = new URL(request.url).searchParams;
  const src = params.get("url") ?? "";
  const width = Number(params.get("w"));
  const quality = Number(params.get("q") ?? 75);
  if (!src.startsWith("/") || src.startsWith("//") || !widths.has(width) || quality !== 75)
    return new Response("Bad image request", { status: 400 });
  const key = `${src}|${width}`;
  let image = cache.get(key);
  if (image) {
    // Used: to the end, last out.
    cache.delete(key);
    cache.set(key, image);
  } else {
    const upstream = await fetchLocal(src);
    const type = upstream.headers.get("content-type") ?? "";
    if (!upstream.ok || !type.startsWith("image/")) {
      void upstream.body?.cancel().catch(() => {});
      return new Response("Not found", { status: 404 });
    }
    const original = new Uint8Array(await upstream.arrayBuffer());
    if (type === "image/svg+xml" || type === "image/gif") image = { body: original, type };
    else {
      const sharp = await loadSharp();
      const resized = sharp(original).rotate().resize({ width, withoutEnlargement: true });
      const body = await resized.webp({ quality }).toBuffer().catch(() => undefined);
      // A picture sharp doesn't read (an .ico).
      if (!body) return new Response("Unsupported image", { status: 415 });
      image = { body: new Uint8Array(body), type: "image/webp" };
    }
    // Made twice at once: counted once.
    cached += image.body.byteLength - (cache.get(key)?.body.byteLength ?? 0);
    cache.set(key, image);
    for (const [oldest, { body }] of cache) {
      if (cached <= cacheBytes) break;
      cache.delete(oldest);
      cached -= body.byteLength;
    }
  }
  return new Response(image.body as Uint8Array<ArrayBuffer>, {
    headers: {
      "Content-Type": image.type,
      "Cache-Control": `public, max-age=${imageMaxAge}, must-revalidate`,
      "Content-Security-Policy": "script-src 'none'; frame-src 'none'; sandbox;",
    },
  });
}
