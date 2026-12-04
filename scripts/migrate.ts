import { loadEnv } from "../server/load-env";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { databaseConfig } from "../app/lib/db/config";
import { repairSlugs } from "../app/lib/db/slugs";
import { migrateTimelines } from "../app/lib/db/timelines";
loadEnv();
const { url, authToken } = databaseConfig();
const client = createClient({ url, authToken, timeout: 5000, concurrency: 1 });
if (url.startsWith("file:")) await client.execute("PRAGMA journal_mode = WAL");
await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
// Then what SQL can't do, each recorded in `data_migration`.
const timelines = await migrateTimelines(client);
if (Object.values(timelines).some(Boolean))
  console.log(
    `Timelines: ${timelines.projects} projects, ${timelines.suggestions} suggestions and ${timelines.silences} silences moved to steps; ${timelines.tidied} rows' old fields dropped.`,
  );
// Slugs are worked out from titles, which SQL can't: see lib/db/slugs.ts.
const slugged = await repairSlugs(drizzle(client));
if (slugged) console.log(`Gave ${slugged} projects a slug.`);
client.close();
console.log("Database migrated.");
