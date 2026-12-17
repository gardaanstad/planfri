import "server-only";
import { execFile } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { databaseConfig } from "../db/config";

const run = promisify(execFile);

/**
 * What `bun run db:pull` copies from production (scripts/pull-prod.ts), as a
 * SQLite file: the whole schema, and rows only from these tables, the
 * photos only those everyone sees. Users, sessions, votes, comments and
 * suggestions never leave the server.
 */
export const exportedTables = ["__drizzle_migrations", "project", "upload"];

/**
 * The export, made by the sqlite3 program in a process of its own, so the
 * server's own work goes on meanwhile (its database calls block while
 * they run). Only where the database is a file on this server (the
 * persistent host's); Turso's is pulled from Turso.
 */
export async function exportDatabase(): Promise<Uint8Array | undefined> {
  const { url } = databaseConfig();
  if (!url.startsWith("file:")) return undefined;
  const source = url.slice("file:".length);
  const dir = join(process.env.DATA_DIR || ".", "tmp");
  await mkdir(dir, { recursive: true });
  const file = join(dir, `export-${process.pid}-${Date.now()}.db`);
  try {
    await run("sqlite3", [source, `VACUUM INTO '${file.replaceAll("'", "''")}'`], { timeout: 60_000 });
    const { stdout } = await run("sqlite3", [
      file,
      "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like 'libsql_%'",
    ]);
    const cleared = stdout
      .split("\n")
      .map((name) => name.trim())
      .filter((name) => name && !exportedTables.includes(name));
    const script = [
      "PRAGMA foreign_keys = OFF;",
      ...cleared.map((name) => `DELETE FROM "${name.replaceAll('"', '""')}";`),
      "DELETE FROM upload WHERE public = 0;",
      "PRAGMA journal_mode = DELETE;",
      "VACUUM;",
    ].join("\n");
    await run("sqlite3", [file, script], { timeout: 60_000 });
    return new Uint8Array(await readFile(file));
  } finally {
    await rm(file, { force: true });
  }
}
