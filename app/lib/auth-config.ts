import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./db/schema";

// Separate factory also lets integration tests use an isolated database.
export function createAppAuth(
  db: LibSQLDatabase<typeof schema>,
  config: {
    secret: string;
    baseURL: string;
    googleClientId?: string;
    googleClientSecret?: string;
    /** An account has been deleted, its comments, votes and saves with it. */
    onDeleted?: () => void;
  },
) {
  return betterAuth({
    appName: "Planfri",
    onAPIError: { errorURL: "/logg-inn" },
    baseURL: config.baseURL,
    secret: config.secret,
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema,
      transaction: true,
    }),
    socialProviders:
      config.googleClientId && config.googleClientSecret
        ? {
            google: {
              clientId: config.googleClientId,
              clientSecret: config.googleClientSecret,
              accessType: "online",
            },
          }
        : {},
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      freshAge: 60 * 10,
      // The session and its user, kept for five minutes in a signed cookie
      // that the session's reads take instead of the database: a page, the
      // client's check once a page is idle. Writes read the database
      // (`requireUser`), so a session ended elsewhere can't act, though its
      // pages may show it signed in for up to five minutes more; routes that
      // change the account's own fields drop the cookie
      // (`forgetCachedSession`).
      cookieCache: { enabled: true, maxAge: 60 * 5 },
    },
    user: {
      additionalFields: {
        username: { type: "string", required: false, input: false },
        bio: {
          type: "string",
          required: false,
          defaultValue: "",
          input: false,
        },
        location: {
          type: "string",
          required: false,
          defaultValue: "",
          input: false,
        },
      },
      deleteUser: { enabled: true, afterDelete: async () => config.onDeleted?.() },
    },
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      // Reading the session isn't limited: the client asks after every page
      // load and on returning to the tab, and the limiter's count is a read
      // and a write on every request. Signing in and its callback keep
      // their limits. (Without a forwarded client IP every request shares
      // one bucket per path, which parallel specs would also run past.)
      customRules: { "/get-session": false },
    },
    advanced: {
      // The session and its user in one query, through the schema's
      // relations, instead of one after the other.
      database: { joins: true },
      // Whose the limits above are: through Cloudflare, the reader's address
      // stands alone in its own header, where `X-Forwarded-For` lists every
      // proxy too, and Better Auth, which won't pick from a list, would
      // count everyone as one.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] },
    },
    disabledPaths: ["/update-user", "/link-social", "/unlink-account"],
  });
}
