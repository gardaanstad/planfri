import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Chrome asks for this whenever DevTools is open; the 404s are noise.
  logging: {
    incomingRequests: { ignore: [/\/\.well-known\/appspecific\/com\.chrome\.devtools\.json/] },
  },
  distDir: process.env.NEXT_TEST_DIST_DIR || ".next",
  // The transit layer's network changes with the timetables, a few times a
  // year: browsers keep it a day, and use it while checking for a new one.
  headers: async () => [
    {
      source: "/transit/:file*",
      headers: [
        { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
      ],
    },
  ],
  // Link previewers don't run scripts, so they get a page's metadata in
  // the head rather than streamed after it. Next's own list (Twitterbot,
  // facebookexternalhit, LinkedInBot, Slackbot, Discordbot, WhatsApp …,
  // from next/dist/shared/lib/router/utils/html-bots.js), stated here so
  // it can't drop out, and previewers it leaves to streaming.
  htmlLimitedBots:
    /[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight|TelegramBot|Mastodon|Bluesky|Cardyb|Iframely|Embedly|Pinterest|Discourse|Mattermost/i,
  // Test builds skip type checking; `bun run typecheck` covers it.
  typescript: { ignoreBuildErrors: Boolean(process.env.NEXT_TEST_DIST_DIR) },
};

export default nextConfig;
