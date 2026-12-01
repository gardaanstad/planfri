import type { MetadataRoute } from "next";
import { siteURL } from "./lib/auth";

export const dynamic = "force-dynamic";

/**
 * Everything public may be crawled, by search engines and AI crawlers
 * alike: accounts, sign-in and the API may not, but for the open data and
 * the photos the pages show. Agents find their way in `/llms.txt`.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/api/data/", "/api/uploads/"],
      disallow: ["/api/", "/konto", "/logg-inn", "/velkommen"],
    },
    sitemap: `${siteURL()}/sitemap.xml`,
  };
}
