import "server-only";
import { databaseConfig } from "../db/config";
import { previewBuild } from "./preview-build";

/**
 * Development only: the dev server, or a worktree's preview build
 * (preview-build.ts), against a local SQLite file. Builds inline NODE_ENV
 * as production and the preview flag as unset unless they are one
 * (vite.config.mts), so in production's builds this is constant false and
 * the dev sign-in can't be reached, whatever the environment variables
 * say. Production's database is a local file too, so the file check alone
 * doesn't keep it out there: Fly's machines set FLY_APP_NAME, which turns
 * it off even under a dev server.
 */
export function devLoginEnabled() {
  return (
    (process.env.NODE_ENV === "development" || previewBuild) &&
    !process.env.FLY_APP_NAME &&
    databaseConfig().url.startsWith("file:")
  );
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
