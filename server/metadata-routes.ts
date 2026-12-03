/**
 * app/robots.ts and app/sitemap.ts served: `/robots.txt` and `/sitemap.xml`,
 * written as Next.js wrote them (after its resolve-route-data.js, without
 * the sitemap's videos and languages, which this site doesn't use).
 */
import robots from "../app/robots";
import sitemap from "../app/sitemap";

type OneOrMore<T> = T | T[];

export type Robots = {
  rules: OneOrMore<{ userAgent?: OneOrMore<string>; allow?: OneOrMore<string>; disallow?: OneOrMore<string>; crawlDelay?: number }>;
  sitemap?: OneOrMore<string>;
  host?: string;
};

export type Sitemap = {
  url: string;
  lastModified?: string | Date;
  changeFrequency?: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";
  priority?: number;
  images?: string[];
}[];

const list = <T,>(value: T | T[] | undefined) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

export function robotsText(data: Robots) {
  let content = "";
  for (const rule of list(data.rules)) {
    for (const agent of list(rule.userAgent ?? "*")) content += `User-Agent: ${agent}\n`;
    for (const item of list(rule.allow)) content += `Allow: ${item}\n`;
    for (const item of list(rule.disallow)) content += `Disallow: ${item}\n`;
    if (rule.crawlDelay) content += `Crawl-delay: ${rule.crawlDelay}\n`;
    content += "\n";
  }
  if (data.host) content += `Host: ${data.host}\n`;
  for (const item of list(data.sitemap)) content += `Sitemap: ${item}\n`;
  return content;
}

export function sitemapXml(data: Sitemap) {
  const hasImages = data.some((item) => item.images?.length);
  let content = '<?xml version="1.0" encoding="UTF-8"?>\n';
  content += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
  if (hasImages) content += ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"';
  content += ">\n";
  for (const item of data) {
    content += `<url>\n<loc>${escapeXml(item.url)}</loc>\n`;
    for (const image of item.images ?? [])
      content += `<image:image>\n<image:loc>${escapeXml(image)}</image:loc>\n</image:image>\n`;
    if (item.lastModified)
      content += `<lastmod>${item.lastModified instanceof Date ? item.lastModified.toISOString() : item.lastModified}</lastmod>\n`;
    if (item.changeFrequency) content += `<changefreq>${item.changeFrequency}</changefreq>\n`;
    if (typeof item.priority === "number") content += `<priority>${item.priority}</priority>\n`;
    content += "</url>\n";
  }
  return content + "</urlset>\n";
}

/** XML's five special characters as entities, for text and attributes alike. */
const xmlEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const escapeXml = (value: string) => value.replace(/[&<>"']/g, (c) => xmlEntities[c]);

/**
 * Browsers check each time; Vercel's CDN keeps them an hour, and serves the
 * last one for a day while it reads a new one: crawlers ask often, and the
 * sitemap reads every project.
 */
const headers = (type: string) => ({
  "Content-Type": type,
  "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
});

export const robotsResponse = async () => new Response(robotsText(robots()), { headers: headers("text/plain") });
export const sitemapResponse = async () =>
  new Response(sitemapXml(await sitemap()), { headers: headers("application/xml") });
