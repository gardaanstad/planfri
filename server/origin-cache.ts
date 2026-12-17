/**
 * What a persistent server keeps on its own disk (docs/hosting.md), where
 * the CDN in front keeps a copy per location and a restart would otherwise
 * draw it again:
 *
 * - `diskCache`: responses that cost hundreds of milliseconds to make and
 *   never change once named (share images by version, photos resized),
 *   kept by their address. A project saved draws its share image at once
 *   (server/start.ts), so the first link preview doesn't wait for it.
 * - `archiveAssets`: every build's own files, kept two weeks after a deploy,
 *   so a page made before it (in a browser's tab, or the CDN's stale copy)
 *   still finds the chunks it names when it loads them later.
 */
import { createHash } from "node:crypto";
import { cpSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MiddlewareHandler } from "hono";

type Stored = { status: number; headers: [string, string][] };

/** Whether a response may be kept for good: a 200 its own headers say never changes. */
function keepable(response: Response) {
  const control = response.headers.get("cache-control") ?? "";
  return response.status === 200 && !response.headers.has("set-cookie") && /immutable|max-age=(\d{7,})/.test(control);
}

/**
 * Keeps GET responses to the addresses `kept` takes on disk, once their
 * headers say they never change; answers from there after. Up to `limit`
 * bytes: the least recently used go first, checked as it starts and every
 * hundred writes.
 */
export function diskCache(dir: string, kept: (url: URL) => boolean, limit = 512 * 1024 * 1024): MiddlewareHandler {
  let writes = 0;
  const ready = mkdir(dir, { recursive: true }).then(() => prune(dir, limit));
  return async (c, next) => {
    const url = new URL(c.req.url);
    if (c.req.method !== "GET" || !kept(url)) return next();
    await ready;
    const key = createHash("sha256").update(url.pathname + url.search).digest("hex");
    const file = join(dir, key);
    try {
      const [meta, body] = await Promise.all([readFile(`${file}.json`, "utf8"), readFile(file)]);
      const stored = JSON.parse(meta) as Stored;
      // Its use, for pruning by the least recent.
      const now = new Date();
      void utimes(file, now, now).catch(() => {});
      const headers = new Headers(stored.headers);
      headers.set("X-Origin-Cache", "hit");
      return new Response(new Uint8Array(body), { status: stored.status, headers });
    } catch {
      /* Not kept yet. */
    }
    await next();
    const response = c.res;
    if (!keepable(response)) return;
    const body = new Uint8Array(await response.arrayBuffer());
    const stored: Stored = { status: response.status, headers: [...response.headers] };
    // Written beside, then renamed: a reader never finds half a file.
    const temp = `${file}.${process.pid}.${Date.now()}`;
    void writeFile(temp, body)
      .then(() => writeFile(`${temp}.json`, JSON.stringify(stored)))
      .then(() => rename(temp, file))
      .then(() => rename(`${temp}.json`, `${file}.json`))
      .then(() => (++writes % 100 === 0 ? prune(dir, limit) : undefined))
      .catch((error) => console.error("Keeping a response failed:", error));
    c.res = new Response(body, response);
  };
}

async function prune(dir: string, limit: number) {
  const names = (await readdir(dir)).filter((name) => /^[0-9a-f]{64}$/.test(name));
  const files = await Promise.all(
    names.map(async (name) => {
      const info = await stat(join(dir, name)).catch(() => undefined);
      return { name, size: info?.size ?? 0, used: info?.mtimeMs ?? 0 };
    }),
  );
  let total = files.reduce((sum, file) => sum + file.size, 0);
  for (const file of files.sort((a, b) => a.used - b.used)) {
    if (total <= limit) break;
    total -= file.size;
    await rm(join(dir, file.name), { force: true });
    await rm(join(dir, `${file.name}.json`), { force: true });
  }
}

/** Two weeks: past the CDN's week of serving a stale page, and most tabs left open. */
const archiveAge = 14 * 24 * 60 * 60 * 1000;

/**
 * Copies this build's files (`client`/assets) into `archive`, keeping
 * earlier builds' for two weeks after they were last a build's own; source
 * maps stay out. A folder there, named by its content as the files are
 * (the baked overview, scripts/bake/build.ts), is kept or dropped whole.
 * Run as the server starts.
 */
export async function archiveAssets(client: string, archive: string) {
  const source = join(client, "assets");
  await mkdir(archive, { recursive: true });
  const entries = (await readdir(source, { withFileTypes: true })).filter((entry) => !entry.name.endsWith(".map"));
  const own = new Set(entries.map((entry) => entry.name));
  const now = new Date();
  let copied = 0;
  for (const entry of entries) {
    const target = join(archive, entry.name);
    // Named by content: one already there is this one.
    if (!(await stat(target).catch(() => undefined))) {
      const part = `${target}.part`;
      if (entry.isDirectory()) {
        await rm(part, { recursive: true, force: true });
        // Node's own copy: its promised one goes file by file, ten times as long.
        cpSync(join(source, entry.name), part, { recursive: true });
      } else await copyFile(join(source, entry.name), part);
      await rename(part, target);
      copied++;
    }
    // Still this build's: its two weeks start again.
    await utimes(target, now, now);
  }
  let removed = 0;
  for (const name of await readdir(archive)) {
    if (own.has(name)) continue;
    const info = await stat(join(archive, name)).catch(() => undefined);
    if (info && now.getTime() - info.mtimeMs > archiveAge) {
      await rm(join(archive, name), { recursive: true, force: true });
      removed++;
    }
  }
  return { copied, removed };
}
