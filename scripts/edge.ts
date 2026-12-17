/**
 * A local stand-in for Cloudflare in front of the server (docs/hosting.md),
 * doing with requests what scripts/cloudflare-rules.ts tells Cloudflare to:
 * past the cache with a member's cookies or for Markdown (but for files that
 * are everyone's, kept for members too); else kept for as
 * long as the server's headers say (`Cloudflare-CDN-Cache-Control` before
 * `Cache-Control`; `stale-while-revalidate` only beside `max-age`, as
 * Cloudflare reads it), pages per device type (`CF-Device-Type` to the
 * server). Answers carry `cf-cache-status` (HIT, MISS, UPDATING, EXPIRED,
 * BYPASS, DYNAMIC) and `age`; `Cache-Tag` goes no further. Purges by tag,
 * prefix, URL or everything come in as Cloudflare's API takes them, at
 * `/client/v4/zones/<zone>/purge_cache`, so the server's own purges
 * (app/lib/server/cdn.ts) reach it with `CLOUDFLARE_API_URL` pointed here.
 *
 *   bun scripts/edge.ts --origin http://127.0.0.1:4800 [--port 4900]
 *
 * scripts/prodlike.ts runs it in front of a production-like server. It is
 * a stand-in for measuring and trying things, not Cloudflare: one cache,
 * no limits on size, no eviction, no request collapsing.
 */
import { bypassRule, cacheRule, deviceRule, deviceType } from "./cloudflare-rules";

type Entry = {
  status: number;
  headers: [string, string][];
  body: Uint8Array<ArrayBuffer>;
  stored: number;
  ttl: number;
  swr: number;
  tags: string[];
  path: string;
};

export type EdgeStats = { hits: number; misses: number; stale: number; bypass: number; dynamic: number; purges: unknown[] };

/** How long a response may be kept and served stale, by Cloudflare's reading of its headers; none if not at all. */
export function edgeLifetime(headers: Headers, status: number): { ttl: number; swr: number } | undefined {
  if (![200, 203, 301, 308, 404, 410].includes(status) || headers.has("set-cookie")) return;
  const control = (headers.get("cloudflare-cdn-cache-control") ?? headers.get("cdn-cache-control") ?? headers.get("cache-control") ?? "")
    .toLowerCase()
    .split(",")
    .map((part) => part.trim());
  if (control.some((part) => ["private", "no-store", "no-cache"].includes(part.split("=")[0]))) return;
  const value = (name: string) => {
    const part = control.find((item) => item.startsWith(`${name}=`));
    return part ? Number(part.slice(name.length + 1)) : undefined;
  };
  const sMaxAge = value("s-maxage");
  // `s-maxage` reads as proxy-revalidate: nothing stale.
  if (sMaxAge !== undefined) return sMaxAge > 0 ? { ttl: sMaxAge, swr: 0 } : undefined;
  const maxAge = value("max-age");
  if (maxAge === undefined) return;
  const swr = value("stale-while-revalidate") ?? 0;
  return maxAge > 0 || swr > 0 ? { ttl: maxAge, swr } : undefined;
}

/** Starts the stand-in; resolves once it listens. */
export function startEdge({ origin, port }: { origin: string; port: number }) {
  const cache = new Map<string, Entry>();
  const updating = new Set<string>();
  const stats: EdgeStats = { hits: 0, misses: 0, stale: 0, bypass: 0, dynamic: 0, purges: [] };

  async function fromOrigin(request: Request, url: URL, device: string | undefined) {
    const headers = new Headers(request.headers);
    headers.delete("host");
    if (device) headers.set("cf-device-type", device);
    headers.set("cf-connecting-ip", "127.0.0.1");
    headers.set("x-forwarded-proto", "https");
    return fetch(new URL(url.pathname + url.search, origin), {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer(),
      redirect: "manual",
      // The server's compression as it came, as Cloudflare passes it on.
      decompress: false,
    } as RequestInit);
  }

  function toClient(status: number, headers: Headers | [string, string][], body: BodyInit | null, cacheStatus: string, age?: number) {
    const out = new Headers(headers);
    out.delete("cache-tag");
    out.delete("cloudflare-cdn-cache-control");
    out.set("cf-cache-status", cacheStatus);
    if (age !== undefined) out.set("age", String(Math.floor(age)));
    return new Response(body, { status, headers: out });
  }

  async function store(key: string, path: string, response: Response) {
    const life = edgeLifetime(response.headers, response.status);
    const body = new Uint8Array(await response.arrayBuffer());
    if (life)
      cache.set(key, {
        status: response.status,
        headers: [...response.headers],
        body,
        stored: Date.now(),
        ...life,
        tags: (response.headers.get("cache-tag") ?? "").split(",").map((tag) => tag.trim()).filter(Boolean),
        path,
      });
    return { body, kept: !!life };
  }

  function purge(body: { tags?: string[]; prefixes?: string[]; files?: (string | { url: string })[]; purge_everything?: boolean; hosts?: string[] }) {
    stats.purges.push({ at: Date.now(), ...body });
    let removed = 0;
    for (const [key, entry] of cache) {
      const files = (body.files ?? []).map((file) => new URL(typeof file === "string" ? file : file.url));
      const gone =
        body.purge_everything ||
        (body.hosts?.length ?? 0) > 0 ||
        body.tags?.some((tag) => entry.tags.includes(tag)) ||
        body.prefixes?.some((prefix) => entry.path.startsWith(prefix.replace(/^[^/]*/, ""))) ||
        files.some((file) => key.includes(`|${file.pathname}${file.search}|`));
      if (gone) {
        cache.delete(key);
        removed++;
      }
    }
    return removed;
  }

  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const purgePath = url.pathname.match(/^\/client\/v4\/zones\/[^/]+\/purge_cache$/);
      if (purgePath && request.method === "POST") {
        const removed = purge(await request.json());
        return Response.json({ success: true, errors: [], messages: [], result: { removed } });
      }
      if (url.pathname === "/__edge/stats") return Response.json({ ...stats, entries: cache.size });

      const facts = {
        path: url.pathname,
        // Without its `?`, as Cloudflare's `http.request.uri.query`.
        query: url.search.slice(1),
        cookie: request.headers.get("cookie") ?? "",
        accept: request.headers.get("accept") ?? "",
        host: url.host,
      };
      const device = deviceRule.test(facts) ? deviceType(request.headers.get("user-agent") ?? "") : undefined;
      const readable = request.method === "GET" || request.method === "HEAD";
      if (bypassRule.test(facts) || !cacheRule.test(facts) || !readable) {
        stats.bypass++;
        const response = await fromOrigin(request, url, device);
        return toClient(response.status, response.headers, response.body, readable ? "BYPASS" : "DYNAMIC");
      }
      const encoding = /\bbr\b/.test(request.headers.get("accept-encoding") ?? "") ? "br" : "other";
      const key = `${encoding}|${url.pathname}${url.search}|${device ?? ""}`;
      const entry = cache.get(key);
      const age = entry ? (Date.now() - entry.stored) / 1000 : 0;
      if (entry && age <= entry.ttl) {
        stats.hits++;
        return toClient(entry.status, entry.headers, request.method === "HEAD" ? null : entry.body, "HIT", age);
      }
      if (entry && age <= entry.ttl + entry.swr) {
        stats.stale++;
        // Served as it is, read again behind it, once.
        if (!updating.has(key)) {
          updating.add(key);
          void fromOrigin(new Request(request.url, { headers: request.headers }), url, device)
            .then((response) => store(key, url.pathname, response))
            .finally(() => updating.delete(key));
        }
        return toClient(entry.status, entry.headers, request.method === "HEAD" ? null : entry.body, "UPDATING", age);
      }
      const response = await fromOrigin(request, url, device);
      const life = edgeLifetime(response.headers, response.status);
      if (!life || request.method === "HEAD") {
        stats.dynamic++;
        return toClient(response.status, response.headers, response.body, "DYNAMIC");
      }
      stats.misses++;
      const { body } = await store(key, url.pathname, response);
      return toClient(response.status, response.headers, body, entry ? "EXPIRED" : "MISS");
    },
  });
  return { server, stats, cache, url: `http://127.0.0.1:${server.port}` };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: string) => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 ? args[at + 1] : fallback;
  };
  const origin = option("origin", "http://127.0.0.1:4800");
  const { url } = startEdge({ origin, port: Number(option("port", "4900")) });
  console.log(`Edge stand-in on ${url} → ${origin}`);
}
