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

/**
 * Downloads what `db:sample` reads from production into ~/planfri-prod.db:
 * the full schema, but rows only from `project`, `developer_logo`, the
 * public photos in `upload`, and `__drizzle_migrations`. Users, sessions, votes, comments
 * and suggestions never leave production: the server makes the copy
 * itself (app/lib/server/export.ts), and this downloads it. The file is
 * written beside the old one and renamed over it, so a failed pull keeps
 * the earlier copy.
 *
 *   bun run db:pull [--background]
 *
 * Reads PROD_EXPORT_URL (`https://www.planfri.no/api/export`) and
 * PROD_EXPORT_TOKEN (the server's EXPORT_TOKEN) from
 * ~/.config/planfri/prod.env. Afterwards it runs
 * `db:sample --worktrees --if-stale`, so every worktree's local.db catches
 * up, running dev servers included.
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

type Config = { exportUrl: string; exportToken: string };

function readConfig(): Config | undefined {
  if (!existsSync(configPath)) return undefined;
  const env: Record<string, string> = {};
  for (const line of readFileSync(configPath, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return env.PROD_EXPORT_URL && env.PROD_EXPORT_TOKEN
    ? { exportUrl: env.PROD_EXPORT_URL, exportToken: env.PROD_EXPORT_TOKEN }
    : undefined;
}

/** The server's own export, downloaded beside the old copy. */
async function download({ exportUrl, exportToken }: Config) {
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
      `PROD_EXPORT_URL=https://www.planfri.no/api/export\nPROD_EXPORT_TOKEN=<the server's EXPORT_TOKEN>`,
  );
  process.exitCode = 1;
} else if (!lock()) {
  console.log("Another pull is running.");
} else {
  try {
    mkdirSync(dirname(target), { recursive: true });
    await download(config);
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
