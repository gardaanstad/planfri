/**
 * The `.env` files, read as Next.js read them: the first file to set a
 * variable wins, and the environment wins over every file. `mode` is
 * `production` unless NODE_ENV says `development` or `test`; tests skip
 * `.env.local`.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

export function loadEnv(dir = process.cwd(), mode = process.env.NODE_ENV) {
  const name = mode === "development" || mode === "test" ? mode : "production";
  const files = [`.env.${name}.local`, ...(name === "test" ? [] : [".env.local"]), `.env.${name}`, ".env"];
  for (const file of files) if (existsSync(join(dir, file))) process.loadEnvFile(join(dir, file));
}
