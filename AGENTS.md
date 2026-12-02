<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Moving off Next.js

The site is moving from Next.js to Vite, React 19 and a Hono server, on the long-lived branch `vite-migration`. Read `docs/vite-migration.md` before touching `server/`, `web/`, `shims/`, `vite.config.mts`, a page or layout, `next.config.ts` or `proxy.ts`: it says where things live, what has a twin to keep in step, and what stage the move is at. Keep it current when you land on that branch.

# Dev server

Each session starts this worktree's dev server in the background with `bun scripts/preview.ts start` (Claude runs it from a SessionStart hook; other agents run it first thing), so it has compiled by the time the user previews. It leaves the hub on localhost:3000 alone; Preview finds the server and only switches to it. Run again while the server runs, it has it compile the latest edits; Claude's Stop hook and `bun run check` do that at the end of each turn.

# Testing

While iterating, the user previews your work between turns, so a turn ends as soon as the change is ready to look at. End each turn that changed code with `bun run check` (about 10 s): it has the dev server compile your edits, lints the changed files, typechecks, and lists the spec lines that mention text you removed or changed (labels, names, `data-*` attributes). Fix what it reports; where a listed spec asserts on something you changed on purpose, update the spec, without running it. Don't run specs, the full `bun run lint` or `bun run typecheck` while iterating.

Before landing (see Landing), run `bun run lint`, `bun run typecheck`, and the specs for what the branch changed: `bun run test tests/explorer.spec.ts -g "<test name>"`. Grep `tests/` for the text, roles or `data-*` attributes you touched to find them. `bun run test` runs the Playwright specs against a production build. Each worktree has its own port, database and build, so worktrees never block each other.

- `explorer.spec.ts`: list, map, filters, search, sort, place, sidebar and mobile drawer
- `panels.spec.ts`: project panels, headers and actions, login prompt, account panel, Forslag
- `accounts.spec.ts`: sign-in, onboarding, usernames, profiles, account settings, authorization
- `discussion.spec.ts`: comments, replies, votes, sorting, project updates
- `saved.spec.ts`: read state, unread marks, saving, Lagret
- `suggestions.spec.ts`: suggestions and moderation, Ettersyn
- `history.spec.ts`: project revisions, and budget and year drift
- `uploads.spec.ts`: photo uploads
- `osm-candidates.spec.ts`: OpenStreetMap candidates
- `osm-snap.spec.ts`: snapping drawings to OpenStreetMap (network partly without a browser)
- `transit.spec.ts`: the transit layer's network build (no browser), its switch and a station's departures
- `diff.spec.ts`: suggestion diff (no browser)
- `raw-input.spec.ts`: reading pasted research into the project form (no browser)
- `categories.spec.ts`: the category tree and retired names (no browser)
- `share.spec.ts`: link previews (titles, Open Graph and Twitter tags, preview images), the 404 for a missing project, sitemap and robots
- `project-checks.spec.ts`: Ettersyn's checks and silences (no browser)
- `agents.spec.ts`: readable project addresses, structured data, Markdown pages, `llms.txt`, place and category pages, the MCP server (no browser)

Before landing, run the full suite instead, in the background, when the branch touches shared ground (or when asked): `explorer.tsx`, panels and drawers, `app/layout.tsx`, global CSS, auth, the schema or migrations, `scripts/seed-data.ts`, or the test setup (`playwright.config.ts`, `tests/support.ts`, `scripts/test-db.ts`). If an unrelated spec fails, rerun it alone; if it then passes, it's flaky. Mention it, don't fix it here.

Writing specs:

- They run with reduced motion. A spec about motion starts with `await page.emulateMedia({ reducedMotion: "no-preference" })`.
- No traces by default; rerun with `--trace on` to get one. `TEST_SCREENSHOTS=<dir>` saves the screenshots taken with `shot()`.
- Pages are server-rendered, so a click can land before hydration. Never fix that with retries or timeouts: register listeners in a layout effect, or wait for a visible ready sign. Check a flake fix with `--repeat-each 60 --workers 12`.

# Screenshots

Headless Chromium on Linux hints fonts to the pixel grid, which wrecks the type's spacing. When you take screenshots with your own Playwright script, launch Chromium with `args: ["--font-render-hinting=none"]` (the spec config already does) and use `deviceScaleFactor: 2` for anything shown to the user. Wait for `document.fonts.ready` before the shot.

# Development data

`local.db` holds a copy of production's projects plus fictional updates and comments (`bun run db:sample`, rerun with `--if-stale` and migrations by `bun dev` and Preview). When a change needs projects of a particular kind to try out (a long title, no photo, a line, many updates, a deep thread), write a `local-samples/<name>.ts` in your worktree using `localProject()` from `scripts/local-samples.ts`, with ids starting `local-`, and run `bun run db:sample`. The folder is gitignored and only reaches your worktree's database; delete the file and rerun to remove its rows. Specs use `scripts/seed-data.ts`, not this.

# Landing

Land only when asked. Otherwise stop after `bun run check` and leave the work uncommitted.

To land: run the pre-landing checks (see Testing) and fix what fails, commit, then run `scripts/land.sh` from your worktree. It rebases on the target branch, queues behind other agents, reruns lint and typecheck if the target moved, and pushes to it. The target is `main`, unless the worktree has a `.land-branch` file: a long-lived branch (such as `industrial-redesign`) commits one naming itself, so branches made from it land back on it. Never push anything yourself, never merge main into your branch, and never add, edit or remove `.land-branch` unless asked.

On exit 1, follow its last lines and rerun. For conflicts: resolve, `git add`, `GIT_EDITOR=true git rebase --continue`, rerun.

On exit 0:

1. Settle your T3 thread with `t3_thread_organize` (`action: "settle"`), if available.
2. Remove your worktree and branch (last, since it deletes your working directory): `branch=$(git branch --show-current); wt=$(git rev-parse --show-toplevel); main=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)"); bun scripts/preview.ts stop; git -C "$main" worktree remove "$wt" && git -C "$main" branch -D "$branch"`

# Reporting

Report what changed and what you found, not the process. Don't cite or quote these rules to the user. Keep environment, Git, test and landing details to one line at most, e.g. "Lint, typecheck and explorer specs pass." After landing, reply with just the landed SHA and any flaky spec.

# Design

Follow `docs/design.md` for overlays, type, sizing and states; reuse the classes in `app/lib/ui.ts`.
