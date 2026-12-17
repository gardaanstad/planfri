# Vite, React and Hono

The site runs on Vite, React 19 and a small Hono server; it moved off Next.js.

# Dev server

The user previews a worktree with T3's Preview script, `bun scripts/preview.ts`, which stops whichever worktree's dev server holds localhost:3000 and runs this one's there in the foreground. Don't run it yourself, and don't start a dev server to keep running: one starts in about a second, and `scripts/browse.ts` and `research.ts --local` use Preview's when it serves this worktree, or start one of their own for as long as they run.

# Testing

While iterating, the user previews your work between turns, so a turn ends as soon as the change is ready to look at. End each turn that changed code with `bun run check` (a few seconds): it lints the changed files, typechecks, and lists the spec lines that mention text you removed or changed (labels, names, `data-*` attributes). Fix what it reports; where a listed spec asserts on something you changed on purpose, update the spec, without running it. Don't run specs, the full `bun run lint` or `bun run typecheck` while iterating.

Before landing (see Landing), run `bun run lint`, `bun run typecheck`, and the specs for what the branch changed: `bun run test tests/explorer.spec.ts -g "<test name>"`. Grep `tests/` for the text, roles or `data-*` attributes you touched to find them. `bun run test` runs the Playwright specs against a production build. Each worktree has its own port, database and build, so worktrees never block each other; the number of workers follows the cores other worktrees leave idle.

Without a terminal, specs print only failures, in full (error, code, `error-context.md`, the test's output), and a summary to `tail`; there's no need to grep the output. A failure is retried once, and one that then passes is listed as flaky rather than failed. `bun run test --last-failed` reruns what failed.

- `explorer.spec.ts`: list, map, filters, search, sort, place, sidebar and mobile drawer
- `panels.spec.ts`: project panels, headers and actions, login prompt, account panel, Forslag
- `accounts.spec.ts`: sign-in, onboarding, usernames, profiles, account settings, authorization
- `discussion.spec.ts`: comments, replies, votes, sorting, project updates
- `saved.spec.ts`: read state, unread marks, saving, Lagret
- `suggestions.spec.ts`: suggestions and moderation, Ettersyn, agents' research published at once and Publisert av agent, the agents' queue
- `history.spec.ts`: project revisions, and budget and year drift
- `timeline.spec.ts`: timelines of steps (a phase more than once, shelved, taken up again), status changes, labels, reading the old form, and the migration to steps (no browser)
- `time-travel.spec.ts`: Tidsreise's steps through a project's timeline, year by year (no browser)
- `consultations.spec.ts`: open consultations (høringer): deadlines, the list's chip, the page's notice, a correction adding one
- `open-data.spec.ts`: the GeoJSON and CSV exports, and a project's embed
- `uploads.spec.ts`: photo uploads
- `osm-candidates.spec.ts`: OpenStreetMap candidates
- `osm-snap.spec.ts`: snapping drawings to OpenStreetMap (network partly without a browser)
- `transit.spec.ts`: the transit layer's network build (no browser), its switch and a station's departures
- `diff.spec.ts`: suggestion diff (no browser)
- `raw-input.spec.ts`: reading pasted research into the project form (no browser)
- `agent-drawing.spec.ts`: agents' drawings from OpenStreetMap: their spec, lines through ways, routes along the network, areas, grading and the server's check (no browser)
- `categories.spec.ts`: the category tree and retired names (no browser)
- `share.spec.ts`: link previews (titles, Open Graph and Twitter tags, preview images), the 404 for a missing project, sitemap and robots
- `project-checks.spec.ts`: Ettersyn's checks and silences (no browser)
- `entries.spec.ts`: entries beside the map (developers and their profiles, plans, places, categories, Steder, Kategorier, Utviklere, Planer, Tall), opened by address, the search (over an open entry too) and a project's facts, back to one at its scroll and order; Lesemodus; the old `/kart` links; facts' sources and plans in the editor and corrections (partly without a browser)
- `agents.spec.ts`: readable project addresses, structured data, Markdown pages, `llms.txt`, place and category pages, the MCP server (no browser)

Before landing, run the full suite instead, in the background, when the branch touches shared ground (or when asked): `explorer.tsx`, panels and drawers, the document (`web/document.tsx`, `web/head.ts`, `server/`), global CSS, auth, the schema or migrations, `scripts/seed-data.ts`, or the test setup (`playwright.config.ts`, `tests/support.ts`, `scripts/test-db.ts`). If a spec fails that your branch doesn't seem to touch, run it on the branch's base: `bun scripts/base.ts bun run test tests/<file>.spec.ts -g "<test name>"` runs it in a copy of the commit your branch started from, without touching your worktree (never switch your worktree to another commit for this). Failing there too, or flaky: mention it, don't fix it here.

Writing specs:

- Projects a spec makes for itself come from `apart()` in `tests/support.ts`, not a seed spread as it is: a copy left on its seed's spot lies over it on the map and counts in Oslo, and specs looking there break depending on what ran before.
- They run with reduced motion. A spec about motion starts with `await page.emulateMedia({ reducedMotion: "no-preference" })`.
- No traces by default; rerun with `--trace on` to get one. `TEST_SCREENSHOTS=<dir>` saves the screenshots taken with `shot()`.
- Import `test` from `tests/support.ts`, not `@playwright/test`: its pages' `goto`, `reload`, `goBack` and `goForward` return once the page has hydrated (`data-hydrated` on `<html>`, set by `web/document.tsx`). Pages are server-rendered, so input before that is lost; after a navigation they don't make (a link clicked to another page, `waitUntil: "commit"`), call `hydrated(page)`. Never fix that with retries or timeouts: register listeners in a layout effect, or wait for the ready sign. Check a flake fix with `--repeat-each 60 --workers 12` (repeating turns retries off).

# Looking at the page

To see your work or probe the page, use `scripts/browse.ts` rather than a Playwright script from scratch. `bun scripts/browse.ts /prosjekt/fornebubanen --phone --dark --as moderator` screenshots each path given (`--full` for the whole page) into `.dev/shots/` and prints the files and the page's console errors. For clicks, hovers and measurements, write a short script that imports `browse` from the file by its absolute path (Playwright then resolves from the worktree, wherever the script lives; keep it in your scratchpad); its header shows how. It finds or starts a dev server, signs in with the dev accounts, and waits for hydration, fonts and the base map's tiles; motion is reduced unless asked. The dev server takes requests from its own origin, so sign-in and changes made from the page work on its port.

Its screenshots have the type right: headless Chromium on Linux hints fonts to the pixel grid unless launched with `--font-render-hinting=none`, and anything shown to the user wants `deviceScaleFactor: 2`. A script of your own that doesn't use it needs both, and to wait for `document.fonts.ready`. It also draws the map on the machine's GPU (WSL's), as the specs do; software WebGL costs seconds of CPU a page.

# The map's renderer

The map has its own WebGL2 renderer (`app/components/gl-map/`, chosen by `map-shell.tsx`), which draws where the baked overview is served: `bun scripts/bake.ts` writes it to `.dev/bake/out/` (gitignored; its source tiles are downloaded once into `.dev/bake/source/`), and the dev server and local builds serve it at `/baked/`. A build without one (a worktree that hasn't baked; production, until the tiles are hosted) draws with MapLibre alone, as before. Bake in your worktree before working on the map, measuring it or screenshotting it. The specs' builds use the own renderer either way.

# Measuring performance

`bun scripts/perf.ts --ab` compares this branch with its base: it builds both (the base's build is kept for the next run), serves them on your local.db, measures them by turns, and prints each metric's medians, the change and the base's own run-to-run noise; a change within the noise is none. `--ref <rev>` compares with another commit; `--runs`, `--profile`, `--path`, `--gpu` and the rest are perf.ts's own (see its header). Don't build your own A/B servers and loops. Other worktrees load the machine unevenly, so trust measures taken by turns, bytes and request counts over a single run's times.

# Development data

`local.db` holds a copy of production's projects plus fictional updates and comments (`bun run db:sample`, rerun with `--if-stale` and migrations by `bun dev` and Preview). When a change needs projects of a particular kind to try out (a long title, no photo, a line, many updates, a deep thread, a timeline that went back and forth), write a `local-samples/<name>.ts` in your worktree using `localProject()` from `scripts/local-samples.ts`, with ids starting `local-` (its own updates' ids not: those are read as overlays), and run `bun run db:sample`. The folder is gitignored and only reaches your worktree's database; delete the file and rerun to remove its rows. Specs use `scripts/seed-data.ts`, not this.

# Timelines and migrations

A project's timeline is `timeline`, a list of steps in order, one of them `now`; a phase may come more than once. `status`, `shelved` and `year` are read off it (`withTimeline` in `app/lib/timeline.ts`) and never set on their own: change where a project stands with `moveTo`, `setNow`, `addPhase` and the like, which keep its history. Specs build one with `phased()` in `tests/support.ts`, or list the steps.

Stored data SQL can't rewrite is migrated in code after the SQL migrations (`scripts/migrate.ts`), recorded by name in `data_migration` (see `app/lib/db/timelines.ts`), and the app reads anything not yet migrated as it would be (the JSON columns' read in `app/lib/db/schema.ts`). Keep a migration idempotent, and the old form's fields for the deploy that runs it: the old code serves while the new one builds. A migration in `drizzle/` gets a journal `when` after the last one's; drizzle-kit stamps today's time, which drizzle skips if it's earlier.

# Landing

Land only when asked. Otherwise stop after `bun run check` and leave the work uncommitted.

To land: run the pre-landing checks (see Testing) and fix what fails, commit, then run `scripts/land.sh` from your worktree. It rebases on the target branch, queues behind other agents, reruns lint and typecheck if the target moved, and pushes to it. The target is `main`, unless the worktree has a `.land-branch` file: a long-lived branch (such as `industrial-redesign`) commits one naming itself, so branches made from it land back on it. Never push anything yourself, never merge main into your branch, and never add, edit or remove `.land-branch` unless asked.

On exit 1, follow its last lines and rerun. For conflicts: resolve, `git add`, `GIT_EDITOR=true git rebase --continue`, rerun.

On exit 0:

1. Settle your T3 thread with `t3_thread_organize` (`action: "settle"`), if available.
2. Remove your worktree and branch (last, since it deletes your working directory; the command then ends with `pwd: error retrieving current directory` and exit 1, which is expected once the branch is deleted): `branch=$(git branch --show-current); wt=$(git rev-parse --show-toplevel); main=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)"); bun scripts/preview.ts stop; git -C "$main" worktree remove "$wt" && git -C "$main" branch -D "$branch"`

# Reporting

Report what changed and what you found, not the process. Don't cite or quote these rules to the user. Keep environment, Git, test and landing details to one line at most, e.g. "Lint, typecheck and explorer specs pass." After landing, reply with just the landed SHA and any flaky spec.

# Design

Follow `docs/design.md` for overlays, type, sizing and states; reuse the classes in `app/lib/ui.ts`.

A control you add or move takes its look from the shared class for its kind in `app/lib/ui.ts` (`iconButton`, `tileCell` with `cellWash`, `tileButton`, `iconChoice`, `sortChoice` …), never classes written in place, and a control moved next to others matches them. Where no class covers it, add one there, with every state, rather than inline. Before ending the turn, go through each state `docs/design.md` § States gives it against its neighbours: hover, pressed on touch, open, set (not at its default: dot and ink together), keyboard focus, disabled. Screenshot the ones it has with `scripts/browse.ts` (hover it, open it, load it set from the URL).
