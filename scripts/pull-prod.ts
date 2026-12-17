import { spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient, type InValue } from "@libsql/client";

/**
 * Downloads what `db:sample` reads from production into ~/planfri-prod.db:
 * the full schema, but rows only from `project`, the public photos in
 * `upload`, and `__drizzle_migrations`. Users, sessions, votes, comments
 * and suggestions never leave production. The file is written beside the
 * old one and renamed over it, so a failed pull keeps the earlier copy.
 *
 *   bun run db:pull [--background]
 *
 * Reads PROD_DATABASE_URL and a read-only PROD_DATABASE_AUTH_TOKEN from
 * ~/.config/planfri/prod.env (`turso db tokens create <db> --read-only`).
 * Once production's database is a file on its own server (docs/hosting.md),
 * PROD_EXPORT_URL (`https://www.planfri.no/api/export`) and
 * PROD_EXPORT_TOKEN (its EXPORT_TOKEN) there instead: the server makes the
 * same copy itself (app/lib/server/export.ts), and this downloads it.
 * Afterwards it runs `db:sample --worktrees --if-stale`, so every
 * worktree's local.db catches up, running dev servers included.
 *
 * `--background`, run by `bun dev` and Preview, returns at once: when the
 * copy is older than 12 hours and no other pull runs, it pulls in a
 * detached process logging to ~/planfri-prod.log. Without the config file
 * it does nothing.
 */
const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const configPath = join(homedir(), ".config", "planfri", "prod.env");
const target = join(homedir(), "planfri-prod.db");
const lockPath = `${target}.lock`;
const logPath = join(homedir(), "planfri-prod.log");
const maxAge = 12 * 60 * 60 * 1000;
/** Tables whose rows are copied; the rest only get their schema. */
const copied = ["__drizzle_migrations", "project", "upload"];

type Config = { exportUrl: string; exportToken: string } | { exportUrl?: undefined; url: string; authToken: string };

function readConfig(): Config | undefined {
  if (!existsSync(configPath)) return undefined;
  const env: Record<string, string> = {};
  for (const line of readFileSync(configPath, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  if (env.PROD_EXPORT_URL && env.PROD_EXPORT_TOKEN)
    return { exportUrl: env.PROD_EXPORT_URL, exportToken: env.PROD_EXPORT_TOKEN };
  const url = env.PROD_DATABASE_URL;
  const authToken = env.PROD_DATABASE_AUTH_TOKEN;
  return url && authToken ? { url, authToken } : undefined;
}

/** The server's own export, downloaded beside the old copy. */
async function download({ exportUrl, exportToken }: { exportUrl: string; exportToken: string }) {
  const partial = `${target}.partial`;
  rmSync(partial, { force: true });
  const response = await fetch(exportUrl, {
    headers: { Authorization: `Bearer ${exportToken}` },
    signal: AbortSignal.timeout(5 * 60_000),
  });
  if (!response.ok) throw new Error(`${exportUrl} answered ${response.status}`);
  await Bun.write(partial, response);
  renameSync(partial, target);
  console.log(`Wrote ${target} from ${exportUrl}`);
}

const age = () => (existsSync(target) ? Date.now() - statSync(target).mtimeMs : Infinity);

/** Whether a pull started in the last 10 minutes holds the lock. */
const locked = () =>
  existsSync(lockPath) && Date.now() - statSync(lockPath).mtimeMs < 10 * 60 * 1000;

function lock() {
  if (locked()) return false;
  rmSync(lockPath, { force: true });
  try {
    closeSync(openSync(lockPath, "wx"));
    return true;
  } catch {
    return false;
  }
}

async function pull(config: { url: string; authToken: string }) {
  const remote = createClient(config);
  const partial = `${target}.partial`;
  rmSync(partial, { force: true });
  const local = createClient({ url: `file:${partial}` });
  try {
    const schema = await remote.execute(
      `select type, name, sql from sqlite_master
       where sql is not null and name not like 'sqlite_%' and name not like 'libsql_%'
       order by case type when 'table' then 0 else 1 end`,
    );
    await local.execute("PRAGMA foreign_keys = OFF");
    for (const row of schema.rows) await local.execute(String(row.sql));
    const tables = new Set(schema.rows.filter((row) => row.type === "table").map((row) => String(row.name)));
    for (const table of copied) {
      if (!tables.has(table)) continue;
      const filter = table === "upload" ? "where public = 1" : "";
      // Paged by rowid, small for photos, so no single response gets large.
      const page = table === "upload" ? 20 : 500;
      let last = 0;
      let count = 0;
      for (;;) {
        const { rows, columns } = await remote.execute({
          sql: `select rowid as __rowid, * from "${table}" ${filter ? `${filter} and` : "where"} rowid > ? order by rowid limit ${page}`,
          args: [last],
        });
        if (!rows.length) break;
        const names = columns.filter((name) => name !== "__rowid");
        const insert = `insert into "${table}" (${names.map((n) => `"${n}"`).join(", ")}) values (${names.map(() => "?").join(", ")})`;
        await local.batch(
          rows.map((row) => ({
            sql: insert,
            args: names.map((name) => row[name] as InValue),
          })),
          "write",
        );
        last = Number(rows.at(-1)!.__rowid);
        count += rows.length;
        if (rows.length < page) break;
      }
      console.log(`Copied ${count} rows from ${table}`);
    }
  } finally {
    remote.close();
    local.close();
  }
  renameSync(partial, target);
  console.log(`Wrote ${target}`);
}

const config = readConfig();
if (process.argv.includes("--background")) {
  if (config && age() > maxAge && !locked()) {
    const out = openSync(logPath, "w");
    spawn(process.execPath, [fileURLToPath(import.meta.url)], {
      cwd: here,
      detached: true,
      stdio: ["ignore", out, out],
    }).unref();
    console.log(`Downloading a fresh copy of production in the background; see ${logPath}.`);
  }
} else if (!config) {
  console.error(
    `No production credentials. Create ${configPath} with\n` +
      `PROD_DATABASE_URL=libsql://...\nPROD_DATABASE_AUTH_TOKEN=<turso db tokens create <db> --read-only>\n` +
      `or, once production runs on its own server (docs/hosting.md),\n` +
      `PROD_EXPORT_URL=https://www.planfri.no/api/export\nPROD_EXPORT_TOKEN=<its EXPORT_TOKEN>`,
  );
  process.exitCode = 1;
} else if (!lock()) {
  console.log("Another pull is running.");
} else {
  try {
    mkdirSync(dirname(target), { recursive: true });
    await (config.exportUrl !== undefined ? download(config) : pull(config));
    spawnSync("bun", [join(here, "scripts", "sample.ts"), "--worktrees", "--if-stale"], {
      cwd: here,
      stdio: "inherit",
    });
  } catch (error) {
    console.error(`Pull failed, keeping the earlier copy: ${(error as Error).message}`);
    process.exitCode = 1;
  } finally {
    rmSync(lockPath, { force: true });
    rmSync(`${target}.partial`, { force: true });
  }
}
