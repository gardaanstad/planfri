/**
 * Next.js's metadata objects (the `Metadata` that app/lib/share.ts's
 * `pageMetadata` builds) as the head tags Next renders for them, in Next's
 * order. Covers the fields this app sets; add to it when a page sets more.
 *
 * A page's metadata is merged over the root's key by key, as Next does: a
 * page that sets only `title` keeps the root's description and preview tags.
 */
import type { Metadata } from "next";
import type { HeadTag } from "../web/document";

type Image = { url: string | URL; width?: number | string; height?: number | string; alt?: string; type?: string };

export function mergeMetadata(...layers: Metadata[]): Metadata {
  return Object.assign({}, ...layers);
}

/** Next writes the site's root as its origin, without the trailing slash. */
function absolute(url: string | URL, base: string | URL | null | undefined) {
  const resolved = base ? new URL(url, base) : new URL(url);
  return resolved.pathname === "/" && !resolved.search && !resolved.hash ? resolved.origin : resolved.href;
}

function images(value: unknown): Image[] {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]).map((image) =>
    typeof image === "string" || image instanceof URL ? { url: image } : (image as Image),
  );
}

export function metadataTags(metadata: Metadata): HeadTag[] {
  const base = metadata.metadataBase;
  const tags: HeadTag[] = [];
  const meta = (attrs: Record<string, string | number | undefined | null>) => {
    const clean = Object.fromEntries(
      Object.entries(attrs).filter((entry): entry is [string, string | number] => entry[1] != null && entry[1] !== ""),
    );
    if ("content" in clean) tags.push({ tag: "meta", attrs: Object.fromEntries(Object.entries(clean).map(([k, v]) => [k, String(v)])) });
  };

  const title = typeof metadata.title === "string" ? metadata.title : (metadata.title as { absolute?: string; default?: string } | null)?.absolute ?? (metadata.title as { default?: string } | null)?.default;
  if (title) tags.push({ tag: "title", text: title });
  meta({ name: "description", content: metadata.description });

  const robots = metadata.robots;
  if (typeof robots === "string") meta({ name: "robots", content: robots });
  else if (robots) {
    const parts = [
      robots.index === false ? "noindex" : robots.index ? "index" : "",
      robots.follow === false ? "nofollow" : robots.follow ? "follow" : "",
    ].filter(Boolean);
    meta({ name: "robots", content: parts.join(", ") });
  }

  const alternates = metadata.alternates;
  if (alternates?.canonical)
    tags.push({ tag: "link", attrs: { rel: "canonical", href: absolute(String(alternates.canonical), base) } });
  for (const [type, href] of Object.entries(alternates?.types ?? {}))
    if (href) tags.push({ tag: "link", attrs: { rel: "alternate", type, href: absolute(String(href), base) } });

  const og = metadata.openGraph as (Record<string, unknown> & { images?: unknown }) | null | undefined;
  if (og) {
    meta({ property: "og:title", content: og.title as string });
    meta({ property: "og:description", content: og.description as string });
    if (og.url) meta({ property: "og:url", content: absolute(og.url as string, base) });
    meta({ property: "og:site_name", content: og.siteName as string });
    meta({ property: "og:locale", content: og.locale as string });
    for (const image of images(og.images)) {
      meta({ property: "og:image", content: absolute(image.url, base) });
      meta({ property: "og:image:type", content: image.type });
      meta({ property: "og:image:width", content: image.width });
      meta({ property: "og:image:height", content: image.height });
      meta({ property: "og:image:alt", content: image.alt });
    }
    meta({ property: "og:type", content: og.type as string });
  }

  const twitter = metadata.twitter as (Record<string, unknown> & { images?: unknown }) | null | undefined;
  if (twitter) {
    meta({ name: "twitter:card", content: twitter.card as string });
    meta({ name: "twitter:title", content: twitter.title as string });
    meta({ name: "twitter:description", content: twitter.description as string });
    for (const image of images(twitter.images)) {
      meta({ name: "twitter:image", content: absolute(image.url, base) });
      meta({ name: "twitter:image:alt", content: image.alt });
      meta({ name: "twitter:image:type", content: image.type });
      meta({ name: "twitter:image:width", content: image.width });
      meta({ name: "twitter:image:height", content: image.height });
    }
  }
  return tags;
}
