/**
 * Database connection settings: DATABASE_URL (production's is a file on
 * its own disk, set in the Dockerfile) and, for a hosted libSQL database,
 * DATABASE_AUTH_TOKEN. Development falls back to local.db.
 */
export function databaseConfig() {
  const url =
    process.env.DATABASE_URL ||
    (process.env.NODE_ENV !== "production" ? "file:./local.db" : "");
  if (!url) throw new Error("DATABASE_URL must be configured in production.");
  return { url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined };
}
