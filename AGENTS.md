# Each turn

- **A turn that changed code ends with `bun run check`** (a few seconds): it lints the changed files, typechecks, runs the logic tests, lists spec lines that mention text you removed or changed (labels, names, `data-*` attributes), and prints this worktree's `Preview` address (Tailscale, which works on all the user's devices). Fix what it reports; where a listed spec asserts on something you changed on purpose, update it without running it. The user previews between turns, so end the turn as soon as the change is ready to look at, and give that address alone as `Preview:`, on the page the change is about; no `localhost` link.
- **While iterating, prefer ending turns fast.** When the user is likely to look and ask for more, as with most UI changes and additions, `bun run check` and a quick screenshot or two of what changed are usually enough. Put off what takes longer: specs (`land` runs those your change reaches), `sheets.ts`, `perf.ts`, screenshots of every state. This is your call: run one when it's worth the wait, such as to find or confirm a bug, or for a change that's risky or hard to judge by looking. When asked to land, first do what you put off that the change still calls for and `land` doesn't run.
- **Land only when asked:** `bun run land "<commit message>"`, with `run_in_background`; then `t3_background_wait` and end your turn. It commits, rebases, runs lint, typecheck, the logic tests and the specs your change reaches, waits for other landings and pushes. You're called back when it ends. Exit 0: reply with just the landed SHA and any test it called flaky, then settle your T3 thread (`t3_thread_organize`, `action: "settle"`), whose clean-up removes the worktree. Exit 1: do what its last lines say (a conflict: resolve, `git add`, `GIT_EDITOR=true git rebase --continue`) and run it again. A spec it says it tried again on its own and on the base failed here only: look into it, don't rerun it to see. Never push yourself, never merge main into your branch, and don't touch `.land-branch` (it names the branch to land on, when not `main`) unless asked.
- **Long commands** (specs, `land`, `perf.ts`, builds) block until done and print a short summary: run them with `run_in_background`, then call `t3_background_wait` with the task ID before ending your turn (a T3 tool, loaded with ToolSearch), so the thread doesn't show as Done while they run. You're called back when they exit. Never wait on them with `sleep` or until-loops, nor tail their logs.

# Preview

Each worktree has its own dev server at `http://<branch>.localhost:3000` (its branch without `t3/`), which the first request starts: don't start one yourself, and scripts that need one start it. Plain `localhost:3000` may show another worktree.

The address `check` prints is a production build of the worktree instead, because a dev server is too slow over a phone's link. The first page asked for after a change waits for the build (about 3 s), and a failed build shows its output there. Both use the worktree's `local.db`, and sign-in works in both.

# Tests

**Logic** (`tests/logic/*.test.ts`): what needs no page and no server, such as parsing, timelines, drawings and the map's geometry. Bun runs all of it in about a second, with no build and no slot, and every `bun run check` does. A new test goes here if it can; its projects come from `tests/fixtures.ts`.

**Specs** (`tests/*.spec.ts`): Playwright, against a production build, in one of the machine's two slots for heavy jobs (a run waits its turn and says so). `bun run test` runs both kinds. `bun run test --affected` runs the specs your changes reach, from a map of which tests run which source files (`scripts/spec-map.ts`, remade from main every few days); a change to the test setup, the build, dependencies, the schema or CSS reaches them all. For one test: `bun run test tests/<file>.spec.ts -g "<name>"`; `--last-failed` reruns failures. The build is kept until something it's made of changes.

They print only failures, in full (error, code, `error-context.md`, the test's output), and a summary; no need to grep. A failure is retried once, and one that then passes is flaky. Each failure says how the test fared this week on other branches and on main: one marked "not this branch's doing" is known flaky or broken, so mention it and move on; landing doesn't wait on it. To run anything on the commit your branch started from: `bun scripts/base.ts <command>` (never switch your worktree to another commit). `bun scripts/worst-specs.ts` lists the week's flakiest and slowest.

Writing specs:

- Projects a spec makes for itself come from `apart()` in `tests/support.ts`, not a seed spread as it is: a copy left on its seed's spot lies over it on the map and counts in Oslo. `createProject()` publishes one, as a moderator from `newModerator()`, whose address is among those the server knows: there's no list to add to.
- Import `test` and `expect` from `tests/support.ts`: its pages' `goto`, `reload`, `goBack` and `goForward` return once the page has hydrated (`data-hydrated` on `<html>`). Input before that is lost; after a navigation the page makes itself (a link clicked, `waitUntil: "commit"`), call `hydrated(page)`. Never fix that with retries or timeouts: register listeners in a layout effect, or wait for the ready sign. Check a flake fix with `--repeat-each 60 --workers 12`.
- The map comes, and the list is cut to the place it shows, some tenths of a second after hydration: before you hover, measure or press a card or a shape, or check that something stayed where it was, wait with `settled(page)`, never `waitForTimeout`.
- Nothing outside the machine can be reached, from the page or the server: answer what a spec needs with `page.route`. The base map is off; `baseMapOn(page)` turns it on, with the specs' own small bake and tiles, so it's the map's own renderer that draws, as in production.
- They run with reduced motion; a spec about motion starts with `await page.emulateMedia({ reducedMotion: "no-preference" })`. No traces unless `--trace on`; `TEST_SCREENSHOTS=<dir>` keeps the screenshots `shot()` takes; `TEST_LATER=<days>` runs them as if that many days from now.

# Looking at the page

Use `scripts/browse.ts`, not a Playwright script from scratch: it signs in with the dev accounts, waits for hydration, fonts and the map's tiles, and gets the type and GPU right. `bun scripts/browse.ts /prosjekt/fornebubanen --phone --dark --as moderator` screenshots each path (`--full` for the whole page) into `.dev/shots/` and prints the files and the page's console errors. For clicks, hovers and measurements, write a short script in your scratchpad that imports `browse` from it by its absolute path; its header shows how.

`--webkit` (`browse({ webkit: true })`) draws it with WebKit, the engine of every browser on an iPhone; the first use fetches what it lacks here. When something is choppy, blank or misplaced only on a phone, start there: Chromium is often no witness.

# Phones' sheets

`bun scripts/sheets.ts --ab` (in the background) checks how the sheets move, in WebKit and Chromium, beside the base: what Safari gives layers to at a slide's start and end, whether everything stands in its place, the bottom blur. Run it, at the latest before landing, when you change how a sheet moves or what one holds (`check` says when); its head says what each figure means, and `--explain` whose the layers are. For probes of your own, `scripts/finger.ts` drags and reads the page frame by frame, and `layersOf` in `scripts/webkit.ts` lists WebKit's layers. None of it is an iPhone: say it hasn't been tried on one.

A check that can't fail proves nothing: see that the base fails it, or that what you compare has moved, before you trust that it passes.

# The map's renderer

The map draws with its own WebGL2 renderer (`app/components/gl-map/`) where there's a baked overview, else with MapLibre, the fallback. A worktree has no bake until you run `bun scripts/bake.ts`, so do that before you work on the map, measure it or screenshot it. The specs' builds use the own renderer either way.

Streets drawn to scale come from `~/.cache/planfri/streets/norway.pack`, every worktree's alike; `bun scripts/streets.ts` makes it anew from today's OpenStreetMap. Without it they're asked of Overpass, which often doesn't answer.

# What draws again

The explorer renders on every letter typed and every panel opened, so what it hands the map, the menus, the list's rows and an open panel has to stay the same while nothing in it changes: elements and objects by `useMemo` or a constant, functions by `steady()` (`app/components/steady.tsx`) round the component they're handed to. The same goes for a context's value: one made anew draws again all that reads it.

React Compiler (Oxc's) memoizes only what a page loads once it's live; what a page waits for is left as written, as its code is up to twice as large (`scripts/first-load.mjs` tells which by the imports). In what it compiles, never read anything while rendering that changes without telling React, such as a module's `let`, `window.location` or a style on the page: it stays as first read.

# Measuring performance

`bun scripts/perf.ts --ab` compares this branch with its base (`--ref <rev>`: another commit), by turns on your `local.db`, and prints each metric's change beside the base's own noise; a change within the noise is none. Use it rather than servers and loops of your own, and trust bytes and request counts over a single run's times.

# Development data

`local.db` holds production's projects plus made-up updates and comments. When a change needs projects of a particular kind to try out (a long title, no photo, a line, many updates), write `local-samples/<name>.ts` in your worktree with `localProject()` from `scripts/local-samples.ts`, their ids starting `local-` (their updates' ids not: those are read as overlays), and run `bun run db:sample`. The folder is gitignored and reaches only your worktree's database; delete the file and rerun to remove its rows. Specs use `scripts/seed-data.ts`, not this.

# Timelines and migrations

A project's `status`, `shelved` and `year` are read off its `timeline` (`app/lib/timeline.ts`), so never set them on their own: change where a project stands with `moveTo`, `setNow`, `addPhase` and the like, which keep its history. Specs build a timeline with `phased()` in `tests/support.ts`.

Keep a migration idempotent, and keep the old form's fields for the deploy that runs it, since pages opened before it go on running the old code. What SQL can't rewrite is migrated in code after it (`scripts/migrate.ts`, as in `app/lib/db/timelines.ts`), and the app reads rows not yet migrated as they would be. Give a migration in `drizzle/` a journal `when` after the last one's: drizzle-kit stamps today's time, and drizzle skips one that's earlier.

# Reporting

**Show screenshots in your final reply**, for any change that can be seen: the user doesn't see those you only took or opened while working, as they're folded away with your tool calls. Embed each as `![what it shows](/absolute/path.png)`, on a line of its own, not as a link or a path in backticks. Pick the few that show the result (before and after where that helps), cropped to what changed, rather than every state you checked. Give a file you embed a name no earlier reply used: overwriting one changes the picture in that reply too.

Report what changed and what you found, not the process. Don't cite or quote these rules to the user. Keep environment, Git, test and landing details to one line at most, e.g. "Lint, typecheck and the affected specs pass."

# Design

Follow `docs/design/`: its `README.md` holds what applies everywhere and says which file covers each surface; read those you touch.

A control you add or move takes its look from the shared class for its kind in `app/lib/ui.ts` (`iconButton`, `tileCell` with `cellWash`, `iconChoice` …), so that it matches its neighbours; where no class covers it, add one there, with every state, rather than inline. At the latest before landing, screenshot each state `docs/design/README.md` § States gives it beside its neighbours: hover, pressed on touch, open, set, keyboard focus, disabled.
