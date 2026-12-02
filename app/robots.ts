import type { Robots } from "../server/metadata-routes";
import { siteURL } from "./lib/auth";

/**
 * Everything public may be crawled, by search engines and AI crawlers
 * alike: accounts, sign-in and the API may not, but for the open data and
 * the photos the pages show. Agents find their way in `/llms.txt`.
 */
export default function robots(): Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/api/data/", "/api/uploads/"],
      disallow: ["/api/", "/konto", "/logg-inn", "/velkommen"],
    },
    sitemap: `${siteURL()}/sitemap.xml`,
  };
}
