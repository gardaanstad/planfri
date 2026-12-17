/**
 * Cloudflare's configuration as code (scripts/cloudflare-rules.ts), and the
 * checks to run once it serves the site (docs/hosting.md).
 *
 *   bun scripts/cloudflare.ts              prints what `apply` would send
 *   bun scripts/cloudflare.ts apply        sends it (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ZONE_ID)
 *   bun scripts/cloudflare.ts check <url>  checks a site behind it: https://www.planfri.no,
 *                                          or scripts/prodlike.ts's edge
 *
 * `apply` replaces the zone's cache rules and redirect rules with these
 * (each phase's entrypoint ruleset, whole) and sets the zone settings
 * listed; it never touches DNS. Its token needs Zone Settings, Cache Rules
 * and Single Redirect, all Edit, for this zone alone. The server's own
 * token (CLOUDFLARE_API_TOKEN on the host) needs Cache Purge alone.
 */
import { cacheRules, redirectRules, zoneSettings } from "./cloudflare-rules";
import { sessionTokenCookie } from "../app/lib/shared-page";
import tilesIndex from "../app/components/basemap/tiles.json";

const api = process.env.CLOUDFLARE_API_URL || "https://api.cloudflare.com/client/v4";
const [command = "plan", target] = process.argv.slice(2);

const strip = ({ description, expression, action, action_parameters }: Record<string, unknown>) => ({
  description,
  expression,
  action,
  action_parameters,
  enabled: true,
});

const plan = [
  {
    method: "PUT",
    path: "rulesets/phases/http_request_cache_settings/entrypoint",
    body: { rules: cacheRules.map(strip) },
  },
  {
    method: "PUT",
    path: "rulesets/phases/http_request_dynamic_redirect/entrypoint",
    body: { rules: redirectRules.map(strip) },
  },
  ...Object.entries(zoneSettings).map(([id, value]) => ({ method: "PATCH", path: `settings/${id}`, body: { value } })),
];

async function apply() {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const zone = process.env.CLOUDFLARE_ZONE_ID;
  if (!token || !zone) {
    console.error("Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID.");
    process.exit(1);
  }
  let failed = 0;
  for (const step of plan) {
    const response = await fetch(`${api}/zones/${zone}/${step.path}`, {
      method: step.method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(step.body),
    });
    const result = (await response.json().catch(() => ({}))) as { success?: boolean; errors?: { message: string }[] };
    const ok = response.ok && result.success !== false;
    if (!ok) failed++;
    console.log(`${ok ? "✓" : "✗"} ${step.method} ${step.path}${ok ? "" : `: ${response.status} ${result.errors?.map((e) => e.message).join("; ")}`}`);
  }
  process.exit(failed ? 1 : 0);
}

const phone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const desktop = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

/**
 * What should hold once the site is behind the CDN, each checked by asking
 * twice where a first answer fills the cache.
 */
async function check(site: string) {
  let failures = 0;
  const get = (path: string, headers: Record<string, string> = {}) =>
    fetch(new URL(path, site), { headers: { "user-agent": desktop, ...headers }, redirect: "manual" });
  const twice = async (path: string, headers?: Record<string, string>) => {
    await (await get(path, headers)).arrayBuffer();
    return get(path, headers);
  };
  const expect = (label: string, ok: boolean, detail: string) => {
    if (!ok) failures++;
    console.log(`${ok ? "✓" : "✗"} ${label}${detail ? `  (${detail})` : ""}`);
  };
  const status = (response: Response) => response.headers.get("cf-cache-status") ?? "no cf-cache-status";

  const home = await twice("/");
  const html = await home.text();
  expect("the map's page is kept for visitors without cookies", status(home) === "HIT", status(home));
  expect("it says it's the page everyone shares", html.includes("data-shared"), "");
  expect("Cache-Tag doesn't reach the browser", !home.headers.has("cache-tag"), "");

  const phonePage = await twice("/", { "user-agent": phone });
  const phoneHtml = await phonePage.text();
  expect("phones get their own copy", status(phonePage) === "HIT" && phoneHtml !== html, status(phonePage));

  // A member's browser, as the rule tells it: by the session cookie's name.
  const member = { cookie: `${sessionTokenCookie}=x` };
  // A session's cookie, by either of its names: the rule goes by the name,
  // whatever the value.
  for (const name of [sessionTokenCookie, `__Secure-${sessionTokenCookie}`]) {
    const member = await get("/", { cookie: `${name}=x` });
    expect(`a member's browser goes past the cache (${name})`, ["BYPASS", "DYNAMIC"].includes(status(member)), status(member));
  }
  const theme = await get("/", { cookie: "planfri-theme=dark" });
  expect("a chosen theme goes past the cache", ["BYPASS", "DYNAMIC"].includes(status(theme)), status(theme));

  const project = html.match(/href="(\/prosjekt\/[^"?#]+)"/)?.[1];
  if (project) {
    const markdown = await get(project, { accept: "text/markdown" });
    const body = await markdown.text();
    expect("Markdown by Accept goes past the cache", ["BYPASS", "DYNAMIC"].includes(status(markdown)), status(markdown));
    expect("and is Markdown", !body.trimStart().startsWith("<"), markdown.headers.get("content-type") ?? "");
    const page = await twice(project);
    expect("a project's page is kept, as HTML", status(page) === "HIT" && (await page.text()).trimStart().startsWith("<"), status(page));
  } else expect("the map's page links a project", false, "none found");

  const list = html.match(/\/api\/projects\?v=[\w-]+/)?.[0];
  if (list) {
    const response = await twice(list);
    expect("the projects' list by its hash is kept", status(response) === "HIT", status(response));
    expect("for good", /immutable/.test(response.headers.get("cache-control") ?? ""), response.headers.get("cache-control") ?? "");
    const forMember = await get(list, member);
    expect("and given to members from the cache", status(forMember) === "HIT", status(forMember));
  } else expect("the page names the projects' list", false, "none found");

  const asset = html.match(/\/assets\/[\w.-]+\.js/)?.[0];
  if (asset) {
    const response = await twice(asset);
    expect("built files are kept", status(response) === "HIT", status(response));
    expect("for good", /immutable/.test(response.headers.get("cache-control") ?? ""), response.headers.get("cache-control") ?? "");
    const forMember = await get(asset, member);
    expect("and given to members from the cache", status(forMember) === "HIT", status(forMember));
  }
  // The base map's own tiles, as app/components/basemap/tiles.json names them.
  const { version, ranges } = tilesIndex as { version: string; ranges: Record<string, number[]> };
  const [zoom, [x, , y]] = Object.entries(ranges)[0];
  {
    const response = await twice(`/basemap/${version}/${zoom}/${x}/${y}.pbf.gz`);
    expect("the base map's tiles are kept", status(response) === "HIT", status(response));
    expect("for good", /immutable/.test(response.headers.get("cache-control") ?? ""), response.headers.get("cache-control") ?? "");
  }
  // The map's own renderer's overview, as the build names it (scripts/bake/build.ts):
  // none there means the image's bake failed and the map draws with MapLibre alone.
  const baked = html.match(/\/assets\/baked-[0-9a-f]+\//)?.[0];
  expect("the map draws its own overview", Boolean(baked), baked ?? "the page names no bake");
  if (baked) {
    const manifest = await twice(`${baked}manifest.json`);
    const tile = ((await manifest.json()) as { tiles: string[] }).tiles.at(-1);
    const response = await twice(`${baked}tiles/${tile}.pft`);
    expect("its tiles are kept", status(manifest) === "HIT" && status(response) === "HIT", `${status(manifest)}, ${status(response)}`);
    expect("for good", /immutable/.test(response.headers.get("cache-control") ?? ""), response.headers.get("cache-control") ?? "");
    const forMember = await get(`${baked}tiles/${tile}.pft`, member);
    expect("and given to members from the cache", status(forMember) === "HIT", status(forMember));
  }

  const community = await get("/api/community?list");
  expect("the community's read isn't kept", status(community) !== "HIT", status(community));
  const ownCommunity = await get("/api/community?list", member);
  expect("nor a member's, which goes past the cache", ["BYPASS", "DYNAMIC"].includes(status(ownCommunity)), status(ownCommunity));
  const health = await get("/healthz");
  expect("the server is healthy", health.ok && (await health.text()) === "ok", String(health.status));

  if (new URL(site).hostname === "www.planfri.no") {
    const apex = await fetch("https://planfri.no/prosjekt/x?y=1", { redirect: "manual" });
    expect(
      "the bare domain goes to www at the edge",
      apex.status === 308 && apex.headers.get("location") === "https://www.planfri.no/prosjekt/x?y=1",
      `${apex.status} ${apex.headers.get("location")}`,
    );
  }
  console.log(failures ? `\n${failures} failed.` : "\nAll good.");
  process.exit(failures ? 1 : 0);
}

if (command === "apply") await apply();
else if (command === "check") {
  if (!target) {
    console.error("bun scripts/cloudflare.ts check <url>");
    process.exit(1);
  }
  await check(target);
} else {
  for (const step of plan) console.log(`${step.method} /zones/:zone/${step.path}\n${JSON.stringify(step.body, null, 2)}\n`);
}
