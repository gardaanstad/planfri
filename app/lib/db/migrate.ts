import type { Client } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { repairSlugs } from "./slugs";
import { migrateTimelines } from "./timelines";

/**
 * Brings a database up to the code: the SQL migrations in `folder`, then
 * what SQL can't do, each recorded in `data_migration`. Run by
 * `bun run db:migrate` (scripts/migrate.ts), and by a persistent server
 * as it starts, before it serves (`MIGRATE_ON_START`, server/start.ts).
 * Returns what it did, as lines to log.
 */
export async function migrateDatabase(client: Client, { url, folder = "./drizzle" }: { url: string; folder?: string }) {
  const done: string[] = [];
  if (url.startsWith("file:")) await client.execute("PRAGMA journal_mode = WAL");
  await migrate(drizzle(client), { migrationsFolder: folder });
  const timelines = await migrateTimelines(client);
  if (Object.values(timelines).some(Boolean))
    done.push(
      `Timelines: ${timelines.projects} projects, ${timelines.suggestions} suggestions and ${timelines.silences} silences moved to steps; ${timelines.tidied} rows' old fields dropped.`,
    );
  // Slugs are worked out from titles, which SQL can't: see lib/db/slugs.ts.
  const slugged = await repairSlugs(drizzle(client));
  if (slugged) done.push(`Gave ${slugged} projects a slug.`);
  return done;
}
