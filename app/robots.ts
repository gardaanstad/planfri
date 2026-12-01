import type { MetadataRoute } from "next";
import { siteURL } from "./lib/auth";

export const dynamic = "force-dynamic";

/** Everything public may be crawled; accounts, sign-in and the API may not. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/konto", "/logg-inn", "/velkommen"],
    },
    sitemap: `${siteURL()}/sitemap.xml`,
  };
}
