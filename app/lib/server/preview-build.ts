import "server-only";

/**
 * Whether this server is a worktree's preview build: the production build
 * the preview serves remote devices (scripts/remote-preview.ts), where the
 * dev server's hundreds of modules are too slow over a phone's link. It
 * keeps what the preview is for: the dev sign-in (dev-login.ts), and pages
 * that show what the worktree's dev server writes to the same database (no
 * shared pages kept, server/app.ts).
 *
 * Inlined as the server is built (vite.config.mts): production's builds,
 * which never set PLANFRI_PREVIEW_BUILD, have it constant false, whatever
 * their environment says.
 */
export const previewBuild = process.env.PLANFRI_PREVIEW_BUILD === "1";
