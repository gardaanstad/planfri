import { createHash } from "node:crypto";
import { defineConfig } from "@playwright/test";
// One port per checkout so test runs in separate worktrees never collide.
// Set on process.env so test workers (and tests/support.ts) see the same value.
process.env.TEST_PORT ||= String(
  3100 + (createHash("sha1").update(__dirname).digest().readUInt16BE(0) % 900),
);
const origin = `http://127.0.0.1:${process.env.TEST_PORT}`;
export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  workers: 4,
  timeout: 45_000,
  // On GitHub Actions, failures also show as annotations on the run.
  reporter: process.env.GITHUB_ACTIONS ? [["github"], ["list"]] : "list",
  use: {
    baseURL: origin,
    browserName: "chromium",
    // Headless Chromium on Linux snaps glyphs to the pixel grid, which wrecks
    // IBM Plex's spacing in screenshots and its metrics everywhere else.
    launchOptions: { args: ["--font-render-hinting=none"] },
    // Recording traces roughly doubles test time; rerun a failure with
    // `--trace on` to get one.
    trace: "off",
    screenshot: "only-on-failure",
    // The app skips its animations under reduced motion, so specs needn't wait
    // them out. Specs about motion opt back in with "no-preference".
    contextOptions: { reducedMotion: "reduce" },
    // The first visit's welcome and the place sheet's tip would push lists
    // down; their own specs clear these.
    storageState: {
      cookies: [],
      origins: [
        {
          origin,
          localStorage: [
            { name: "planfri-welcome-dismissed", value: "1" },
            { name: "planfri-place-hint-dismissed", value: "1" },
          ],
        },
      ],
    },
  },
  webServer: {
    command:
      // A production build: pages respond in milliseconds instead of compiling
      // on first request.
      `bun scripts/test-db.ts && vite build --logLevel warn && PORT=${process.env.TEST_PORT} HOSTNAME=127.0.0.1 node dist-test/server/start.mjs`,
    url: `${origin}/api/auth/get-session`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      DATABASE_URL: "file:./test-auth.db",
      DATABASE_AUTH_TOKEN: "",
      BETTER_AUTH_SECRET: "test-only-secret-never-use-in-production-72f9d1",
      BETTER_AUTH_URL: origin,
      GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "test-google-secret",
      BUILD_DIR: "dist-test",
      // Vector tiles with software WebGL make specs slow; see basemapEnabled.
      NEXT_PUBLIC_BASEMAP: "off",
      // All test pages share one IP; see auth-config.ts.
      AUTH_SESSION_RATE_LIMIT: "off",
      // Agents' suggestions (/api/agent), and no hourly cap on publishing.
      AGENT_TOKEN: "test-agent-token",
      AGENT_PUBLISH_LIMIT: "100000",
      MODERATOR_EMAILS:
        [
          "moderator@example.test",
          "agents-moderator@example.test",
          "agent-publish-moderator@example.test",
          "entries-developer-moderator@example.test",
          "entries-plan-moderator@example.test",
          "entries-editor-moderator@example.test",
          "programme-moderator@example.test",
          "programme-editor-moderator@example.test",
          "programme-form-moderator@example.test",
          "programme-sections-moderator@example.test",
          "history-moderator@example.test",
          "history-ui-moderator@example.test",
          "history-summary-moderator@example.test",
          "history-meta-moderator@example.test",
          "discussion-moderator@example.test",
          "timeline-moderator@example.test",
          "timeline-now-moderator@example.test",
          "timeline-line-moderator@example.test",
          "timeline-entries-moderator@example.test",
          "timeline-crowded-moderator@example.test",
          "timeline-leader-moderator@example.test",
          "timeline-shelf-moderator@example.test",
          "legacy-timeline-moderator@example.test",
          "first-comment-moderator@example.test",
          "drawing-moderator@example.test",
          "snapping-moderator@example.test",
          "upload-moderator@example.test",
          "upload-api-moderator@example.test",
          "upload-edit-moderator@example.test",
          "suggestion-photo-moderator@example.test",
          "suggestion-api-moderator@example.test",
          "suggestion-moderator@example.test",
          "suggestion-project-moderator@example.test",
          "check-moderator@example.test",
          "agent-review-moderator@example.test",
          "panel-moderator@example.test",
          "menu-moderator@example.test",
          "titled-moderator@example.test",
          "map-menu-moderator@example.test",
          "delete-moderator@example.test",
          "osm-api-moderator@example.test",
          "osm-create-moderator@example.test",
          "osm-draw-moderator@example.test",
          "osm-filter-moderator@example.test",
          "osm-hide-moderator@example.test",
          "raw-input-moderator@example.test",
          "consultation-moderator@example.test",
          "consultation-review-moderator@example.test",
          "budget-moderator@example.test",
        ].join(","),
    },
  },
});
