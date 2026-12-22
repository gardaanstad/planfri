# Vite, React and Hono

The site runs on Vite, React 19 and a small Hono server; it moved off Next.js.

# Each turn

- **A turn that changed code ends with `bun run check`** (a few seconds): it lints the changed files, typechecks, lists spec lines that mention text you removed or changed (labels, names, `data-*` attributes), and prints this worktree's `Preview` address (Tailscale, which works on all the user's devices). Fix what it reports; where a listed spec asserts on something you changed on purpose, update it without running it. The user previews between turns, so end the turn as soon as the change is ready to look at, and give that address alone as `Preview:`, on the page the change is about; no `localhost` link.
- **Land only when asked:** `bun run land "<commit message>"`, with `run_in_background`; then `t3_background_wait` and end your turn. It commits, rebases, runs lint, typecheck and the specs your change reaches, waits for other landings and pushes. You're called back when it ends. Exit 0: reply with just the landed SHA and any test it called flaky, then settle your T3 thread (`t3_thread_organize`, `action: "settle"`), whose clean-up removes the worktree. Exit 1: do what its last lines say (a conflict: resolve, `git add`, `GIT_EDITOR=true git rebase --continue`) and run it again. A spec it says it tried again on its own and on the base failed here only: look into it, don't rerun it to see. Never push yourself, never merge main into your branch, and don't touch `.land-branch` (it names the branch to land on, when not `main`) unless asked.
- **Long commands** (specs, `land`, `perf.ts`, builds) block until done and print a short summary: run them with `run_in_background`, then call `t3_background_wait` with the task ID before ending your turn (a T3 tool, loaded with ToolSearch), so the thread doesn't show as Done while they run. You're called back when they exit. Never wait on them with `sleep` or until-loops, nor tail their logs.

# Preview

Each worktree has its own address, `http://<branch>.localhost:3000` (its branch without `t3/`), whose dev server starts on the first request and stops itself after half an hour idle. Plain `localhost:3000` shows the worktree picked with `bun scripts/preview.ts` (T3's Preview), and `localhost:3000/__worktrees` lists them all. Don't start dev servers yourself: scripts that need one start this one. Sign-in and changes made from the page work on these addresses.

The Tailscale address `check` prints as `Preview` shows a production build of the worktree instead (`scripts/remote-preview.ts`), because the dev server is too slow over a phone's link. The first page asked for after the code changes waits for a build (about 3 s), and a failed build shows its output there. The dev sign-in works in it, and it uses the same `local.db`. Its `/__worktrees` page switches a device to the dev server and back.

# Specs

`bun run test` runs the Playwright specs against a production build, in one of the machine's two slots for heavy jobs (a run waits its turn and says so). `bun run test --affected` runs the tests your changes reach, from a map of which tests run which source files (`scripts/spec-map.ts`, remade from main every few days); a change to the test setup, the build, dependencies, the schema or CSS reaches them all. For one test: `bun run test tests/<file>.spec.ts -g "<name>"`; `--last-failed` reruns failures.

They print only failures, in full (error, code, `error-context.md`, the test's output), and a summary; no need to grep. A failure is retried once, and one that then passes is flaky. Each failure says how the test fared this week on other branches and on main: one marked "not this branch's doing" is known flaky or broken, so mention it and move on; landing doesn't wait on it. To run anything on the commit your branch started from: `bun scripts/base.ts <command>` (never switch your worktree to another commit).

Writing specs:

- Projects a spec makes for itself come from `apart()` in `tests/support.ts`, not a seed spread as it is: a copy left on its seed's spot lies over it on the map and counts in Oslo.
- Import `test` from `tests/support.ts`: its pages' `goto`, `reload`, `goBack` and `goForward` return once the page has hydrated (`data-hydrated` on `<html>`). Input before that is lost; after a navigation the page makes itself (a link clicked, `waitUntil: "commit"`), call `hydrated(page)`. Never fix that with retries or timeouts: register listeners in a layout effect, or wait for the ready sign. Check a flake fix with `--repeat-each 60 --workers 12`.
- They run with reduced motion; a spec about motion starts with `await page.emulateMedia({ reducedMotion: "no-preference" })`. No traces unless `--trace on`; `TEST_SCREENSHOTS=<dir>` keeps the screenshots `shot()` takes.

# Looking at the page

Use `scripts/browse.ts`, not a Playwright script from scratch: `bun scripts/browse.ts /prosjekt/fornebubanen --phone --dark --as moderator` screenshots each path (`--full` for the whole page) into `.dev/shots/` and prints the files and the page's console errors. For clicks, hovers and measurements, write a short script in your scratchpad that imports `browse` from the file by its absolute path; its header shows how. It uses this worktree's dev server, signs in with the dev accounts, waits for hydration, fonts and the map's tiles, and gets the type and GPU right (a script of your own needs `--font-render-hinting=none`, `deviceScaleFactor: 2` and `document.fonts.ready`).

# The map's renderer

The map has its own WebGL2 renderer (`app/components/gl-map/`, chosen by `map-shell.tsx`), which draws where the baked overview is served: `bun scripts/bake.ts` writes it to `.dev/bake/out/` (gitignored; its source tiles are downloaded once into `.dev/bake/source/`), which the dev server serves at `/baked/` and a build carries as `/assets/baked-<hash>/` (production's image bakes as it's built). A build without one (a worktree that hasn't baked) draws with MapLibre alone, as before. Bake in your worktree before working on the map, measuring it or screenshotting it. The specs' builds use the own renderer either way.

# Measuring performance

`bun scripts/perf.ts --ab` compares this branch with its base: it builds both, serves them on your local.db, measures them by turns, and prints each metric's medians, the change and the base's own noise; a change within the noise is none. `--ref <rev>` compares with another commit; the rest of its options are in its header. Don't build your own A/B servers and loops, and trust measures taken by turns, bytes and request counts over a single run's times.

# Development data

`local.db` holds a copy of production's projects plus fictional updates and comments (`bun run db:sample`, rerun with `--if-stale` and migrations by `bun dev` and Preview). When a change needs projects of a particular kind to try out (a long title, no photo, a line, many updates, a deep thread, a timeline that went back and forth), write a `local-samples/<name>.ts` in your worktree using `localProject()` from `scripts/local-samples.ts`, with ids starting `local-` (its own updates' ids not: those are read as overlays), and run `bun run db:sample`. The folder is gitignored and only reaches your worktree's database; delete the file and rerun to remove its rows. Specs use `scripts/seed-data.ts`, not this.

# Timelines and migrations

A project's timeline is `timeline`, a list of steps in order, one of them `now`; a phase may come more than once. `status`, `shelved` and `year` are read off it (`withTimeline` in `app/lib/timeline.ts`) and never set on their own: change where a project stands with `moveTo`, `setNow`, `addPhase` and the like, which keep its history. Specs build one with `phased()` in `tests/support.ts`, or list the steps.

Stored data SQL can't rewrite is migrated in code after the SQL migrations (`scripts/migrate.ts`), recorded by name in `data_migration` (see `app/lib/db/timelines.ts`), and the app reads anything not yet migrated as it would be (the JSON columns' read in `app/lib/db/schema.ts`). Keep a migration idempotent, and the old form's fields for the deploy that runs it: pages opened before the deploy keep running the old code. A migration in `drizzle/` gets a journal `when` after the last one's; drizzle-kit stamps today's time, which drizzle skips if it's earlier.

# Reporting

Report what changed and what you found, not the process. Don't cite or quote these rules to the user. Keep environment, Git, test and landing details to one line at most, e.g. "Lint, typecheck and the affected specs pass."

# Design

Follow `docs/design/` for overlays, type, sizing and states: its `README.md` holds what applies everywhere and says which file covers each surface; read those you touch. Reuse the classes in `app/lib/ui.ts`.

A control you add or move takes its look from the shared class for its kind in `app/lib/ui.ts` (`iconButton`, `tileCell` with `cellWash`, `tileButton`, `iconChoice`, `sortChoice` …), never classes written in place, and a control moved next to others matches them. Where no class covers it, add one there, with every state, rather than inline. Before ending the turn, go through each state `docs/design/README.md` § States gives it against its neighbours: hover, pressed on touch, open, set (not at its default: dot and ink together), keyboard focus, disabled. Screenshot the ones it has with `scripts/browse.ts` (hover it, open it, load it set from the URL).
