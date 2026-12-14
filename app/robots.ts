import type { Robots } from "../server/metadata-routes";
import { siteURL } from "./lib/auth";

/**
 * Everything public may be crawled, by search engines and AI crawlers
 * alike: accounts, sign-in and the API may not, but for the open data, the
 * photos the pages show and the projects the explorer's pages read as they
 * load (`/api/projects?v=`), which a crawler that runs them needs. Agents
 * find their way in `/llms.txt`.
 */
export default function robots(): Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/api/data/", "/api/uploads/", "/api/projects?v="],
      disallow: ["/api/", "/konto", "/logg-inn", "/velkommen"],
    },
    sitemap: `${siteURL()}/sitemap.xml`,
  };
}
