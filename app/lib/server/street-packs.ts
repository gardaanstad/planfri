import "server-only";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { StreetPackFile } from "../street-pack-file";
import { tileNumber } from "../street-tiles";

/**
 * All of Norway's streets from one file on the server's disk
 * (street-pack-file.ts), made from Geofabrik's extract of OpenStreetMap by
 * scripts/streets.ts: at `STREETS_FILE`, else in `DATA_DIR`, else where the
 * script leaves it for every checkout on a machine. Without one, streets.ts
 * reads OpenStreetMap itself.
 */
const place = () =>
  process.env.STREETS_FILE || (process.env.DATA_DIR ? join(process.env.DATA_DIR, "streets.pack") : join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "planfri", "streets", "norway.pack"));

/** How often the file's looked at for one that's taken its place. */
const lookAgain = 60_000;
let held: { pack: StreetPackFile | undefined; made: number } | undefined;
let lookedAt = -Infinity;
let looking: Promise<void> | undefined;

async function look() {
  const path = place();
  const made = await stat(path).then(
    ({ mtimeMs }) => mtimeMs,
    () => 0,
  );
  if (held?.made === made) return;
  let pack: StreetPackFile | undefined;
  if (made)
    try {
      pack = await StreetPackFile.open(path);
      console.log(`Streets of ${pack.read.toISOString().slice(0, 10)}: ${pack.tiles} tiles in ${path}.`);
    } catch (error) {
      console.error("The file of streets can't be read:", error instanceof Error ? error.message : error);
    }
  const before = held?.pack;
  held = { pack, made };
  // Tiles being read from it finish first.
  if (before) setTimeout(() => void before.close().catch(() => {}), 10_000);
}
async function packNow() {
  if (process.env.STREET_LANES === "off") return undefined;
  if (Date.now() - lookedAt > lookAgain) {
    looking ??= look().finally(() => {
      lookedAt = Date.now();
      looking = undefined;
    });
    // Only the first waits: after that the file held serves while it's looked at.
    if (!held) await looking;
  }
  return held?.pack;
}

/** A tile from the file, Brotli-compressed (`bytes` none where nothing lies in it); undefined where there's no file. */
export async function filedTile(x: number, y: number) {
  const pack = await packNow();
  return pack && { bytes: await pack.tile(tileNumber(x, y)), read: pack.read };
}

/**
 * Keeps the file on the server's disk as new as the one in object storage:
 * the bucket Litestream sends the database to, by the same credentials
 * (deploy/litestream.yml), where `STREETS_KEY` names it there. Looked for as
 * the server starts and a few times a day, written beside the old and put
 * in its place once it's whole.
 */
export function keepStreets() {
  const { STREETS_KEY: key, LITESTREAM_BUCKET: bucket, LITESTREAM_ENDPOINT: endpoint, LITESTREAM_ACCESS_KEY_ID: accessKeyId, LITESTREAM_SECRET_ACCESS_KEY: secretAccessKey } = process.env;
  if (!key || !bucket || !endpoint || typeof Bun === "undefined") return () => {};
  const path = place();
  const fetchNewer = async () => {
    const file = new Bun.S3Client({ bucket, endpoint, accessKeyId, secretAccessKey }).file(key);
    const { etag } = await file.stat();
    if (etag === (await readFile(`${path}.etag`, "utf8").catch(() => "")) && (await stat(path).catch(() => null))) return;
    await mkdir(dirname(path), { recursive: true });
    const next = `${path}.next`;
    try {
      await Bun.write(next, new Response(file.stream()));
      await (await StreetPackFile.open(next)).close();
      await rename(next, path);
      await writeFile(`${path}.etag`, etag);
      lookedAt = -Infinity;
    } finally {
      await rm(next, { force: true });
    }
  };
  const run = () => void fetchNewer().catch((error: unknown) => console.error("Newer streets not fetched:", error instanceof Error ? error.message : error));
  run();
  const timer = setInterval(run, 6 * 3600_000);
  return () => clearInterval(timer);
}
