/**
 * A page's metadata (what app/lib/share.ts's `pageMetadata` builds, and
 * server/pages.tsx's loaders give) and the head tags it renders to, in the
 * order Next.js wrote them. Covers the fields this site sets; add to both
 * when a page sets more.
 *
 * A page's metadata goes over the root's key by key (server/render.tsx): a
 * page that sets only `title` keeps the root's description and preview tags.
 */
import type { HeadTag } from "../web/document";

type Url = string | URL;
type Image = { url: Url; width?: number | string; height?: number | string; alt?: string; type?: string };
type Images = Url | Image | (Url | Image)[];

/** `null` leaves out what the root would give. */
export type Metadata = {
  /** What relative URLs below resolve against: the site's origin. */
  metadataBase?: URL | null;
  title?: string | null;
  description?: string | null;
  robots?: string | { index?: boolean; follow?: boolean } | null;
  alternates?: { canonical?: Url | null; types?: Record<string, Url | null> } | null;
  openGraph?: {
    title?: string;
    description?: string;
    url?: Url;
    siteName?: string;
    locale?: string;
    type?: "website" | "article" | "profile";
    images?: Images;
  } | null;
  twitter?: {
    card?: "summary" | "summary_large_image";
    title?: string;
    description?: string;
    images?: Images;
  } | null;
};

/** The site's root is written as its origin, without the trailing slash, as Next did. */
function absolute(url: string | URL, base: string | URL | null | undefined) {
  const resolved = base ? new URL(url, base) : new URL(url);
  return resolved.pathname === "/" && !resolved.search && !resolved.hash ? resolved.origin : resolved.href;
}

function images(value: Images | undefined): Image[] {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]).map((image) =>
    typeof image === "string" || image instanceof URL ? { url: image } : image,
  );
}

export function metadataTags(metadata: Metadata): HeadTag[] {
  const base = metadata.metadataBase;
  const tags: HeadTag[] = [];
  /** A meta tag, if it has content; attributes without a value are left out. */
  const meta = (attrs: Record<string, string | number | undefined | null>) => {
    if (attrs.content == null || attrs.content === "") return;
    const set = Object.entries(attrs).filter(([, value]) => value != null && value !== "");
    tags.push({ tag: "meta", attrs: Object.fromEntries(set.map(([key, value]) => [key, String(value)])) });
  };

  if (metadata.title) tags.push({ tag: "title", text: metadata.title });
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

  const og = metadata.openGraph;
  if (og) {
    meta({ property: "og:title", content: og.title });
    meta({ property: "og:description", content: og.description });
    if (og.url) meta({ property: "og:url", content: absolute(og.url, base) });
    meta({ property: "og:site_name", content: og.siteName });
    meta({ property: "og:locale", content: og.locale });
    for (const image of images(og.images)) {
      meta({ property: "og:image", content: absolute(image.url, base) });
      meta({ property: "og:image:type", content: image.type });
      meta({ property: "og:image:width", content: image.width });
      meta({ property: "og:image:height", content: image.height });
      meta({ property: "og:image:alt", content: image.alt });
    }
    meta({ property: "og:type", content: og.type });
  }

  const twitter = metadata.twitter;
  if (twitter) {
    meta({ name: "twitter:card", content: twitter.card });
    meta({ name: "twitter:title", content: twitter.title });
    meta({ name: "twitter:description", content: twitter.description });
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
