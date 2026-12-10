import { expect } from "@playwright/test";
import sharp from "sharp";
import { seedProjects } from "../scripts/seed-data";
import { shareDescription } from "../app/lib/share";
import {
  pageOf, origin, test } from "./support";

// Link previewers don't run scripts, so they get every tag in the head.
const previewer = { "User-Agent": "facebookexternalhit/1.1" };

function meta(html: string, key: string) {
  const tag = html.match(
    new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`),
  );
  return tag?.[1].replaceAll("&amp;", "&");
}

test("a project's page names it, with its description and preview image", async ({
  request,
}) => {
  const html = await (
    await request.get("/prosjekt/bispevika-sor", { headers: previewer })
  ).text();
  expect(html).toContain("<title>Bispevika sør · Planfri</title>");
  expect(meta(html, "og:title")).toBe("Bispevika sør · Planfri");
  // Its facts first, then the start of its description in whole sentences.
  expect(meta(html, "og:description")).toBe(
    "Under bygging · ferdig 2028. Et nytt stykke by ved fjorden. Bispevika sør knytter Bjørvika sammen med Middelalderparken gjennom nye boliger, levende førsteetasjer og åpne møteplasser.",
  );
  expect(meta(html, "description")).toBe(meta(html, "og:description"));
  expect(meta(html, "og:url")).toBe(`${origin}/prosjekt/bispevika-sor`);
  expect(html).toContain(
    `<link rel="canonical" href="${origin}/prosjekt/bispevika-sor"/>`,
  );
  expect(meta(html, "og:site_name")).toBe("Planfri");
  expect(meta(html, "og:locale")).toBe("nb_NO");
  expect(meta(html, "twitter:card")).toBe("summary_large_image");

  const image = meta(html, "og:image")!;
  expect(image).toMatch(
    new RegExp(`^${origin}/delingsbilde/bispevika-sor\\?v=\\w+$`),
  );
  expect(meta(html, "twitter:image")).toBe(image);
  const response = await request.get(image);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("image/jpeg");
  // The linked version can be kept for good; an edit links a new one.
  expect(response.headers()["cache-control"]).toContain("immutable");
  const { format, width, height } = await sharp(await response.body()).metadata();
  expect({ format, width, height }).toEqual({ format: "jpeg", width: 1200, height: 630 });
});

test("Twitter gets a large card: tags in the head, crawlable, an image it can take", async ({
  request,
}) => {
  const twitterbot = { "User-Agent": "Twitterbot/1.0" };
  const page = await request.get("/prosjekt/bispevika-sor", {
    headers: twitterbot,
    maxRedirects: 0,
  });
  expect(page.status()).toBe(200);
  // In the first HTML's head, not streamed in after the body.
  const head = (await page.text()).split("</head>")[0];
  expect(meta(head, "twitter:card")).toBe("summary_large_image");
  expect(meta(head, "twitter:title")).toBe("Bispevika sør · Planfri");
  expect(meta(head, "twitter:image:alt")).toBe("Bispevika sør");
  expect(meta(head, "og:image:width")).toBe("1200");
  expect(meta(head, "og:image:height")).toBe("630");
  expect(meta(head, "og:image:type")).toBe("image/jpeg");
  // Absolute, on the site's own origin.
  const image = meta(head, "twitter:image")!;
  expect(meta(head, "og:image")).toBe(image);
  expect(new URL(image).origin).toBe(origin);
  expect(new URL(meta(head, "og:url")!).origin).toBe(origin);

  // Nothing in robots.txt keeps it from the page or the image.
  const robots = await (await request.get("/robots.txt")).text();
  const disallowed = [...robots.matchAll(/^Disallow: (.+)$/gm)].map(
    ([, path]) => path.trim(),
  );
  expect(robots).toMatch(/^User-Agent: \*$/m);
  expect(robots).not.toMatch(/Twitterbot/i);
  for (const path of [new URL(image).pathname, "/prosjekt/bispevika-sor"])
    for (const rule of disallowed) expect(path.startsWith(rule)).toBe(false);

  // A plain GET, without cookies or redirects.
  const response = await request.get(image, {
    headers: twitterbot,
    maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^image\/(png|jpeg)$/);
  expect(response.headers()["set-cookie"]).toBeUndefined();
  expect((await response.body()).length).toBeLessThan(5 * 1024 * 1024);
  expect(response.headers()["cache-control"]).toMatch(/max-age=\d{6,}/);
});

test("a project without a photo or description gets a drawn image and a summary", async ({
  request,
}) => {
  const response = await request.get("/delingsbilde/vannforsyning-oslo");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("image/jpeg");
  expect(response.headers()["cache-control"]).not.toContain("immutable");

  const project = seedProjects.find(({ id }) => id === "vannforsyning-oslo")!;
  expect(shareDescription({ ...project, description: "" })).toBe(
    "Under bygging · ferdig 2029. Drikkevann i Holsfjorden – Huseby, Oslo.",
  );
  // A known budget is told as the app tells it; a shelved proposal says so.
  expect(
    shareDescription({ ...project, description: "", budget: 4_200_000_000 }),
  ).toBe("Under bygging · ferdig 2029 · 4,2 mrd. kr. Drikkevann i Holsfjorden – Huseby, Oslo.");
  expect(
    shareDescription({ ...project, description: "", status: "proposed", shelved: true }),
  ).toBe("Lagt på is. Drikkevann i Holsfjorden – Huseby, Oslo.");
  expect(
    shareDescription({ ...project, description: "", status: "completed", year: "2020" }),
  ).toBe("Ferdigstilt 2020. Drikkevann i Holsfjorden – Huseby, Oslo.");
  // One long sentence is cut at a word.
  const long = shareDescription({ ...project, description: "ord ".repeat(80) });
  expect(long.length).toBeLessThanOrEqual(200);
  expect(long).toMatch(/ord…$/);
});

test("other pages have titles and the site's preview", async ({ request }) => {
  const home = await (await request.get("/", { headers: previewer })).text();
  expect(home).toContain("<title>Planfri</title>");
  expect(meta(home, "og:image")).toBe(`${origin}/delingsbilde`);
  const site = await request.get("/delingsbilde");
  expect(site.headers()["content-type"]).toBe("image/jpeg");

  const privacy = await (await request.get("/personvern")).text();
  expect(privacy).toContain("<title>Personvern · Planfri</title>");

});

test("a project that isn't there is a 404, with nothing to preview", async ({
  request,
  page,
}) => {
  const missing = await request.get("/prosjekt/finnes-ikke", {
    headers: previewer,
  });
  expect(missing.status()).toBe(404);
  const html = await missing.text();
  expect(html).toContain("<title>Fant ikke siden · Planfri</title>");
  expect(html).not.toMatch(/<meta (property|name)="(og|twitter):/);
  expect((await request.get("/delingsbilde/finnes-ikke")).status()).toBe(404);

  // The not-found page alone, and a way back to the map.
  await page.goto("/prosjekt/finnes-ikke");
  await expect(page.getByRole("heading", { name: "Fant ikke siden" })).toBeVisible();
  await expect(page.locator("[data-project-map]")).toHaveCount(0);
  await expect(page).toHaveTitle("Fant ikke siden · Planfri");
  await page.getByRole("link", { name: "Til kartet" }).click();
  await expect(page).toHaveURL(/\/kart$/);
  await expect(page.locator("[data-project-map]")).toBeVisible();
  await expect(page).toHaveTitle("Planfri");
});

test("the tab's title follows the open project, beside a preview's prefix", async ({
  page,
}) => {
  // The worktree preview keeps "[thread] " before the title with an
  // observer of its own; the two must settle rather than take turns.
  await page.addInitScript(() => {
    const prefix = "[Forhåndsvisning] ";
    const fix = () => {
      if (!document.title.startsWith(prefix))
        document.title = prefix + document.title.replace(/^\[[^\]]*\] /, "");
    };
    addEventListener("DOMContentLoaded", () => {
      fix();
      new MutationObserver(fix).observe(document.head, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
  });
  const project = seedProjects[0];
  await page.goto("/kart");
  await expect(page).toHaveTitle("[Forhåndsvisning] Planfri");
  await page.locator(`[data-card-id="${project.id}"] h2 a`).click();
  await expect(page).toHaveTitle(`[Forhåndsvisning] ${project.title} · Planfri`);
  await page.keyboard.press("Escape");
  await expect(page).toHaveTitle("[Forhåndsvisning] Planfri");
  // Still answering: no observer is stuck rewriting it.
  expect(await page.evaluate(() => 1 + 1)).toBe(2);
});

test("the sitemap lists every project, and robots keep out of private routes", async ({
  request,
}) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain(`<loc>${origin}/</loc>`);
  for (const { id } of seedProjects)
    expect(sitemap).toContain(`<loc>${origin}${await pageOf(id)}</loc>`);
  expect(sitemap).toMatch(/<lastmod>\d{4}-\d{2}-\d{2}T/);

  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /api/");
  expect(robots).toContain("Disallow: /konto");
  expect(robots).toContain(`Sitemap: ${origin}/sitemap.xml`);
});
