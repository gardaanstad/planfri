/**
 * The image optimizer `next/image` points at outside Vercel (shims/next/image.tsx):
 * `/_image?url=/api/uploads/…&w=640&q=75`, the source resized with sharp to
 * that width, as WebP for browsers that take it. Only the site's own images,
 * read through the app itself, so private uploads stay private. On Vercel,
 * `/_vercel/image` does this instead (vercel.json), so sharp (libvips) loads
 * on the first image asked for here, not with the app.
 */
import { deviceSizes, imageMaxAge, imageSizes } from "../shims/next/image";

const widths = new Set([...deviceSizes, ...imageSizes]);
const cache = new Map<string, { body: Uint8Array; type: string }>();
const cacheLimit = 300;

export async function optimizeImage(request: Request, fetchLocal: (path: string) => Promise<Response>) {
  const params = new URL(request.url).searchParams;
  const src = params.get("url") ?? "";
  const width = Number(params.get("w"));
  const quality = Number(params.get("q") ?? 75);
  if (!src.startsWith("/") || src.startsWith("//") || !widths.has(width) || quality !== 75)
    return new Response("Bad image request", { status: 400 });
  const webp = request.headers.get("accept")?.includes("image/webp") ?? false;
  const key = `${src}|${width}|${webp}`;
  let image = cache.get(key);
  if (!image) {
    const upstream = await fetchLocal(src);
    const type = upstream.headers.get("content-type") ?? "";
    if (!upstream.ok || !type.startsWith("image/")) return new Response("Not found", { status: 404 });
    const original = new Uint8Array(await upstream.arrayBuffer());
    if (type === "image/svg+xml" || type === "image/gif") image = { body: original, type };
    else {
      const { default: sharp } = await import("sharp");
      const resized = sharp(original).rotate().resize({ width, withoutEnlargement: true });
      image = webp
        ? { body: new Uint8Array(await resized.webp({ quality }).toBuffer()), type: "image/webp" }
        : type === "image/png"
          ? { body: new Uint8Array(await resized.png().toBuffer()), type }
          : { body: new Uint8Array(await resized.jpeg({ quality }).toBuffer()), type: "image/jpeg" };
    }
    if (cache.size >= cacheLimit) cache.delete(cache.keys().next().value!);
    cache.set(key, image);
  }
  return new Response(image.body as Uint8Array<ArrayBuffer>, {
    headers: {
      "Content-Type": image.type,
      "Cache-Control": `public, max-age=${imageMaxAge}, must-revalidate`,
      Vary: "Accept",
      "Content-Security-Policy": "script-src 'none'; frame-src 'none'; sandbox;",
    },
  });
}
