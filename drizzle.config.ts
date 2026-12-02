import { loadEnv } from "./server/load-env";
import { defineConfig } from "drizzle-kit";
import { databaseConfig } from "./app/lib/db/config";
loadEnv();
export default defineConfig({
  schema: "./app/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "turso",
  dbCredentials: databaseConfig(),
});
