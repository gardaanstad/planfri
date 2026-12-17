import "server-only";
import { databaseConfig } from "../db/config";

/**
 * Development only: `next dev` against a local SQLite file. Next inlines
 * NODE_ENV into production builds, so there this is constant false and the
 * dev sign-in can't be reached, whatever the environment variables say.
 */
export function devLoginEnabled() {
  return (
    process.env.NODE_ENV === "development" &&
    !process.env.VERCEL &&
    databaseConfig().url.startsWith("file:")
  );
}
/**
 * In development, whether a request's Origin is the page's own: a worktree's
 * port on localhost, its name under localhost (`<branch>.localhost:3000`,
 * scripts/preview.ts), or the host it came in on (a phone through Tailscale).
 */
export function devOrigin(origin: string | null | undefined, host: string | null | undefined) {
  if (!origin || !devLoginEnabled()) return false;
  if (/^http:\/\/(([a-z0-9-]+\.)*localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
export const devAccounts = {
  moderator: {
    id: "dev-moderator",
    email: "moderator@dev.planfri.invalid",
    username: "moderator",
    name: "Dev Moderator",
  },
  member: {
    id: "dev-member",
    email: "medlem@dev.planfri.invalid",
    username: "bruker",
    name: "Dev Bruker",
  },
} as const;
export type DevRole = keyof typeof devAccounts;
/** The dev moderator moderates without being listed in MODERATOR_EMAILS. */
export function isDevModerator(email: string) {
  return devLoginEnabled() && email === devAccounts.moderator.email;
}
