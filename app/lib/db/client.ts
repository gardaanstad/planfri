import "server-only";
import { createClient, type Client } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { databaseConfig } from "./config";
import * as schema from "./schema";

/**
 * The server's one connection to its database, a SQLite file it owns
 * (docs/hosting.md). Each statement runs to its end before the call
 * returns: a batch is one transaction, kept for what must land together,
 * not to save round trips (a query takes some 0.03 ms).
 *
 * One connection, so an interactive `db.transaction()` would hold it from
 * every other request: write together with `db.batch()` instead.
 */
function connect() {
  const { url, authToken } = databaseConfig();
  const client = createClient({ url, authToken, timeout: 5000, concurrency: 1 });
  if (process.env.PLANFRI_DB_LOG) logStatements(client);
  // A file in WAL mode (migrations set it, as Litestream needs): a commit
  // waits for the log's write, not for the disk to sync it, which took a
  // write from 0.03 ms to 3 ms. A crash of the process loses nothing; of
  // the machine, at most the last commits before it, which Litestream has
  // sent on within a second where it runs (docs/hosting.md). The rest stays
  // as libSQL opens it: foreign keys on, a lock waited for 5 s (`timeout`;
  // Litestream's checkpoints take one briefly). A bigger page cache, memory
  // mapping or temporary tables in memory measured no gain: the whole file
  // sits in the system's cache.
  if (url.startsWith("file:"))
    void client.execute("PRAGMA synchronous = NORMAL").catch((error) => console.error("Setting synchronous failed:", error));
  return drizzle(client, { schema });
}

/** The database's own client, for what drizzle doesn't cover (closing it). */
export function rawClient() {
  return (getDb() as unknown as { $client: Client }).$client;
}

/** Each statement, or batch of them, on stderr (`PLANFRI_DB_LOG=1`). */
function logStatements(client: Client) {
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

// One connection through the dev server's module reloads.
const shared = globalThis as typeof globalThis & {
  planfriDatabase?: ReturnType<typeof connect>;
};
export function getDb() {
  return (shared.planfriDatabase ??= connect());
}
