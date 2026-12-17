import "server-only";
import { createClient, type Client } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { databaseConfig } from "./config";
import * as schema from "./schema";

function connect() {
  const { url, authToken } = databaseConfig();
  const client = createClient({
    url,
    authToken,
    timeout: 5000,
    concurrency: url.startsWith("file:") ? 1 : 20,
  });
  if (process.env.PLANFRI_DB_LOG) logRoundTrips(client);
  // A file in WAL mode (migrations set it): a commit waits for the log's
  // write, not for the disk to sync it, which took a write from 0.03 ms to
  // 3 ms. A crash of the process loses nothing; of the machine, at most
  // the last commits before it, which Litestream has sent on within a
  // second where it runs (docs/hosting.md). The one connection keeps it.
  if (url.startsWith("file:")) void client.execute("PRAGMA synchronous = NORMAL").catch(() => {});
  return drizzle(client, { schema });
}

/** The database's own client, for what drizzle doesn't cover (a backup, closing it). */
export function rawClient() {
  return (getDb() as unknown as { $client: Client }).$client;
}

/**
 * Each round trip to the database on stderr (`PLANFRI_DB_LOG=1`): a
 * statement, or a batch of them, as Turso would be asked.
 */
function logRoundTrips(client: Client) {
  for (const method of ["execute", "batch", "executeMultiple", "transaction"] as const) {
    const original = client[method].bind(client) as (...args: unknown[]) => Promise<unknown>;
    (client as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
      const [first] = args;
      const sql = (statement: unknown) =>
        String(typeof statement === "string" ? statement : (statement as { sql?: string })?.sql).slice(0, 80);
      const what = Array.isArray(first) ? `${first.length}: ${first.map(sql).join(" | ")}` : sql(first);
      console.error(`[db] ${method} ${what}`);
      return original(...args);
    };
  }
}
// Reuse the local connection through Next.js development reloads.
const shared = globalThis as typeof globalThis & {
  planfriDatabase?: ReturnType<typeof connect>;
};
export function getDb() {
  return (shared.planfriDatabase ??= connect());
}
