import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { availableParallelism, loadavg } from "node:os";
import { defineConfig } from "@playwright/test";
import "./tests/later";
import { moderatorEmails } from "./tests/moderators";
// One port per checkout so test runs in separate worktrees never collide.
// Set on process.env so test workers (and tests/support.ts) see the same value.
process.env.TEST_PORT ||= String(
  3100 + (createHash("sha1").update(__dirname).digest().readUInt16BE(0) % 900),
);
const origin = `http://127.0.0.1:${process.env.TEST_PORT}`;
// The map draws with WebGL: on WSL's GPU where there is one (WSLg's D3D12,
// through ANGLE), else on the CPU (SwiftShader). MapLibre's map took six
// times the CPU there; opening a page on the map's own renderer costs about
// the same on either. TEST_GPU=0 forces software, TEST_GPU=1 the GPU.
const gpu = process.env.TEST_GPU ? process.env.TEST_GPU !== "0" : existsSync("/dev/dxg");
const gpuArgs = ["--use-gl=angle", "--use-angle=gl-egl", "--enable-gpu", "--ignore-gpu-blocklist"];
// Nothing outside is reached: what a spec needs of another site it answers
// itself (`page.route`; `baseMapOn` in tests/support.ts for the maps' tiles),
// so no run depends on one, or waits for it.
const offline = "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1";
/**
 * Cores idle now, over a fifth of a second. The load average says how it was
 * a minute ago, which after a wait for a slot is the run that just ended.
 */
function idleCores() {
  const spent = () => readFileSync("/proc/stat", "utf8").split("\n", 1)[0].split(/\s+/).slice(1, 9).map(Number);
  try {
    const before = spent();
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    const during = spent().map((ticks, i) => ticks - before[i]);
    return (availableParallelism() * (during[3] + during[4])) / during.reduce((sum, ticks) => sum + ticks, 0);
  } catch {
    return availableParallelism() - loadavg()[0];
  }
}
// A browser test keeps about one and a half cores busy (the page, its
// browser, the server), and other worktrees' runs share the machine: as many
// workers as the cores left idle allow, from 4 to 6 (fewer only make a run
// longer, not the machine freer). `--workers` overrides. scripts/slot.ts
// keeps to two such runs at a time across worktrees.
const workers = process.env.TEST_WORKER_INDEX ? 1 : Math.max(4, Math.min(6, Math.round(idleCores() / 1.5)));
// Hunting a flake (`--repeat-each`) wants every failure; otherwise a failure
// is retried once, and one that then passes is reported flaky, not failed.
const repeating = process.argv.some((arg) => arg.startsWith("--repeat-each"));
// scripts/spec-map.ts: one worker, so what the server runs is the one test's
// (tests/coverage.ts), its inspector open, and source maps to read it by.
const mapping = Boolean(process.env.SPEC_MAP);
// Some days on (tests/later.js).
const later = process.env.TEST_LATER ? "--preload ./tests/later.js " : "";
export default defineConfig({
  testDir: "./tests",
  // tests/logic/ runs on its own, without a browser or a build (scripts/test.ts).
  testMatch: "*.spec.ts",
  fullyParallel: true,
  workers: mapping ? 1 : workers,
  retries: repeating || mapping ? 0 : 1,
  timeout: 45_000,
  // As often as tests/support.ts's `expect.poll`.
  expect: { toPass: { intervals: [20, 50, 100] } },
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
    launchOptions: { args: ["--font-render-hinting=none", offline, ...(gpu ? gpuArgs : [])] },
    // Recording traces roughly doubles test time; rerun a failure with
    // `--trace on` to get one.
    trace: "off",
    // Taken as a test fails by tests/support.ts.
    screenshot: "off",
    // The app skips its animations under reduced motion, so specs needn't wait
    // them out. Specs about motion opt back in with "no-preference".
    contextOptions: { reducedMotion: "reduce" },
  },
  webServer: {
    command:
      // A production build: pages respond in milliseconds instead of compiling
      // on first request. On Bun, as production runs it; the spec map's run
      // on Node, whose inspector gives V8's coverage of what the server ran.
      `bun ${later}scripts/test-db.ts && ${mapping ? "PLANFRI_SOURCEMAP=1 " : ""}bun scripts/test-build.ts && PORT=${process.env.TEST_PORT} HOSTNAME=127.0.0.1 ${mapping ? `node --inspect=127.0.0.1:${process.env.SPEC_MAP_INSPECT}` : `bun ${later}`} dist-test/server/start.mjs`,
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
      // Only the specs about the base map draw it (`baseMapOn` in
      // tests/support.ts): see basemapEnabled.
      NEXT_PUBLIC_BASEMAP: "off",
      // All test pages share one IP; see auth-config.ts.
      AUTH_SESSION_RATE_LIMIT: "off",
      // No live updates (app/lib/server/live.ts): each worker's writes would
      // have every other worker's pages read the community again mid-test.
      LIVE_UPDATES: "0",
      // Kartverket's place names (api/steder): specs don't reach out.
      PLACE_SEARCH: "off",
      // Nor does the server, for the rest (OpenStreetMap, Entur): refused at once.
      HTTPS_PROXY: "http://127.0.0.1:9",
      // OpenStreetMap's streets (api/gater): only what local.db keeps, none in specs.
      STREET_LANES: "off",
      // Agents' suggestions (/api/agent).
      AGENT_TOKEN: "test-agent-token",
      MODERATOR_EMAILS: moderatorEmails.join(","),
    },
  },
});
