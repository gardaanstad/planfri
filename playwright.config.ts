import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { availableParallelism, loadavg } from "node:os";
import { defineConfig } from "@playwright/test";
// One port per checkout so test runs in separate worktrees never collide.
// Set on process.env so test workers (and tests/support.ts) see the same value.
process.env.TEST_PORT ||= String(
  3100 + (createHash("sha1").update(__dirname).digest().readUInt16BE(0) % 900),
);
const origin = `http://127.0.0.1:${process.env.TEST_PORT}`;
// The map draws with WebGL. Without a GPU, Chromium runs it on the CPU
// (SwiftShader), which took half the suite's CPU time: each page's map cost
// about 1.5 s of CPU in the GPU process, against 0.25 s on WSL's GPU (WSLg's
// D3D12, through ANGLE). TEST_GPU=0 forces software, TEST_GPU=1 the GPU.
const gpu = process.env.TEST_GPU ? process.env.TEST_GPU !== "0" : existsSync("/dev/dxg");
const gpuArgs = ["--use-gl=angle", "--use-angle=gl-egl", "--enable-gpu", "--ignore-gpu-blocklist"];
// A browser test keeps about one and a half cores busy (the page, its
// browser, the server), and other worktrees' runs share the machine: as many
// workers as the cores left idle allow, from 2 to 6. `--workers` overrides.
// scripts/slot.ts keeps to two such runs at a time across worktrees.
const workers = Math.max(2, Math.min(6, Math.floor((availableParallelism() - loadavg()[0]) / 1.5)));
// Hunting a flake (`--repeat-each`) wants every failure; otherwise a failure
// is retried once, and one that then passes is reported flaky, not failed.
const repeating = process.argv.some((arg) => arg.startsWith("--repeat-each"));
// scripts/spec-map.ts: one worker, so what the server runs is the one test's
// (tests/coverage.ts), its inspector open, and source maps to read it by.
const mapping = Boolean(process.env.SPEC_MAP);
export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  workers: mapping ? 1 : workers,
  retries: repeating || mapping ? 0 : 1,
  timeout: 45_000,
  // On GitHub Actions, failures also show as annotations on the run. Without
  // a terminal (an agent's shell, a log), tests/agent-reporter.ts: quiet
  // while tests pass, failures in full, a summary that fits a `tail`.
  reporter: process.env.GITHUB_ACTIONS
    ? [["github"], ["list"]]
    : process.stdout.isTTY
      ? "list"
      : "./tests/agent-reporter.ts",
  use: {
    baseURL: origin,
    browserName: "chromium",
    // Headless Chromium on Linux snaps glyphs to the pixel grid, which wrecks
    // IBM Plex's spacing in screenshots and its metrics everywhere else.
    launchOptions: { args: ["--font-render-hinting=none", ...(gpu ? gpuArgs : [])] },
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
      // on first request. On Bun, as production runs it; the spec map's run
      // on Node, whose inspector gives V8's coverage of what the server ran.
      `bun scripts/test-db.ts && ${mapping ? "PLANFRI_SOURCEMAP=1 " : ""}vite build --logLevel error && PORT=${process.env.TEST_PORT} HOSTNAME=127.0.0.1 ${mapping ? `node --inspect=127.0.0.1:${process.env.SPEC_MAP_INSPECT}` : "bun"} dist-test/server/start.mjs`,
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
      // No live updates (app/lib/server/live.ts): each worker's writes would
      // have every other worker's pages read the community again mid-test.
      LIVE_UPDATES: "0",
      // Kartverket's place names (api/steder): specs don't reach out.
      PLACE_SEARCH: "off",
      // Agents' suggestions (/api/agent).
      AGENT_TOKEN: "test-agent-token",
      MODERATOR_EMAILS:
        [
          "moderator@example.test",
          "agents-moderator@example.test",
          "agent-publish-moderator@example.test",
          "agent-flow-moderator@example.test",
          "agent-queue-moderator@example.test",
          "agent-photo-moderator@example.test",
          "agent-logo-moderator@example.test",
          "editing-both-moderator@example.test",
          "editing-kept-moderator@example.test",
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
          "phone-drawing-moderator@example.test",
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
