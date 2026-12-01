import { loadEnvConfig } from "@next/env";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { databaseConfig } from "../app/lib/db/config";
import { repairSlugs } from "../app/lib/db/slugs";
loadEnvConfig(process.cwd());
const { url, authToken } = databaseConfig();
const client = createClient({ url, authToken, timeout: 5000, concurrency: 1 });
if (url.startsWith("file:")) await client.execute("PRAGMA journal_mode = WAL");
await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
// Slugs are worked out from titles, which SQL can't: see lib/db/slugs.ts.
const slugged = await repairSlugs(drizzle(client));
if (slugged) console.log(`Gave ${slugged} projects a slug.`);
client.close();
console.log("Database migrated.");
