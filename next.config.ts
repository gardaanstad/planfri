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
  // Test builds skip type checking; `bun run typecheck` covers it.
  typescript: { ignoreBuildErrors: Boolean(process.env.NEXT_TEST_DIST_DIR) },
};

export default nextConfig;
