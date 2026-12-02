/**
 * Compares two running servers response by response, while the site moves
 * from Next.js to Vite (docs/vite-migration.md): status, the headers that
 * matter, a page's head tags, and the body of anything that isn't a page.
 *
 *   bun scripts/compare-stacks.ts <next origin> <vite origin> [paths…]
 *
 * Without paths it compares a list covering every route, with a project, a
 * place and a category from the first server's sitemap.
 */
export {};

const [a, b, ...given] = process.argv.slice(2);
if (!a || !b) {
  console.error("Usage: bun scripts/compare-stacks.ts <origin A> <origin B> [paths…]");
  process.exit(1);
}

async function defaultPaths() {
  const sitemap = await (await fetch(`${a}/sitemap.xml`)).text();
  const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  const first = (prefix: string) => paths.find((path) => path.startsWith(prefix));
  const project = first("/prosjekt/") ?? "/prosjekt/x";
  return [
    "/",
    "/forslag",
    project,
    `${project}.md`,
    first("/profil/") ?? "/profil/x",
    "/profil/finnes-ikke",
    first("/sted/") ?? "/sted/oslo",
    first("/kategori/") ?? "/kategori/jernbane",
    "/sted/finnes-ikke",
    "/kategori/finnes-ikke",
    "/prosjekt/finnes-ikke",
    "/finnes/ikke",
    "/personvern",
    "/personvern/",
    "/apne-data",
    "/logg-inn",
    "/logg-inn?next=/forslag&error=1",
    "/konto",
    "/velkommen?next=/forslag",
    "/embed",
    "/embed?tema=mork&sted=Oslo",
    `/embed/prosjekt/${project.split("/").pop()}`,
    "/embed/prosjekt/finnes-ikke",
    "/robots.txt",
    "/sitemap.xml",
    "/llms.txt",
    "/llms-full.txt",
    "/api/community",
    "/api/auth/get-session",
    "/api/data/openapi.json",
    "/api/data/prosjekter.csv",
    "/api/data/prosjekter.geojson",
    "/api/profiles/finnes-ikke",
    "/api/finnes-ikke",
    "/delingsbilde",
    "/transit/finnes-ikke",
    "/.well-known/appspecific/com.chrome.devtools.json",
  ];
}

const headerNames = ["content-type", "cache-control", "content-security-policy", "location", "vary", "x-content-type-options"];

function headTags(html: string) {
  const head = html.slice(0, Math.max(0, html.indexOf("</head>")));
  return [...head.matchAll(/<title>[^<]*<\/title>|<meta\b[^>]*>|<link\b[^>]*rel="(?:canonical|alternate)"[^>]*>/g)]
    .map((m) => m[0].replace(/\/>$/, ">").replace(/charSet=/, "charset="))
    .filter((tag) => !tag.includes("next-size-adjust"));
}

async function read(origin: string, path: string, accept?: string) {
  const response = await fetch(origin + path, { redirect: "manual", headers: accept ? { accept } : {} });
  const type = response.headers.get("content-type") ?? "";
  const body = type.startsWith("image/") ? `<${(await response.arrayBuffer()).byteLength} bytes>` : await response.text();
  return {
    status: response.status,
    headers: Object.fromEntries(
      headerNames.map((name) => {
        const value = response.headers.get(name);
        // Next's router varies its pages on headers of its own; compression
        // is the host's (Vercel's, or server/start.ts's).
        if (name !== "vary") return [name, value];
        const kept = (value ?? "").split(",").map((v) => v.trim()).filter((v) => v && v !== "Accept-Encoding" && !/^(rsc|next-router-)/.test(v));
        return [name, kept.join(", ") || null];
      }),
    ),
    html: type.startsWith("text/html"),
    body: body.replaceAll(origin, "<origin>"),
  };
}

let differences = 0;
for (const path of given.length ? given : await defaultPaths()) {
  const [x, y] = await Promise.all([read(a, path), read(b, path)]);
  const problems: string[] = [];
  if (x.status !== y.status) problems.push(`status ${x.status} → ${y.status}`);
  for (const name of x.status >= 300 && x.status < 400 ? ["location"] : headerNames)
    if (x.headers[name] !== y.headers[name]) problems.push(`${name}: ${x.headers[name]} → ${y.headers[name]}`);
  if (x.html && y.html) {
    const [tx, ty] = [headTags(x.body), headTags(y.body)];
    for (const tag of tx) if (!ty.includes(tag)) problems.push(`- ${tag}`);
    for (const tag of ty) if (!tx.includes(tag)) problems.push(`+ ${tag}`);
  } else if (x.status >= 300 && x.status < 400) {
    // A redirect's body is nobody's business.
  } else if (x.body !== y.body) {
    const at = [...x.body].findIndex((c, i) => c !== y.body[i]);
    problems.push(`body differs at ${at}: ${JSON.stringify(x.body.slice(at, at + 80))} → ${JSON.stringify(y.body.slice(at, at + 80))}`);
  }
  differences += problems.length ? 1 : 0;
  console.log(`${problems.length ? "✗" : "✓"} ${path}${problems.map((p) => `\n    ${p}`).join("")}`);
}
console.log(differences ? `\n${differences} paths differ.` : "\nNo differences.");
