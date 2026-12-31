/**
 * Tools for the research skill (`.agents/skills/research`), so it reads
 * pages in one step and checks its answer without reading the parser.
 *
 *   bun scripts/research.ts find <words> [--place <county or city>] [--without-sections] [--local]
 *   bun scripts/research.ts show <id|address> [--out <file>] [--md] [--local]
 *   bun scripts/research.ts read <url>... [--links] [--grep <word,word>] [--max <chars>]
 *   bun scripts/research.ts nb <words> [--from <year>] [--to <year>] [--kind aviser|bøker|tidsskrift]
 *   bun scripts/research.ts osm <words> [--near <place>] [--local]
 *   bun scripts/research.ts layers <words> | layers --fields <layer url>
 *   bun scripts/research.ts plan <url|file> [--page N] [--crop x0,y0,x1,y1] [--out <png>] | --find <words> | --text [--page N] | --pages --out <png> [--from N]
 *   bun scripts/research.ts map <place|address|lat,lng>... [--km 1] --out <png>
 *   bun scripts/research.ts inks <url|file> x,y... [--page N]
 *   bun scripts/research.ts street <project id> [--at <place>]... [--out <map.png>] [--local]
 *   bun scripts/research.ts draw <file.json|project id> [--at <place>] [--reach <m>] [--section] [--plan [<name>]] [--air] [--map] [--ways] [--no-labels] [--dark] [--plain] [--out <png>] [--write] [--local]
 *   bun scripts/research.ts photos <page url> [--out <jpg>]
 *   bun scripts/research.ts logos [<developer>...] [--missing] [--site <url>] [--out <png>] [--local]
 *   bun scripts/research.ts logo <developer>=<number>... | <developer> <url|file> --source <page> [--crop l,t,r,b] [--ground <#hex>] [--ink <#hex>] [--out <png>] | <developer> --remove [--local]
 *   bun scripts/research.ts check [file] [--project <url|id>] [--local]   (stdin without a file)
 *   bun scripts/research.ts suggest [file] [--project <url|id>] [--note <text>] [--replace] [--local]
 *   bun scripts/research.ts feedback [--days <n>] [--local]
 *   bun scripts/research.ts queue [--kind <kind>] [--undrawn] [--local]
 *   bun scripts/research.ts review|reject <suggestion id> <text> [--local]
 *   bun scripts/research.ts approve <suggestion id>... [--distinct <project ids>] [--local]
 *   bun scripts/research.ts finish
 *
 * `find` lists the projects on Planfri that match, each with its id
 * (`--without-sections`: the streets and roads that show no cross-section
 * yet, all of them without words); `show`
 * prints one as research JSON (`app/lib/research-json.ts`), every value
 * with its page, or writes it to a file (`--out`) for the agent to correct
 * in place and send back; `--md` prints its Markdown page instead.
 *
 * `read` fetches every URL at once and prints each page's text, verbatim
 * (scripts, menus, headers and footers left out; a page's <main> or
 * <article> when it has one), so a quote can be copied from it as it stands.
 * Wikipedia articles come from its API as plain text. `--links` adds the
 * page's links on the same site (to find a project's subpages). Pages are
 * kept in the system's temp folder for `check`.
 *
 * `osm` lists what OpenStreetMap has by a name (relations, lines, areas),
 * each with the `drawing` that takes it, and the Planfri project near it.
 * `layers` lists the map data developers publish (ArcGIS Online's public
 * layers and web maps, Statens vegvesen's road projects in NVDB), each with
 * its `drawing`; `--fields` shows a layer's fields, to pick features by.
 *
 * For what OpenStreetMap doesn't have yet (scripts/research-plan.ts):
 * `plan` fetches a plan drawing (a PDF of any size, or an image), renders
 * a page and shows it with a grid in its pixels (`--crop` part of it), and
 * says if it prints coordinates that place it; `--find` lists the pages
 * holding words, `--text` a page's text (what `read` can't open), `--pages`
 * shows a dozen pages small. `map` shows
 * Kartverket's map around places with a grid in its pixels, for control
 * points and tracing. `inks` lists the colours at spots on a drawing.
 *
 * `street` reads a project's street as it lies today along its line
 * (scripts/research-street.ts): its strips where they change, off
 * OpenStreetMap, with the widths Statens vegvesen has measured, and the
 * streets that cross it, to place cross-sections by; with `--out`, the line
 * on Kartverket's map with its distances marked, to hold a plan's map to.
 *
 * `draw` works out a file's `mapDrawing` (app/lib/map-drawing/recipe.ts) over
 * today's streets and pictures it as the map will show it
 * (scripts/research-draw.ts), or a project's as it stands: a grid in metres,
 * every element by its id, and what looks wrong. `--at` and `--reach` say
 * where and how far, `--plan`, `--air` and `--map` lay its edges over the plan
 * drawing, an aerial photo or Kartverket's map beside it, `--ways` lists today's
 * ways there with their ids, `--no-labels` leaves the grid alone, `--write` puts what
 * was worked out in the file, in plain coordinates, to correct by hand.
 *
 * `photos` lists the pictures a page shows (scripts/research-photos.ts):
 * each picture's address, size, alt text, caption and the credit in it, or
 * a Wikipedia article's or Commons file's author, licence and date; and a
 * sheet of them, small and numbered, to look at. Pictures from news,
 * agencies, stock, social media and map services are refused.
 *
 * `logos` lists the developers Planfri's projects name, each with its site
 * and whether it has a logo (`--missing`: those without); given some, it
 * finds their logos (scripts/research-logos.ts), on their own sites and
 * Wikimedia Commons, and draws the finds as Planfri would show them,
 * numbered, on one sheet (`--site`: one developer's site, where Planfri
 * knows none or another's). `logo` puts the ones picked on Planfri at once
 * (`/api/agent/logos`): by number, several developers in one call, or by a
 * picture's address or file with the page it's from, cropped (`--crop`, in
 * percent), on a ground of its own (`--ground`) or, for an SVG that leaves
 * its colour to the page, in the one the page gives it (`--ink`), which
 * `--out` only draws, to look at first. `--remove` takes a developer's logo away.
 *
 * `check` reads the answer as Planfri's editor will (`readRawInput`), and
 * prints what breaks the skill's rules, each with what to do: a quote not
 * word for word in the page it names, a source that isn't a page `read`
 * fetched, a figure without its page, steps out of order, a timeline
 * without one step `now`, an estimated budget (`Est. …`) without its line
 * in the description, a new photo that isn't one `photos` found on its
 * `source`, without a credit, not free to use or too small (a new cover
 * under 1200 pixels across or not landscape); it draws the photos on one
 * sheet, in order, to look at. Cross-sections (`crossSections`) are placed
 * on the project's line, today's street read there, the planned one's
 * widths looked for in the text of the page or plan it's from (one that
 * isn't there is marked `~`, an estimate), and each drawn to look at. A map
 * drawing (`mapDrawing`) is worked out and pictured as `draw` does. It mends in the file what needn't stop anyone (see
 * `mend`). A change to a project (`project` in the file, or `--project`)
 * is checked for what it changes: what Planfri has stands, and a change
 * that changes nothing is refused. An `address` is looked up in
 * Kartverket's addresses; a `drawing` is built from what it names
 * (scripts/research-map.ts), graded (sure, likely, rough; see
 * app/lib/agent-drawing.ts) and drawn on the map as a preview, whose file
 * is printed for the agent to look at. A passed check is kept for
 * `suggest` of the same file.
 *
 * `suggest` sends the answer, checked as `check` does (or as `check` last
 * passed it), to Planfri as "Agent" (`/api/agent`): a new project, or
 * changes to the one it names. New photos are
 * copied to Planfri first (`/api/agent/uploads`) and named there. A drawing goes with
 * its line or area, an address with its spot, once `check` has pictured it.
 * All of it is published at once, however the drawing is graded, or refused
 * with what to put right: nothing waits for a moderator. Planfri refuses a
 * change to a project while an older suggestion of the agent's about it
 * waits in Forslag, unless `--replace`. It
 * goes to www.planfri.no with `PLANFRI_AGENT_TOKEN` (from the environment
 * or `~/.config/planfri/agent.env`), or with `--local` to this worktree's
 * dev server, which takes "dev" unless it has an `AGENT_TOKEN` of its own.
 *
 * `feedback` says how moderators took the agent's suggestions lately: what
 * they turned down, and why.
 *
 * `queue` lists what waits in Forslag, members' and agents' alike; `show
 * <suggestion id>` reads one, a new project or an agent's as research JSON
 * with `suggestion` naming it, so `check` and `suggest` of that file update
 * it rather than send another (see `app/lib/server/agent-queue.ts`).
 * `review` gives the moderator the agent's assessment of one, `reject`
 * turns it down with why. Approving members' is a moderator's; an agent's
 * own, from when they waited, `approve` publishes as it would go up when
 * sent now, with the projects it's another than given by `--distinct`.
 *
 * `finish` ends a research run in a worktree of its own: it stops the dev
 * server, if it runs, and removes the worktree and its branch, so the thread can be
 * settled. It leaves alone the main checkout and a worktree with changes or
 * commits of its own, and says so.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import {
  type DrawingFacts,
  drawingProblems,
  drawingSummary,
  mayBeSame,
  readDrawingSpec,
} from "../app/lib/agent-drawing";
import { blankProject, type Point, type Project, type Status, statusOrder } from "../app/lib/data";
import { estimatedBudget, photoNotUploaded, readRawInput, uploadedPhoto } from "../app/lib/raw-input";
import { formatResearch } from "../app/lib/research-json";
import { developerSlug } from "../app/lib/developers";
import { mapDrawing as mapDrawingSchema } from "../app/lib/community-rules";
import { drawingChange, drawingSummary as mapDrawingSummary } from "../app/lib/map-drawing/model";
import { isObject, readDrawing, writeDrawing } from "../app/lib/research-drawing";
import { readSections, writeSections } from "../app/lib/research-sections";
import { inNorway } from "../app/lib/geometry";
import { placesNear } from "../app/lib/places";
import { type DrawFacts, type Drawn as DrawnMap, comingAlong, drawPicture, drawingListed, resolveRecipe, sectionAt, storedDrawing } from "./research-draw";
import { devServer, worktree } from "./dev-server";
import {
  findPlace,
  layerFields,
  locateAddress,
  planfriProjects,
  renderPreview,
  resolveDrawing,
  searchLayers,
  searchOsm,
} from "./research-map";
import { isScan, readScan, searchScans } from "./research-nb";
import { findLogos, type LogoPick, logoSheet, logoTile, recordedLogos, uploadableLogo } from "./research-logos";
import {
  address,
  contactSheet,
  fetchPicture,
  findPhotos,
  smaller,
  foundOn,
  recordedListing,
  unfree,
  unfreeLicence,
  uploadable,
} from "./research-photos";
import { archivedCopy, inksAt, isBlank, loadPlan, mapView, planPages, planText, planThumbnails, planView } from "./research-plan";
import { reviewSections, sectionsPreview, seenAsPicture, streetMap, streetReport } from "./research-street";

const pagesDir = join(tmpdir(), "planfri-research");
const agent = "Mozilla/5.0 (compatible; PlanfriResearch/1.0)";

const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  shy: "",
  ndash: "–",
  mdash: "—",
  laquo: "«",
  raquo: "»",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  aring: "å",
  Aring: "Å",
  aelig: "æ",
  AElig: "Æ",
  oslash: "ø",
  Oslash: "Ø",
  eacute: "é",
  egrave: "è",
  aacute: "á",
  oacute: "ó",
  uuml: "ü",
  ouml: "ö",
  auml: "ä",
  Ouml: "Ö",
  Auml: "Ä",
  sect: "§",
  copy: "©",
  deg: "°",
  euro: "€",
  middot: "·",
  bull: "•",
  times: "×",
  minus: "−",
  frac12: "½",
  sup2: "²",
  sup3: "³",
  rarr: "→",
  thinsp: " ",
  ensp: " ",
  emsp: " ",
  zwj: "",
  zwnj: "",
  lrm: "",
  rlm: "",
  sbquo: "‚",
  bdquo: "„",
};
const decode = (text: string) =>
  text.replace(/\u00ad/g, "").replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name: string) =>
    name[0] === "#"
      ? String.fromCodePoint(
          name[1] === "x" || name[1] === "X"
            ? parseInt(name.slice(2), 16)
            : Number(name.slice(1)),
        )
      : (entities[name] ?? whole),
  );

// ASP.NET Web Forms pages (agderfk.no) wrap the whole page in one form.
const skipped =
  "script, style, noscript, svg, template, iframe, nav, header, footer, form:not([id=aspnetForm]), aside, button, select, dialog, [aria-hidden=true], [hidden], .visually-hidden, .sr-only, [role=navigation], [role=banner], [role=contentinfo]";
const blocks = new Set(
  "p div section article main li ul ol h1 h2 h3 h4 h5 h6 br tr table blockquote figure figcaption dd dt dl hr pre".split(
    " ",
  ),
);

type Page = { url: string; title: string; text: string; links: string[]; /** Plans, drawings and case files it links to, on any site. */ documents: string[] };
/** A link to a plan's document or a case's list of them, by its address or its words. */
const documentLink = (href: string, words: string) =>
  /\.(pdf|tiff?)([?#]|$)|showfile|get-?file|casedet\.asp.*caseno|arealplaner\.no|\/(vedlegg|dokument|attachment|download)/i.test(href) ||
  /plankart|planbeskriv|planforslag|tegning(er|shefte)?\b|tverr(snitt|profil)|normalprofil|gatesnitt|illustrasjonsplan|saksinnsyn$|saksdokument|plandokument|forprosjekt|\bpdf\b/i.test(words);

/** A page's readable text, its main part when it marks one. */
async function htmlText(html: string, url: string): Promise<Page> {
  let skipDepth = 0;
  let mainDepth = 0;
  let title = "";
  let inTitle = false;
  const all: string[] = [];
  const main: string[] = [];
  const links = new Map<string, string>();
  const documents = new Map<string, string>();
  const content = new Set<string>();
  let link: { href: string; text: string; own: boolean } | undefined;
  const host = new URL(url).host;
  const push = (text: string) => {
    if (skipDepth) return;
    all.push(text);
    if (mainDepth) main.push(text);
  };
  // An element takes one end-tag handler, so the selectors only mark it and
  // the last handler, for every element, sets the one that undoes the marks.
  let skips = false;
  let isMain = false;
  let isMenu = false;
  let menuDepth = 0;
  const rewriter = new HTMLRewriter()
    .on(skipped, {
      element() {
        skips = true;
      },
    })
    .on("nav, header, footer, [role=navigation], [role=banner], [role=contentinfo]", {
      element() {
        isMenu = true;
      },
    })
    .on("main, article, [role=main]", {
      element() {
        isMain = true;
      },
    })
    .on("*", {
      element(el) {
        const [skip, inMain, inMenu] = [skips, isMain, isMenu];
        skips = isMain = isMenu = false;
        const tag = el.tagName;
        const block = blocks.has(tag);
        if (block) push("\n\n");
        // Void and self-closed elements have no end, nor anything inside.
        if (!el.canHaveContent || el.selfClosing) return;
        if (tag === "title") inTitle = true;
        const href = tag === "a" && el.getAttribute("href");
        if (href)
          try {
            const target = new URL(decode(href), url);
            target.hash = "";
            if (/^https?:$/.test(target.protocol) && target.href !== url) link = { href: target.href, text: "", own: target.host === host };
          } catch {}
        if (skip) skipDepth++;
        if (inMain) mainDepth++;
        if (inMenu) menuDepth++;
        if (/^h\d$/.test(tag)) push("#".repeat(Number(tag[1])) + " ");
        if (tag === "li") push("- ");
        el.onEndTag(() => {
          if (tag === "title") inTitle = false;
          if (tag === "a" && link) {
            const text = decode(link.text).replace(/\s+/g, " ").trim();
            if (link.own && !links.get(link.href)) links.set(link.href, text);
            if (link.own && !menuDepth) content.add(link.href);
            // Not a menu's or a footer's; one folded away in the page is still its own.
            // A file listed under several of a case's letters is one.
            const file = /[?&]fileid=\d+/.exec(link.href)?.[0] ?? link.href;
            if (!menuDepth && documentLink(link.href, text) && !documents.has(file)) documents.set(file, text ? `${text}: ${link.href}` : link.href);
            link = undefined;
          }
          if (skip) skipDepth--;
          if (inMain) mainDepth--;
          if (inMenu) menuDepth--;
          if (block) push("\n\n");
        });
      },
      text(chunk) {
        if (inTitle) title += chunk.text;
        if (link) link.text += chunk.text;
        if (!inTitle) push(chunk.text);
      },
    });
  await rewriter.transform(new Response(html)).text();
  const tidy = (parts: string[]) =>
    decode(parts.join(""))
      .replace(/[ \t\r\f\v ]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/^(#+|-) *\n+/gm, "$1 ")
      .replace(/\n#+ ?\n/g, "\n")
      .trim();
  const mainText = tidy(main);
  const allText = tidy(all);
  return {
    url,
    title: decode(title).trim(),
    text: mainText.length > 400 ? mainText : allText,
    documents: [...documents.values()],
    // The page's own subpages, or, when it has none, its other links on the
    // site, a menu's only when there's nothing else.
    links: (() => {
      const own = [...links].filter(([href]) => content.has(href));
      const all = (own.length ? own : [...links]).map(([href, text]) => (text ? `${text}: ${href}` : href));
      const under = [...links.keys()].filter((href) =>
        href.startsWith(url.replace(/\/?$/, "/")),
      );
      return under.length
        ? under.map((href) => (links.get(href) ? `${links.get(href)}: ${href}` : href))
        : all;
    })(),
  };
}

/** A Wikipedia article as plain text, from its API. */
async function wikipedia(url: URL): Promise<Page | undefined> {
  const name = /^\/wiki\/(.+)$/.exec(url.pathname)?.[1];
  if (!name) return undefined;
  const api = new URL(`https://${url.host}/w/api.php`);
  api.search = new URLSearchParams({
    action: "query",
    prop: "extracts",
    explaintext: "1",
    redirects: "1",
    format: "json",
    titles: decodeURIComponent(name).replace(/_/g, " "),
  }).toString();
  const response = await fetch(api, { headers: { "user-agent": agent } });
  if (!response.ok) return undefined;
  const data = (await response.json()) as {
    query?: { pages?: Record<string, { title?: string; extract?: string }> };
  };
  const page = Object.values(data.query?.pages ?? {})[0];
  if (!page?.extract) return undefined;
  return {
    url: url.href,
    title: page.title ?? "",
    text: decode(page.extract).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/\n(=+) (.+?) =+/g, (_, level: string, heading: string) =>
      `\n${"#".repeat(level.length)} ${heading}`,
    ),
    links: [],
    documents: [],
  };
}

/** A page's HTML in the charset it says it's in: old case files (Oslo's Saksinnsyn) aren't UTF-8. */
async function htmlOf(response: Response) {
  const bytes = await response.arrayBuffer();
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 2048));
  const charset = /charset=["']?([\w-]+)/i.exec(response.headers.get("content-type") ?? "")?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset as "utf-8").decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

async function read(url: string): Promise<Page | { url: string; error: string }> {
  try {
    const parsed = new URL(url);
    if (parsed.host.endsWith("wikipedia.org")) {
      const page = await wikipedia(parsed);
      if (page) return page;
    }
    if (isScan(parsed)) {
      const scan = await readScan(parsed);
      return "error" in scan ? { url, error: scan.error } : { url, ...scan, links: [], documents: [] };
    }
    const response = await fetch(parsed, {
      headers: { "user-agent": agent, "accept-language": "nb,no;q=0.9,en;q=0.5" },
      signal: AbortSignal.timeout(20_000),
      redirect: "follow",
    });
    if (!response.ok) {
      const copy = [404, 410].includes(response.status) ? await archivedCopy(url) : undefined;
      return { url, error: `HTTP ${response.status}${copy ? `; the Internet Archive has a copy: ${copy}` : ""}` };
    }
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("pdf"))
      return { url, error: "a PDF: open it with plan <url> --text (or --find <words>, --page N --out <png>)" };
    if (!type.includes("html") && !type.includes("text"))
      return { url, error: `not a web page (${type})` };
    const page = await htmlText(await htmlOf(response), response.url || url);
    if (page.text.length < 200)
      return {
        url,
        error:
          "almost no text; the page is likely drawn by JavaScript, open it another way",
      };
    return { ...page, url };
  } catch (error) {
    return { url, error: error instanceof Error ? error.message : String(error) };
  }
}

const fold = (text: string) =>
  text
    .replace(/[ \s]+/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”«»]/g, '"')
    .trim();

/**
 * The paragraphs of a page that hold any of the words (a word's start
 * matches: `åpn` finds `åpnes`), each under the heading it's in.
 */
function grep(text: string, words: string[]) {
  const wanted = words.map((word) => word.toLocaleLowerCase("nb"));
  let heading = "";
  let shown = "";
  const kept: string[] = [];
  for (const paragraph of text.split("\n\n")) {
    if (/^#+ /.test(paragraph)) heading = paragraph;
    const lower = paragraph.toLocaleLowerCase("nb");
    if (!wanted.some((word) => lower.includes(word))) continue;
    if (heading && heading !== shown && heading !== paragraph) kept.push(heading);
    shown = heading;
    kept.push(paragraph);
  }
  return kept;
}

async function readCommand(args: string[]) {
  const withLinks = args.includes("--links");
  const max = Number(option(args, "--max") ?? 15_000);
  const words = option(args, "--grep")
    ?.split(",")
    .map((word) => word.trim())
    .filter(Boolean);
  const urls = args.filter((arg) => !arg.startsWith("--"));
  if (!urls.length) {
    console.error("Usage: bun scripts/research.ts read <url>... [--links] [--grep <word,word>] [--max <chars>]");
    process.exit(1);
  }
  mkdirSync(pagesDir, { recursive: true });
  const pages = await Promise.all(urls.map(read));
  for (const page of pages) {
    console.log(`\n======== ${page.url}`);
    if ("error" in page) {
      console.log(`(not read: ${page.error})`);
      continue;
    }
    const hash = createHash("sha1").update(page.url).digest("hex").slice(0, 12);
    writeFileSync(join(pagesDir, `${hash}.txt`), `${page.url}\n${page.text}`);
    if (page.title) console.log(`Title: ${page.title}\n`);
    const found = words?.length ? grep(page.text, words) : undefined;
    if (found)
      console.log(
        found.length
          ? `[The paragraphs with ${words!.join(", ")}; the page has ${page.text.length} characters]\n\n${found.join("\n\n").slice(0, max)}`
          : `[None of ${words!.join(", ")} on the page, ${page.text.length} characters; read it without --grep]`,
      );
    else console.log(
      page.text.length > max
        ? `${page.text.slice(0, max)}\n\n[… ${page.text.length - max} more characters; --max ${page.text.length} shows all]`
        : page.text,
    );
    if (!withLinks) continue;
    // A case has hundreds of letters: with --grep, those whose name holds a word.
    const picked = (lines: string[]) => {
      // By its words, or its file's name.
      const nameOf = (line: string) => `${line.split(": http")[0]} ${line.split(/[?#]/)[0].split("/").at(-1)?.replace(/%[\da-f]{2}/gi, " ")}`.toLocaleLowerCase("nb");
      const named = lines.filter((line) => words?.some((word) => nameOf(line).includes(word.toLocaleLowerCase("nb"))));
      return named.length ? named : lines;
    };
    const documents = picked(page.documents);
    if (documents.length)
      console.log(`\nDocuments and case files (open a file with plan):\n${documents.slice(0, 80).join("\n")}${documents.length > 80 ? `\n[… ${documents.length - 80} more; --grep picks them by name]` : ""}`);
    const links = picked(page.links.filter((line) => !page.documents.includes(line)));
    if (links.length) console.log(`\nLinks:\n${links.join("\n")}`);
  }
}

/** Searches the National Library's scans (scripts/research-nb.ts). */
async function nbCommand(args: string[]) {
  const [from, to, kind] = [option(args, "--from"), option(args, "--to"), option(args, "--kind")];
  const words = args.filter((arg) => !arg.startsWith("--")).join(" ");
  if (!words) {
    console.error('Usage: bun scripts/research.ts nb <words, a name in "quotes"> [--from <year or date>] [--to <year or date>] [--kind aviser|bøker|tidsskrift]');
    process.exit(1);
  }
  const { total, scans } = await searchScans(words, { from, to, kind });
  console.log(`${total} scans hold it${scans.length ? `; ${scans.length} of the best that anyone may open (read <address> for the whole page)` : ", none of the best that anyone may open: narrow the years, or put the name in quotes"}`);
  for (const scan of scans)
    console.log(`\n== ${scan.title}${scan.date ? ` · ${scan.date}` : ""}\n${scan.url}\n${scan.passages.map((passage) => `> ${passage}`).join("\n")}`);
}

const keyOrder = [
  "planfri",
  "suggestion",
  "project",
  "programme",
  "title",
  "categories",
  "city",
  "district",
  "timeline",
  "events",
  "consultations",
  "sources",
  "description",
  "developer",
  "budget",
  "plans",
  "estimates",
  "website",
  "partOf",
  "sections",
  "related",
  "crossSections",
  "mapDrawing",
  "photos",
  "shape",
  "address",
  "drawing",
  "distinct",
];
/** A step's phase: the four, and `shelved` for a proposal set aside. */
const stepPhases = ["proposed", "shelved", "planned", "construction", "completed"];
const stepKeys = ["phase", "date", "source", "now"];
/** What `sources` gives a page for. A step's, an event's and an estimate's are their own. */
const sourceKeys = ["description", "budget", "developer", "plans"];

const blank: Project = { ...blankProject, geometryType: "line" };

type Raw = Record<string, unknown>;

/** The research in a file (or stdin): the JSON object in it, and its text. */
async function readResearch(file: string | undefined) {
  const text = file ? readFileSync(file, "utf8") : await Bun.stdin.text();
  const start = text.indexOf("{");
  try {
    return { raw: JSON.parse(text.slice(start, text.lastIndexOf("}") + 1)) as Raw };
  } catch (error) {
    return { error: `Not JSON: ${(error as Error).message}` };
  }
}

/**
 * Mends what needn't stop anyone: a missing `"planfri": 2`, a year typed as
 * a number, `"now": false`, events out of order, an event title's full
 * stop. Says what it mended.
 */
function mend(raw: Raw): string[] {
  const mended: string[] = [];
  if (raw.planfri === undefined) {
    // First, as the skill writes it.
    const rest = { ...raw };
    for (const key of Object.keys(raw)) delete raw[key];
    Object.assign(raw, { planfri: 2 }, rest);
    mended.push(`added "planfri": 2`);
  }
  if (Array.isArray(raw.timeline))
    for (const step of raw.timeline as Raw[]) {
      if (typeof step?.date === "number") {
        step.date = String(step.date);
        mended.push(`step ${step.phase}'s date as text`);
      }
      if (step?.now === false) {
        delete step.now;
        mended.push(`dropped "now": false`);
      }
    }
  if (Array.isArray(raw.events)) {
    const events = raw.events as Raw[];
    for (const event of events)
      if (typeof event?.title === "string" && /[^.]\.$/.test(event.title.trim())) {
        event.title = event.title.trim().slice(0, -1);
        mended.push(`dropped the full stop after "${event.title}"`);
      }
    const date = (event: Raw) => String(event?.date ?? "");
    const sorted = [...events].sort((a, b) => date(a).localeCompare(date(b)));
    if (sorted.some((event, i) => event !== events[i])) {
      raw.events = sorted;
      mended.push("put the events oldest first");
    }
  }
  return mended;
}

async function checkCommand(args: string[]) {
  const project = option(args, "--project");
  const local = args.includes("--local");
  const file = args.find((arg) => !arg.startsWith("--"));
  const research = await readResearch(file);
  if ("error" in research) {
    console.log(research.error);
    process.exit(1);
  }
  const { raw } = research;
  const mended = mend(raw);
  if (mended.length && file) {
    writeFileSync(file, formatResearch(raw));
    console.log(`Mended in ${file}: ${mended.join("; ")}.`);
  }
  const site = await siteFor(local);
  const result = await review(raw, { project, site, folder: file ? dirname(resolvePath(file)) : process.cwd() });
  if (!result) process.exit(1);
  remember(raw, project, site, result);
  console.log(
    result.drawn
      ? "No problems found. Look at the preview: if it's about right, suggest publishes it."
      : "No problems found. Next: suggest, which publishes it.",
  );
}

/** What a drawing sends along: its line or area, and how it was made for the moderator. */
type Drawn = {
  shape: "line" | "area" | "dot";
  points: Point[];
  grade: "sure" | "likely" | "rough";
  /** For the moderator, in Norwegian. */
  how: string;
  issues: string[];
  osm: string[];
};
type Reviewed = {
  point?: [number, number];
  drawn?: Drawn;
  /**
   * A change's events, those new and those it changes: the rest stand as
   * Planfri has them, also when a moderator has changed one meanwhile.
   */
  events?: Raw[];
  /** Its cross-sections as Planfri takes them, placed on the line and today's street read. */
  sections?: Raw[];
  /** What its map drawing adds and changes, in plain coordinates; `null` takes it away. */
  mapDrawing?: Raw | null;
  project?: string;
  suggestion?: string;
};

/**
 * A passed check, kept for `suggest` of the same research: it sends what
 * was checked (and previewed) without building it all again.
 */
const checkedPath = (raw: Raw, project: string | undefined, site: string) =>
  join(
    pagesDir,
    `checked-${createHash("sha1").update(JSON.stringify([raw, project ?? null, site])).digest("hex").slice(0, 16)}.json`,
  );
function remember(raw: Raw, project: string | undefined, site: string, result: Reviewed) {
  mkdirSync(pagesDir, { recursive: true });
  writeFileSync(checkedPath(raw, project, site), JSON.stringify(result));
}
function recalled(raw: Raw, project: string | undefined, site: string): Reviewed | undefined {
  const path = checkedPath(raw, project, site);
  try {
    if (Date.now() - statSync(path).mtimeMs > 3 * 3_600_000) return undefined;
    return JSON.parse(readFileSync(path, "utf8")) as Reviewed;
  } catch {
    return undefined;
  }
}

/**
 * The project on Planfri as research (`show`'s JSON, every value with its
 * page), and a line saying where it is and whether it's drawn.
 */
async function currentResearch(site: string, project: string) {
  const body = await mcp(site, "get_project", { id: project, format: "research" }).catch(() => undefined);
  if (!body?.result || body.result.isError) return undefined;
  const [head, json] = (body.result.content ?? []).map((item) => item.text ?? "");
  try {
    return { head, raw: JSON.parse(json) as Raw };
  } catch {
    return undefined;
  }
}

/**
 * A suggestion waiting in Forslag, as the agents' queue gives it: what it
 * is, and a new project or an agent's research as JSON (a member's
 * correction or tip as text).
 */
async function currentSuggestion(site: string, id: string) {
  const response = await agentFetch(site, `/api/agent/queue/${encodeURIComponent(id)}`);
  const body = (await response.json().catch(() => ({}))) as { head?: string; research?: string; text?: string; error?: string };
  if (!response.ok) return undefined;
  let raw: Raw | undefined;
  try {
    raw = body.research ? (JSON.parse(body.research) as Raw) : undefined;
  } catch {}
  return { head: body.head ?? "", raw, research: body.research, text: body.text };
}

/** Planfri's agents' API, with the agents' key. */
function agentFetch(site: string, path: string, init: RequestInit = {}) {
  return fetch(`${site}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${agentToken(site !== productionSite)}`,
      ...init.headers,
    },
  });
}

/** A tool of Planfri's MCP server, called once. */
async function mcp(site: string, name: string, args: Record<string, unknown>) {
  const response = await fetch(`${site}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  // Now and then it answers `null`: as good as nothing.
  return ((await response.json().catch(() => undefined)) ?? {}) as {
    result?: { content?: { text?: string }[]; isError?: boolean };
    error?: { message?: string };
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const str = (value: unknown) => (typeof value === "string" ? value : undefined);

/**
 * Prints what breaks the skill's rules; whether nothing does, and then the
 * spot its `address` is on, and its drawing, if any. A change to a project
 * (`project`) is checked for what it changes: what Planfri has already
 * stands as it is.
 */
async function review(
  raw: Raw,
  { project: given, site, folder }: { project?: string; site: string; folder: string },
): Promise<false | Reviewed> {
  const problems: string[] = [];
  // Its cross-sections are placed and read below.
  const pasted = JSON.stringify({ ...raw, crossSections: undefined, mapDrawing: undefined });
  // A suggestion waiting in Forslag (`show <its id>`), over the project it
  // changes, if any: what stands is what they have.
  const suggestionId = str(raw.suggestion);
  const queued = suggestionId ? await currentSuggestion(site, suggestionId) : undefined;
  if (suggestionId && !queued?.raw) {
    console.log(`No suggestion "${suggestionId}" of a new project or an agent's waiting in Forslag (see: queue)`);
    return false;
  }
  const projectId = given ?? str(raw.project);
  const current = projectId ? await currentResearch(site, projectId) : undefined;
  if (projectId && !current) {
    console.log(`No project "${projectId}" on Planfri (find it with: find <words>)`);
    return false;
  }
  if (given && typeof raw.project === "string" && raw.project !== current?.raw.project)
    problems.push(`"project" names ${raw.project}, --project another; keep one`);
  const was: Raw = { ...current?.raw, ...queued?.raw };
  let result = readRawInput(pasted, blank);
  // A drawing alone, for a project without one, fills nothing until it's built below.
  // Nor do photos alone, until `suggest` uploads them.
  if ("error" in result && (raw.crossSections !== undefined || raw.mapDrawing !== undefined || result.error.startsWith("Tegningen er ikke laget") || result.error.startsWith(photoNotUploaded)))
    result = { patch: {}, filled: [], warnings: [] };
  if ("error" in result) {
    console.log(`Planfri can't read it: ${result.error}`);
    return false;
  }
  // Programmes and related projects are matched in the editor, against
  // the projects on Planfri, which this check doesn't have.
  // The drawing is built below, from "drawing".
  for (const warning of result.warnings)
    if (!warning.startsWith("Fant ikke") && !warning.startsWith("Tegningen er ikke laget") && !warning.startsWith(photoNotUploaded))
      problems.push(`Planfri: ${warning}`);

  const keys = Object.keys(raw);
  for (const key of keys)
    if (key === "status" || key === "skip")
      problems.push(
        `"${key}" is the first version's; list the steps in "timeline", the one it's in with "now": true, and leave out phases it never had`,
      );
    else if (!keyOrder.includes(key))
      problems.push(`Unknown key "${key}"; the keys are ${keyOrder.join(", ")}`);
  if (raw.planfri !== 2) problems.push(`"planfri" must be 2`);
  const standing = queued ?? current;
  if (standing) {
    const changed = keys.filter(
      (key) => !["planfri", "project", "suggestion"].includes(key) && !same(raw[key], was[key]),
    );
    // One waiting in Forslag may be right as it stands.
    if (!changed.length && queued)
      console.log(`Nothing here differs from what it has; approve ${suggestionId} publishes it as it stands.`);
    else if (!changed.length) {
      console.log(`Nothing here differs from what it has (${standing.head.split("\n")[0]}); there's nothing to send.`);
      return false;
    }
  }
  // The pages `read` fetched today, by address.
  const pages = existsDir(pagesDir)
    ? readdirSync(pagesDir)
        // The pages, not the maps' caches beside them.
        .filter((name) => name.endsWith(".txt"))
        .map((name) => join(pagesDir, name))
        .filter((path) => Date.now() - statSync(path).mtimeMs < 86_400_000)
        .map((path) => {
          const [url, ...text] = readFileSync(path, "utf8").split("\n");
          return { url, text: fold(text.join("\n")) };
        })
    : [];
  const pageAt = (url: string) =>
    pages.find((page) => address(page.url) === address(url));
  const sourced = (what: string, url: unknown) => {
    if (typeof url !== "string" || !url) return undefined;
    const page = pageAt(url);
    if (!page) problems.push(`The source for ${what} isn't a page you read today (read it first): ${url}`);
    return page;
  };

  if (raw.timeline !== undefined && !same(raw.timeline, was.timeline)) {
    if (!Array.isArray(raw.timeline) || !raw.timeline.length)
      problems.push(`"timeline" is a list of steps: [{ "phase", "date", "source", "now" }]`);
    else {
      const steps = raw.timeline as Raw[];
      // A step Planfri has as it is was checked when it came.
      const known = (step: Raw) =>
        Array.isArray(was.timeline) && (was.timeline as Raw[]).some((other) => same(other, step) || same({ ...other, now: undefined }, { ...step, now: undefined }));
      const now = steps.findIndex((step) => step?.now === true);
      if (steps.filter((step) => step?.now === true).length !== 1)
        problems.push(`Timeline: exactly one step is "now": true, where the project is`);
      let before: { phase: string; date: string } | undefined;
      steps.forEach((step, index) => {
        const phase = String(step?.phase ?? "");
        const name = `${phase}${typeof step?.date === "string" ? ` ${step.date}` : ""}`;
        for (const key of Object.keys(step ?? {}))
          if (!stepKeys.includes(key))
            problems.push(`Timeline: step ${name} has an unknown key "${key}"; a step has ${stepKeys.join(", ")}`);
        if (!stepPhases.includes(phase))
          problems.push(`Timeline: "${phase}" isn't a phase; use ${stepPhases.join(", ")}`);
        if (step?.now !== undefined && step.now !== true)
          problems.push(`Timeline: "now" is true on the step it's in, and left out on the rest`);
        if (step?.date === undefined) {
          if (step?.source !== undefined)
            problems.push(`Timeline: step ${phase} has a source but no date`);
          return;
        }
        const date = String(step.date);
        if (!/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(date))
          problems.push(`Timeline: ${name}: a date is "YYYY" or "YYYY-MM"`);
        if (!known(step)) {
          if (step.source === undefined) problems.push(`Timeline: ${name} has no source; give the page that dates it, or leave out the date`);
          sourced(`step ${name}`, step.source);
        }
        if (phase === "completed" && now >= 0 && index > now && steps[now]?.phase === "proposed")
          problems.push(`Timeline: a proposal has no year; leave out completed's date`);
        if (before && date.slice(0, before.date.length) < before.date.slice(0, date.length))
          problems.push(`Timeline: ${name} is before ${before.phase} ${before.date}; steps go in the order they came`);
        before = { phase, date };
      });
    }
  }
  let events: Raw[] | undefined;
  if (Array.isArray(raw.events)) {
    const listed = (research: Raw | undefined) => (Array.isArray(research?.events) ? (research.events as Raw[]) : []);
    const standing = listed(current?.raw);
    const had = [...listed(queued?.raw), ...standing];
    const known = (event: Raw) => had.some((other) => same(other, event));
    const named = (event: Raw) => (event?.id === undefined ? undefined : had.find((other) => other.id === event.id));
    if (raw.events.length > 8 && raw.events.some((event) => !known(event) && !named(event)))
      problems.push(`${raw.events.length} events; at most 8: keep the ones that matter most`);
    if (current) events = (raw.events as Raw[]).filter((event) => !standing.some((other) => same(other, event)));
    for (const event of (raw.events as Raw[]).filter((event) => !known(event))) {
      const title = String(event?.title ?? "");
      const old = named(event);
      if (!title.trim()) problems.push(`An event has no title: ${JSON.stringify(event).slice(0, 120)}`);
      if (old) {
        const changes = ["date", "title", "body", "source"]
          .filter((key) => !same(old[key], event[key]))
          .map((key) =>
            event[key] === undefined ? `${key} taken away` : key === "body" ? "a new body" : `${key} ${old[key] ?? "none"} → ${event[key]}`,
          );
        console.log(`Event "${old.title}" (${old.id}) changes: ${changes.join("; ")}`);
      } else if (event?.id !== undefined)
        problems.push(`Event "${title}": the project has no event "${event.id}"; a new one has no id`);
      else {
        // Without its id, Planfri would leave it as it is.
        const there = had.find(
          (other) =>
            other.id !== undefined &&
            fold(String(other.title)) === fold(title) &&
            String(other.date).slice(0, 4) === String(event?.date).slice(0, 4),
        );
        if (there) problems.push(`Event "${title}" is on Planfri already; to change it, give its id: "id": "${there.id}"`);
      }
      if (/^(byggestart|åpning|åpnet|ferdigstilt)$/i.test(title.trim()))
        problems.push(`Event "${title}" repeats a phase's start; that's a step in "timeline"`);
      if (title.length > 60) problems.push(`Event "${title}" is long (${title.length}); at most 50 characters`);
      for (const key of Object.keys(event ?? {}))
        if (!["id", "date", "title", "body", "source"].includes(key))
          problems.push(`Event "${title}" has an unknown key "${key}"; an event has date, title, body, source`);
      if (event?.source === undefined) problems.push(`Event "${title}" has no source`);
      const page = sourced(`event "${title}"`, event?.source);
      if (typeof event?.body === "string") {
        if (event.source === undefined)
          problems.push(`Event "${title}" has a body but no source to quote`);
        else if (page && !page.text.includes(fold(event.body)))
          problems.push(
            `Event "${title}": its body isn't word for word in its source; copy it from the page: "${event.body.slice(0, 80)}…"`,
          );
      }
    }
  }

  if (Array.isArray(raw.consultations)) {
    const known = (item: Raw) => Array.isArray(was.consultations) && (was.consultations as Raw[]).some((other) => same(other, item));
    for (const item of (raw.consultations as Raw[]).filter((item) => !known(item))) {
      const title = String(item?.title ?? "");
      for (const key of Object.keys(item ?? {}))
        if (!["title", "opened", "deadline", "by", "url", "body"].includes(key))
          problems.push(`Consultation "${title}" has an unknown key "${key}"`);
      if (typeof item?.deadline !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.deadline))
        problems.push(`Consultation "${title}": "deadline" is a day, "YYYY-MM-DD"`);
      if (item?.url === undefined) problems.push(`Consultation "${title}" has no url`);
      const page = sourced(`consultation "${title}"`, item?.url);
      if (typeof item?.body === "string" && page && !page.text.includes(fold(item.body)))
        problems.push(
          `Consultation "${title}": its body isn't word for word in its page: "${item.body.slice(0, 80)}…"`,
        );
    }
  }

  const sources = (raw.sources ?? {}) as Raw;
  const sourcesWere = (was.sources ?? {}) as Raw;
  for (const key of Object.keys(sources))
    if (!sourceKeys.includes(key))
      problems.push(
        `"sources" has a key "${key}"; it has ${sourceKeys.join(", ")}. A step's page goes in its "source"`,
      );
    else if (key !== "description" && sources[key] !== sourcesWere[key])
      sourced(`the ${key}`, sources[key]);

  // A figure needs its page: the budget's (but an estimate's, said so).
  const estimated = typeof raw.budget === "string" && estimatedBudget.test(raw.budget);
  if (raw.budget !== undefined && !estimated && !same(raw.budget, was.budget) && !sources.budget)
    problems.push(`The budget needs the page it's from: "sources": { "budget": "<url>" }`);
  if (raw.plans !== undefined && (!Array.isArray(raw.plans) || !raw.plans.every((plan) => typeof plan === "string")))
    problems.push(`"plans" is a list of plans by name: ["NTP 2025–2036"]`);

  // An estimated budget is said so in the description's last paragraph,
  // a line of its own after the quote's source (or the whole description).
  let description =
    typeof raw.description === "string" && raw.description !== was.description ? raw.description : undefined;
  if (description !== undefined) {
    const last = description.split("\n\n").at(-1) ?? "";
    if (estimateNote.test(last)) {
      if (!estimated) problems.push(`The description notes an estimate, but "budget" isn't "Est. …"`);
      if (last.length > 200 || last.includes("\n"))
        problems.push("The estimate's note is one short line");
      description = description.slice(0, -last.length).replace(/\n+$/, "") || undefined;
    } else if (estimated)
      problems.push(`An estimated budget needs a last line in the description: "Budsjettet er et anslag …"`);
  } else if (estimated && !same(raw.budget, was.budget) && typeof was.description !== "string")
    problems.push(`An estimated budget needs a "description" with its note: "Budsjettet er et anslag …"`);

  if (description !== undefined) {
    const paragraphs = description.split("\n\n");
    const source = paragraphs.pop() ?? "";
    if (!/^\(Fra .+\)$/.test(source))
      problems.push(`The description ends with its source as a paragraph of its own: "(Fra Bane NOR)"`);
    if (sources.description === undefined)
      problems.push(`The description has no page: "sources": { "description": "<url>" }`);
    const quoted = sourced("the description", sources.description);
    const found = paragraphs.map((paragraph) =>
      pages.find((page) => page.text.includes(fold(paragraph))),
    );
    found.forEach((page, i) => {
      if (!page)
        problems.push(
          `Description paragraph ${i + 1} isn't word for word in any page read today; copy it from the page: "${paragraphs[i].slice(0, 80)}…"`,
        );
    });
    const from = [...new Set(found.filter((page) => page).map((page) => page!.url))];
    if (from.length > 1) problems.push("The description quotes more than one page; keep to one");
    if (quoted && !paragraphs.every((paragraph) => quoted.text.includes(fold(paragraph))))
      problems.push(`The description isn't word for word in its source, ${quoted.url}`);
  }

  let point: [number, number] | undefined;
  if (raw.point !== undefined)
    problems.push(`"point" is looked up from "address"; leave it out`);
  if (raw.geometry !== undefined)
    problems.push(`"geometry" is built from "drawing"; leave it out`);
  if (raw.address !== undefined) {
    if (raw.programme === true) problems.push(`A programme has no "address"`);
    if (raw.shape === "line") problems.push(`A line has no "address"; leave it out`);
    if (raw.drawing !== undefined)
      problems.push(`"address" and "drawing" both place it; keep "drawing" ({ "building": "…" } or { "dot": "…" })`);
    const found =
      typeof raw.address === "string" && raw.address.trim()
        ? await locateAddress(raw.address.trim())
        : `"address" is a street address: "Kirkegata 3, 1530 Moss"`;
    if (typeof found === "string") problems.push(found);
    else {
      point = found.point;
      console.log(`Address: ${found.name} (${point[0]}, ${point[1]})`);
    }
  }

  const distinct = Array.isArray(raw.distinct) ? raw.distinct.filter((id): id is string => typeof id === "string") : [];
  if (raw.distinct !== undefined && (!Array.isArray(raw.distinct) || distinct.length !== raw.distinct.length))
    problems.push(`"distinct" is a list of project ids: ["prosjekt-1a2b3c4d"]`);
  // One waiting in Forslag keeps the drawing it has.
  if (!projectId && !queued && raw.programme !== true && raw.drawing === undefined && raw.address === undefined)
    problems.push(`A new project needs a "drawing": with nothing better, { "dot": "<place>" } about where it is`);

  if (!projectId) {
    const title = fold(String(raw.title ?? "")).trim();
    const namesake = title && (await planfriProjects(site)).find((other) => fold(other.title).trim() === title);
    if (namesake)
      problems.push(
        `Planfri has a «${namesake.title}» (${namesake.id}): if it's the same project, send changes to that (show ${namesake.id} --out <file>); if it's another, name this one so they're told apart: "Mjøsbrua (1985)"`,
      );
  }

  let drawn: Drawn | undefined;
  const timeline = (Array.isArray(raw.timeline) ? raw.timeline : Array.isArray(was.timeline) ? was.timeline : []) as Raw[];
  const now = timeline.find((step) => step?.now === true)?.phase;
  if (raw.drawing !== undefined) {
    if (raw.programme === true || was.programme === true)
      problems.push(`A programme has no drawing of its own: its sections have`);
    const facts: DrawingFacts = {
      title: result.patch.title ?? str(was.title) ?? "",
      partOf: str(raw.partOf) ?? str(was.partOf),
      categories: result.patch.categories ?? (was.categories as string[] | undefined) ?? [],
      city: result.patch.city ?? str(was.city) ?? "",
      phase: typeof now === "string" ? (now as DrawingFacts["phase"]) : undefined,
      distinct,
    };
    const spec = readDrawingSpec(raw.drawing, facts.categories);
    if ("error" in spec) problems.push(spec.error);
    else if (spec.method !== "dot" && raw.shape !== undefined)
      problems.push(`"shape" comes from the drawing; leave it out`);
    else {
      const resolved = await resolveDrawing(spec, facts, { site, except: str(current?.raw.project), folder });
      if ("error" in resolved) problems.push(`Drawing: ${resolved.error}`);
      else {
        const { drawing, assessment } = resolved;
        const how = drawingSummary(drawing, assessment.size);
        const preview = await renderPreview(resolved, facts.title || "Tegning").catch(
          (error: Error) => `(no preview: ${error.message})`,
        );
        const lines = [
          ...(resolved.report ?? []),
          ...(resolved.overlay
            ? [
                drawing.parts.some((part) => part.kind === "plan")
                  ? `  The drawing laid on the map (look at it: its roads, tracks and shores should lie on the map's): ${resolved.overlay}`
                  : `  The line on the map, up close: ${resolved.overlay}`,
              ]
            : []),
          `Drawing: ${drawing.shape}, ${drawing.points.length} points. ${how}`,
          ...drawing.places.map((place) => `  «${place.asked}» → ${place.found}${place.detail ? ` (${place.detail})` : ""}`),
          ...(resolved.regions.length ? [`  In ${[...new Set(resolved.regions.map((r) => `${r.municipality} (${r.county})`))].join(", ")}`] : []),
          ...drawing.notes.map((note) => `  Note: ${note}`),
          ...assessment.overlaps
            .slice(0, 5)
            .map((overlap) => `  Along Planfri's «${overlap.title}» (${overlap.id}), ${Math.round(overlap.share * 100)} %`),
          `  Grade: ${assessment.grade}${
            assessment.grade === "sure"
              ? ""
              : assessment.grade === "likely"
                ? " — good enough to publish; better if one of these is quickly mended"
                : " — good enough to publish if there's nothing better to draw it from"
          }`,
          ...assessment.issues.map((issue) => `  - ${issue.text}`),
          `  Preview: ${preview}`,
        ];
        console.log(lines.join("\n"));
        // What Planfri would refuse it for.
        const change = Boolean(projectId);
        const copies = change ? [] : mayBeSame(assessment.overlaps, distinct);
        for (const problem of drawingProblems(
          {
            title: facts.title,
            categories: facts.categories,
            city: facts.city,
            geometry: drawing.points,
            geometryType: drawing.shape === "line" ? "line" : "area",
          },
          [],
          placesNear,
          { change },
        ))
          problems.push(`Drawing: ${problem}`);
        for (const copy of copies)
          problems.push(
            `Drawing: it lies where Planfri's «${copy.title}» (${copy.id}) does. Look at that one (show ${copy.id}): if it's the same project, send what's new as changes to it instead; if it's another (what stood there before, a later rebuild), say so with "distinct": ["${copy.id}"]`,
          );
        drawn = {
          shape: drawing.shape,
          points: drawing.points,
          grade: assessment.grade,
          how,
          issues: assessment.issues.map((issue) => issue.text),
          // OpenStreetMap's ids only: a layer's URL or an NVDB id isn't one.
          osm: [...new Set(drawing.parts.flatMap((part) => part.ids))].filter((id) => /^[nwr]\d{1,12}$/.test(id)).slice(0, 40),
        };
      }
    }
  }

  let sections: Raw[] | undefined;
  if (raw.crossSections !== undefined && !same(raw.crossSections, was.crossSections)) {
    // Cut across the line Planfri has, or the one drawn just now.
    const there = projectId ? (await planfriProjects(site)).find((other) => other.id === (current?.raw.project ?? projectId)) : undefined;
    const title = result.patch.title ?? str(was.title) ?? "";
    const geometry = drawn?.shape === "line" ? drawn.points : (there?.geometry ?? []);
    const reviewed = await reviewSections(
      raw.crossSections,
      Array.isArray(was.crossSections) ? (was.crossSections as Raw[]) : [],
      {
        site,
        title,
        city: result.patch.city ?? str(was.city),
        categories: result.patch.categories ?? (was.categories as string[] | undefined) ?? [],
        geometry,
        geometryType: drawn ? (drawn.shape === "line" ? "line" : "area") : (there?.geometryType ?? "line"),
        completed: now === "completed",
      },
      { problems, saidIn: (url) => pageAt(url)?.text },
    );
    if (reviewed.changed.length && !problems.length) {
      const read = readRawInput(JSON.stringify({ planfri: 2, crossSections: reviewed.sections }), blank);
      for (const warning of "error" in read ? [read.error] : read.warnings) problems.push(`Planfri: ${warning}`);
      const preview = await sectionsPreview(reviewed.changed, geometry, title).catch((error: Error) => `(no preview: ${error.message})`);
      console.log(`  Sections drawn (look at them beside the plan: the strips' order, widths and ways, and which side is which): ${preview}`);
    }
    sections = reviewed.sections;
  }

  let mapDrawing: Raw | null | undefined;
  if (raw.mapDrawing !== undefined && !same(raw.mapDrawing, was.mapDrawing)) {
    const there = projectId ? (await planfriProjects(site)).find((other) => other.id === (current?.raw.project ?? projectId)) : undefined;
    const facts: DrawFacts = {
      id: str(current?.raw.project),
      title: result.patch.title ?? str(was.title) ?? "",
      city: result.patch.city ?? str(was.city) ?? "",
      status: statusOf(now),
      geometry: drawn?.points ?? there?.geometry ?? (point ? [point] : []),
      geometryType: drawn ? (drawn.shape === "line" ? "line" : "area") : (there?.geometryType ?? "area"),
      sections: standingSections(sections ?? was.crossSections, was.crossSections),
      // A suggestion that changes a project is what it does to that one's.
      had: standingDrawing(current?.raw ?? was),
    };
    const reviewed = await reviewMapDrawing(raw.mapDrawing, facts, { site, folder, problems, opened: (url) => Boolean(pageAt(url)) });
    // A new project waiting is replaced by what's sent: all of its drawing goes.
    mapDrawing = reviewed && queued && !current ? { ...reviewed.whole, remove: ["*"] } : (reviewed?.step ?? null);
  }

  if (raw.photos !== undefined && !same(raw.photos, was.photos))
    await reviewPhotos(raw.photos, Array.isArray(was.photos) ? (was.photos as Raw[]) : [], { problems, folder });

  if (problems.length) console.log(problems.map((problem) => `- ${problem}`).join("\n"));
  return problems.length
    ? false
    : { point, drawn, events, sections, mapDrawing, project: str(current?.raw.project), suggestion: suggestionId };
}

const statusOf = (phase: unknown): Status => statusOrder.find((status) => status === phase) ?? "proposed";
/** The sections a file or a project has, those of them already placed. */
const standingSections = (value: unknown, was: unknown) => {
  const had = Array.isArray(was) ? readSections(was, [], () => {}) : [];
  return Array.isArray(value) ? readSections(value, had, () => {}) : had;
};
const standingDrawing = (research: Raw) => (isObject(research.mapDrawing) ? readDrawing(research.mapDrawing, undefined, standingSections(research.crossSections, undefined), () => {}) : undefined);

/** What was made of a map drawing, told: the elements, where roads meet, and what looks wrong. */
function tellDrawing(made: DrawnMap, had: DrawFacts["had"]) {
  const { drawing, said, advice, places, plans } = made;
  console.log(
    [
      `Map drawing: ${drawing ? mapDrawingSummary(drawing) : "none"}${had ? ` (${drawingChange(had, drawing) || "nothing changed"})` : ""}`,
      // How it was fitted, once; then in a line.
      ...Object.entries(plans).flatMap(([name, { report, known }]) => (known ? [`  Plan «${name}»: ${report[0]?.trim() ?? "as before"}`] : [`  Plan «${name}»:`, ...report.map((line) => `    ${line.trim()}`)])),
      ...(drawing ? drawingListed(drawing, had && made.made.size ? made.made : undefined) : []),
      ...places.map(({ name, at }) => `  «${name}» is ${at.join(", ")}`),
      ...said.map((line) => `  ${line}`),
      ...(advice.length ? ["  Look again:", ...advice.map((line) => `  - ${line}`)] : []),
    ].join("\n"),
  );
}

/** The map drawing's share of the check: worked out, its source opened, held to what Planfri takes, and pictured. */
async function reviewMapDrawing(value: unknown, facts: DrawFacts, { site, folder, problems, opened }: { site: string; folder: string; problems: string[]; opened: (url: string) => boolean }): Promise<{ /** What it changes. */ step: Raw; whole: Raw } | null> {
  if (value === null) return null;
  const made = await resolveRecipe(value, facts, { site, folder });
  problems.push(...made.problems, ...made.warnings.map((warning) => `Map drawing: ${warning}`));
  const source = isObject(value) ? value.source : undefined;
  if (typeof source === "string" && source !== facts.had?.source && !opened(source)) problems.push(`Map drawing: its source isn't a page or a plan you opened today (read it, or open it with plan): ${source}`);
  // Read off OpenStreetMap or laid out from its sections it stands on those.
  if (!source && !facts.had?.source && isObject(value) && !value.start) problems.push(`Map drawing: needs the page or plan that shows it: "source"`);
  const { drawing } = made;
  const whole = drawing && mapDrawingSchema.safeParse(drawing);
  if (whole && !whole.success) problems.push(...whole.error.issues.slice(0, 5).map((issue) => `Map drawing: ${issue.path.join(".")}: ${issue.message}`));
  tellDrawing(made, facts.had);
  if (drawing) console.log(`  Map drawing, from above (look at it, beside the plan with draw --plan): ${await drawPicture(facts, made, site).catch((error: Error) => `(no picture: ${error.message})`)}`);
  if (drawing && !Object.keys(made.step).length) problems.push("Map drawing: nothing in it differs from what the project has");
  return { step: made.step, whole: writeDrawing(drawing) ?? {} };
}

/** A project as `draw` needs it: from this worktree's database, or from the site. */
async function drawFacts(id: string, site: string, local: boolean): Promise<DrawFacts | undefined> {
  if (local) {
    const { Database } = await import("bun:sqlite");
    const db = new Database(join(import.meta.dir, "..", "local.db"), { readonly: true });
    const row = db.query("select data from project where id = ?").get(id) as { data: string } | null;
    db.close();
    if (!row) return undefined;
    const { title, city, status, geometry, geometryType, crossSections: sections = [], mapDrawing: had } = JSON.parse(row.data) as Project;
    return { id, title, city, status, geometry, geometryType, sections, had };
  }
  const [current, all] = [await currentResearch(site, id), await planfriProjects(site)];
  const there = all.find((other) => other.id === (current?.raw.project ?? id));
  if (!current) return undefined;
  const steps = (Array.isArray(current.raw.timeline) ? current.raw.timeline : []) as Raw[];
  return {
    id: String(current.raw.project),
    title: str(current.raw.title) ?? "",
    city: str(current.raw.city) ?? "",
    status: statusOf(steps.find((step) => step?.now === true)?.phase),
    geometry: there?.geometry ?? [],
    geometryType: there?.geometryType ?? "area",
    sections: standingSections(current.raw.crossSections, undefined),
    had: standingDrawing(current.raw),
  };
}

/** `draw`: a map drawing worked out and pictured, without being sent (scripts/research-draw.ts). */
async function drawCommand(args: string[]) {
  const local = args.includes("--local");
  const [at, reach, out, project] = [option(args, "--at"), option(args, "--reach"), option(args, "--out"), option(args, "--project")];
  const plan = args[args.indexOf("--plan") + 1];
  const planned = args.includes("--plan");
  const named_ = planned && plan && !plan.startsWith("--") && !existsFile(plan) && !/^prosjekt-/.test(plan) ? plan : undefined;
  const [target] = args.filter((arg) => !arg.startsWith("--") && arg !== named_);
  if (!target) {
    console.error('Usage: draw <file.json|project id> [--at <lat,lng|"350 m"|a place of the recipe|an element>] [--reach <m>] [--section] [--plan [<name>]] [--air] [--map] [--ways] [--no-labels] [--dark] [--plain] [--out <png>] [--write]');
    process.exit(1);
  }
  const [ways, bare] = [args.includes("--ways"), args.includes("--no-labels")];
  const site = local ? "http://localhost:3000" : productionSite;
  const file = existsFile(target) ? target : undefined;
  const research = file ? await readResearch(file) : { raw: {} as Raw };
  if ("error" in research) {
    console.log(research.error);
    process.exit(1);
  }
  const { raw } = research;
  const id = project ?? str(raw.project) ?? (file ? undefined : target);
  const standing = id ? await drawFacts(id, site, local) : undefined;
  if (id && !standing) {
    console.log(`No project "${id}" ${local ? "in local.db" : "on Planfri"} (an id, from: find <words>)`);
    process.exit(1);
  }
  // One not on Planfri yet has no line but the places it's said by.
  const facts: DrawFacts = standing ?? { title: str(raw.title) ?? "", city: str(raw.city) ?? "", status: "planned", geometry: [], geometryType: "area", sections: [] };
  if (raw.crossSections) facts.sections = standingSections(raw.crossSections, undefined).length ? standingSections(raw.crossSections, writeSectionsOf(facts)) : facts.sections;
  const folder = file ? dirname(resolvePath(file)) : process.cwd();
  const made = raw.mapDrawing === undefined ? await storedDrawing(facts, site) : await resolveRecipe(raw.mapDrawing, facts, { site, folder });
  tellDrawing(made, raw.mapDrawing === undefined ? undefined : facts.had);
  const wrong = [...made.problems, ...made.warnings];
  if (wrong.length) console.log(wrong.map((line) => `- ${line}`).join("\n"));
  if (args.includes("--write") && file && made.drawing) {
    // Its plans stay, for it to be held to.
    raw.mapDrawing = { ...(isObject(raw.mapDrawing) && raw.mapDrawing.plans ? { plans: raw.mapDrawing.plans } : {}), ...writeDrawing(made.drawing) };
    writeFileSync(file, formatResearch(raw));
    console.log(`Written in ${file}, in plain coordinates.`);
  }
  let spot: Point | undefined;
  if (at) {
    const pair = at.replace(/[[\]\s]/g, "").split(",").map(Number);
    if (inNorway(pair)) spot = pair;
    else {
      const element = made.drawing && [...made.drawing.roads.map(({ id, line }) => ({ id, at: line[Math.floor(line.length / 2)] })), ...(made.drawing.areas ?? []).map(({ id, ring }) => ({ id, at: ring[0] })), ...(made.drawing.lines ?? []).map(({ id, line }) => ({ id, at: line[0] })), ...(made.drawing.things ?? [])].find(({ id }) => id === at || id.slice(2) === at);
      spot = made.places.find(({ name }) => name === at)?.at ?? made.drawing?.views?.find(({ name }) => name === at)?.at ?? element?.at;
      // Else as a recipe says a place: a distance along the line, or a street that crosses it.
      if (!spot) spot = (await resolveRecipe({ places: { at: { on: "line", along: at } } }, facts, { site, folder })).places[0]?.at;
      if (!spot) {
        console.log(`--at: found no place "${at}": "lat,lng", "350 m" along the line, a street that crosses it, one of the recipe's places, or an element's id`);
        process.exit(1);
      }
    }
  }
  if (args.includes("--section")) {
    const cut = spot ? sectionAt(facts, made, spot) : "say where with --at";
    console.log(typeof cut === "string" ? `--section: ${cut}` : `A cross-section there, for "crossSections" (give it a name and, for today's street, "before": "osm"):\n${JSON.stringify(cut)}`);
  }
  const beside = (["plan", "air", "map"] as const).filter((what) => args.includes(`--${what}`));
  console.log(await drawPicture(facts, made, site, { at: spot, reach: reach ? Number(reach) : undefined, out, dark: args.includes("--dark"), plain: args.includes("--plain"), bare, ways, beside, plan: named_ }));
  if (!made.drawing && raw.mapDrawing === undefined) await tellComing(facts, site);
}
/** What OpenStreetMap has coming along a road that isn't drawn: the easiest drawing there is. */
async function tellComing({ id, geometry, geometryType, title }: Pick<DrawFacts, "id" | "geometry" | "geometryType" | "title">, site: string) {
  if (geometryType !== "line" || geometry.length < 2) return;
  const count = await Promise.race([comingAlong({ id, geometry }, site).catch(() => undefined), Bun.sleep(25_000)]);
  if (count) console.log(`OpenStreetMap has ${count} coming roads along «${title}», under construction or proposed: "mapDrawing": { "start": "osm" } draws them`);
}
const writeSectionsOf = ({ sections }: DrawFacts) => writeSections(sections);
const existsFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const photoKeys = ["url", "source", "credit", "date", "alt"];
const httpsAddress = /^https:\/\/[^\s/]+\.\S+$/;
const lowerFold = (text: string) => fold(text).toLocaleLowerCase("nb");

/**
 * The photos' share of the check: each new one a picture `photos` found on
 * its `source`, free to use, credited as that page credits it, large enough
 * (a new cover landscape and 1200 pixels wide). Draws them on one sheet in
 * the order they'll be in, the project's photos the list leaves out after
 * it, for the agent to look at.
 */
async function reviewPhotos(value: unknown, was: Raw[], { problems, folder }: { problems: string[]; folder: string }) {
  if (!Array.isArray(value)) {
    problems.push(`"photos" is a list, the cover first: [{ "url", "source", "credit", "date", "alt" }]`);
    return;
  }
  const items = value as Raw[];
  const known = (item: Raw) => was.find((other) => other.url === item?.url);
  const left = was.filter((other) => !items.some((item) => item?.url === other.url));
  const fresh = items.filter((item) => !known(item));
  if (fresh.length > 5) problems.push(`${fresh.length} new photos; at most 5 at a time: the best ones`);
  if (items.length + left.length > 21) problems.push(`${items.length + left.length} photos; a project has at most 21`);
  const sheet: { bytes: Uint8Array; label: string }[] = [];
  const seen = new Map<string, number>();
  for (const [index, item] of items.entries()) {
    const name = `Photo ${index + 1}${index ? "" : " (the cover)"}`;
    for (const key of Object.keys(item ?? {}))
      if (!photoKeys.includes(key)) problems.push(`${name} has an unknown key "${key}"; a photo has ${photoKeys.join(", ")}`);
    const url = str(item?.url);
    const onPlanfri = known(item);
    if (!url || (!onPlanfri && !httpsAddress.test(url))) {
      problems.push(`${name}: "url" is the picture's https address, as photos lists it`);
      continue;
    }
    const source = str(item.source);
    const credit = str(item.credit)?.trim();
    if (source !== undefined && !httpsAddress.test(source)) problems.push(`${name}: "source" is an https page`);
    if (item.date !== undefined && !/^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(String(item.date)))
      problems.push(`${name}: a date is "YYYY", "YYYY-MM" or "YYYY-MM-DD"`);
    if (typeof item.alt === "string" && item.alt.length > 300) problems.push(`${name}: "alt" is a short phrase`);
    if (onPlanfri) {
      // Planfri's own: only its words may change, and its credit stays.
      if (onPlanfri.credit && !credit) problems.push(`${name}: keep its credit`);
      const picture = await fetchPicture(url);
      if (!("error" in picture)) sheet.push({ bytes: picture.bytes, label: `${index + 1}${index ? "" : " · cover"} · on Planfri` });
      continue;
    }
    if (!source) problems.push(`${name} has no "source": the page it's on, as photos lists it`);
    if (!credit) problems.push(`${name} has no "credit": whom the page credits, else the page's owner (the developer)`);
    const blocked = unfree(url) ?? (source ? unfree(source) : undefined);
    if (blocked) problems.push(`${name}: ${blocked}`);
    const listing = source ? recordedListing(source) : undefined;
    const found = listing && foundOn(listing, url);
    if (source && !listing) problems.push(`${name}: run photos ${source} first; a photo is one its source shows`);
    else if (listing && !found)
      problems.push(`${name} isn't among the pictures photos found on ${source}; copy its "url" from that list`);
    if (found && (found.licence !== undefined || /wiki[mp]edia\.org/.test(found.page)) && unfreeLicence(found.licence))
      problems.push(`${name}: its licence (${found.licence ?? "none given"}) isn't free; take another`);
    if (found?.credit && credit && !lowerFold(found.credit).includes(lowerFold(credit)) && !lowerFold(credit).includes(lowerFold(found.credit)))
      problems.push(`${name}: its page credits «${found.credit}»; give that as its credit`);
    const picture = await fetchPicture(url, source);
    if ("error" in picture) {
      problems.push(`${name}: can't fetch it (${picture.error})`);
      continue;
    }
    const hash = createHash("sha1").update(picture.bytes).digest("hex");
    if (seen.has(hash)) problems.push(`${name} is the same picture as photo ${seen.get(hash)}`);
    seen.set(hash, index + 1);
    const { width, height } = picture;
    if (index === 0) {
      if (width < 1200)
        problems.push(`${name} is ${width}×${height}; a cover is at least 1200 pixels wide: a larger size of it, or another photo first`);
      if (width < height * 1.2)
        problems.push(`${name} is ${width}×${height}; a cover is landscape (wider than 6:5): another photo first`);
    } else if (Math.max(width, height) < 800)
      problems.push(`${name} is ${width}×${height}; a photo is at least 800 pixels on its long edge`);
    sheet.push({ bytes: picture.bytes, label: `${index + 1}${index ? "" : " · cover"} · ${width}×${height} · ${credit ?? "no credit"}` });
  }
  // What the project has that the list leaves out follows it, as it was.
  for (const [i, other] of left.entries()) {
    const picture = typeof other.url === "string" ? await fetchPicture(other.url) : undefined;
    if (picture && !("error" in picture))
      sheet.push({ bytes: picture.bytes, label: `${items.length + i + 1} · on Planfri, kept` });
  }
  if (!sheet.length) return;
  const file = await contactSheet(sheet, join(folder, "photos.jpg"));
  console.log(`Photos, in the order they'll be in (look at them: the first is the cover, and each must show the project): ${file}`);
}

/** Whether a photo's address is one on Planfri (or on a dev server, as `show --local` writes it). */
function onPlanfri(url: string, site: string) {
  if (url.startsWith("/")) return true;
  try {
    const { host, pathname } = new URL(url);
    return (
      (uploadedPhoto.test(pathname) || pathname.startsWith("/images/")) &&
      (host === new URL(site).host || /(^|\.)planfri\.no$/.test(host) || /(^|\.)localhost(:\d+)?$/.test(host))
    );
  } catch {
    return false;
  }
}

/** Copies a photo to Planfri (shrunk, as WebP) and gives its address there. */
async function uploadPhoto(site: string, url: string, referrer?: string): Promise<{ src: string } | { error: string }> {
  const picture = await fetchPicture(url, referrer);
  if ("error" in picture) return picture;
  const sent = await uploadWebp(site, await uploadable(picture.bytes));
  return "error" in sent ? sent : { src: `${site}${sent.src}` };
}

/** Uploads a WebP picture as "Agent"; `src` is its address on the site. */
async function uploadWebp(site: string, bytes: Uint8Array): Promise<{ src: string } | { error: string }> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "image/webp" }), "picture.webp");
  const response = await fetch(`${site}/api/agent/uploads`, {
    method: "POST",
    headers: { Authorization: `Bearer ${agentToken(site !== productionSite)}` },
    body: form,
  }).catch((error: Error) => ({ error: error.message }) as const);
  if ("error" in response) return response;
  const body = (await response.json().catch(() => ({}))) as { src?: string; error?: string };
  return response.ok && body.src ? { src: body.src } : { error: body.error ?? `HTTP ${response.status}` };
}

/** The line an estimated budget adds to the description. */
const estimateNote = /^Budsjettet er et anslag\b/;

/** Planfri, or with `--local` this worktree's dev server (one of its own, stopped on exit, if Preview isn't serving it). */
const productionSite = "https://www.planfri.no";
async function siteFor(local: boolean) {
  if (!local) return productionSite;
  return (await devServer(worktree(import.meta.dir))).url;
}

/**
 * `find` and `show`: what Planfri already has, through its MCP server's
 * `search_projects` (a line per project, with its id) and `get_project`:
 * one as research JSON, every value with its page, to correct in place
 * (`--out <file>` writes it there), or as Markdown (`--md`).
 */
async function lookupCommand(command: "find" | "show", args: string[]) {
  const local = args.includes("--local");
  const place = option(args, "--place");
  const out = option(args, "--out");
  const withoutSections = command === "find" && args.includes("--without-sections");
  const words = args.filter((arg) => !arg.startsWith("--")).join(" ").trim();
  if (!words && !place && !withoutSections) {
    console.error(command === "find" ? "Usage: find <words> [--place <county or city>] [--without-sections]" : "Usage: show <id or address> [--out <file>] [--md]");
    process.exit(1);
  }
  const site = await siteFor(local);
  // A suggestion waiting in Forslag, by its id (from `queue`).
  if (command === "show" && /^[\da-f]{8}-[\da-f]{4}-/i.test(words)) {
    const queued = await currentSuggestion(site, words);
    if (!queued) {
      console.log(`No suggestion "${words}" waiting in Forslag (see: queue)`);
      process.exit(1);
    }
    if (out && queued.research) {
      writeFileSync(out, queued.research);
      console.log(`${queued.head}\nWritten to ${out}: correct what's wrong or missing there, then check it.`);
    } else console.log(`${queued.head}\n${queued.research ?? queued.text ?? ""}`);
    return;
  }
  if (command === "show" && !args.includes("--md")) {
    const current = await currentResearch(site, words);
    if (!current) {
      console.log(`No project "${words}" on Planfri (find it with: find <words>)`);
      process.exit(1);
    }
    const json = formatResearch(current.raw);
    if (out) {
      writeFileSync(out, json);
      console.log(`${current.head}\nWritten to ${out}: correct what's wrong or missing there, then check it.`);
    } else console.log(`${current.head}\n${json}`);
    const there = !current.raw.mapDrawing && ["Vei", "Samferdsel"].some((one) => (current.raw.categories as string[] | undefined)?.includes(one)) ? (await planfriProjects(site)).find(({ id }) => id === current.raw.project) : undefined;
    if (there) await tellComing(there, site);
    return;
  }
  const body = await mcp(
    site,
    command === "find" ? "search_projects" : "get_project",
    command === "find" ? { query: words || undefined, place, limit: withoutSections ? 200 : 15, ...(withoutSections && { missing: "cross_sections" }) } : { id: words },
  );
  console.log(body.result?.content?.[0]?.text ?? body.error?.message ?? "No answer from Planfri");
  if (body.error || body.result?.isError || !body.result) process.exit(1);
}

async function osmCommand(args: string[]) {
  const near = option(args, "--near");
  const local = args.includes("--local");
  const words = args.filter((arg) => !arg.startsWith("--")).join(" ").trim();
  if (!words) {
    console.error("Usage: bun scripts/research.ts osm <name> [--near <place>]");
    process.exit(1);
  }
  try {
    console.log(await searchOsm(words, { near, site: await siteFor(local) }));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

/**
 * A plan's page opened, kept for `check` beside the pages `read` fetched:
 * its address, what its text says, and that it was looked at as a picture,
 * whose measures no text need say (`seenAsPicture`).
 */
function noteOpened(source: string, said: string) {
  if (!/^https?:\/\//.test(source)) return;
  const url = source.replace(/#.*$/, "");
  const file = join(pagesDir, `plan-${createHash("sha1").update(url).digest("hex").slice(0, 12)}.txt`);
  mkdirSync(pagesDir, { recursive: true });
  let kept = url;
  try {
    if (Date.now() - statSync(file).mtimeMs < 86_400_000) kept = readFileSync(file, "utf8");
  } catch {}
  writeFileSync(file, kept.includes(said) ? kept : `${kept}\n${said}`);
}

/** `street`: the project's street today, where its lanes change (scripts/research-street.ts). */
async function streetCommand(args: string[]) {
  const local = args.includes("--local");
  const at: string[] = [];
  while (args.includes("--at")) at.push(option(args, "--at")!);
  const out = option(args, "--out");
  const [id] = args.filter((arg) => !arg.startsWith("--"));
  if (!id) {
    console.error('Usage: street <project id> [--at "0.35 km"|"Helgesens gate|Sannergata"|<place>]... [--out <map.png>]');
    process.exit(1);
  }
  const site = await siteFor(local);
  const project = (await planfriProjects(site)).find((other) => other.id === id);
  if (!project || project.geometryType !== "line" || project.geometry.length < 2) {
    console.log(project ? `«${project.title}» isn't drawn as a line: it has no street to read` : `No drawn project "${id}" on Planfri (an id, from: find <words>)`);
    process.exit(1);
  }
  if (out) console.log(await streetMap(project.title, project.geometry, site, at, out));
  await streetReport(site, project.title, project.geometry, at);
}

async function planCommand(args: string[]) {
  const out = option(args, "--out");
  const page = Number(option(args, "--page") ?? 0);
  const crop = option(args, "--crop");
  const find = option(args, "--find");
  const from = Number(option(args, "--from") ?? 1);
  const thumbs = args.includes("--pages");
  const textOnly = args.includes("--text");
  const [source] = args.filter((arg) => !arg.startsWith("--"));
  if (!source) {
    console.error(
      "Usage: bun scripts/research.ts plan <url|file> [--page N] [--out <view.png>] [--crop x0,y0,x1,y1] | plan <url|file> --find <words> | plan <url|file> --pages [--from N] --out <sheet.png>",
    );
    process.exit(1);
  }
  try {
    if (find) return console.log(await planPages(source, find.split(",").map((word) => word.trim()).filter(Boolean)));
    if (textOnly) {
      const said = await planText(source, page || undefined);
      noteOpened(source, said);
      return console.log(said);
    }
    if (thumbs) {
      if (!out) throw new Error("--pages needs --out <sheet.png>");
      return console.log(await planThumbnails(source, from, out));
    }
    const plan = await loadPlan(source, page || undefined);
    noteOpened(source, `${seenAsPicture}\n${plan.dpi ? await planText(source, plan.page) : ""}`);
    if (plan.pages > 1 && !page && !/#page=/i.test(source))
      console.log(`${plan.pages} pages; page 1 shown. Find the map with --find <words> or --pages, then --page N.`);
    const view = await planView(plan, out ?? join(dirname(plan.png), "view.png"), crop?.split(",").map(Number) as [number, number, number, number] | undefined);
    console.log(
      `${view.out}  (drawing ${plan.width}×${plan.height} px${plan.dpi ? `, rendered at ${plan.dpi} dpi` : ""}; shows ${view.shown.join(",")}; grid every ${view.step} px of the drawing)`,
    );
    console.log(`Spots on it are the drawing's pixels, as the grid labels them: "plan": "${source}"${plan.pages > 1 ? `, "page": ${plan.page}` : ""}`);
    if (await isBlank(plan)) console.log("This page came out blank: try another (--pages shows them small), or another copy of the file");
    if (plan.georef)
      console.log(
        `It prints its coordinates (${plan.georef.labels} read, ${plan.georef.projections.length === 1 ? plan.georef.projections[0] : "projection from where it lands"}): it needs no "control"`,
      );
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

async function mapCommand(args: string[]) {
  const out = option(args, "--out");
  const km = Number(option(args, "--km") ?? 1);
  const places = args.filter((arg) => !arg.startsWith("--"));
  if (!out || !places.length) {
    console.error('Usage: bun scripts/research.ts map <place> [<place>…] [--km 1] --out <map.png>   (a place, "Name, Municipality", an address or "lat,lng")');
    process.exit(1);
  }
  const points: Point[] = [];
  for (const name of places) {
    const coords = name.split(",").map(Number);
    if (coords.length === 2 && coords.every(Number.isFinite)) {
      points.push(coords as Point);
      continue;
    }
    const address = /\d/.test(name) ? await locateAddress(name) : null;
    if (address && typeof address !== "string") {
      console.log(`  ${name} → ${address.name}`);
      points.push(address.point);
      continue;
    }
    const found = await findPlace(name, { kind: "any" });
    if ("error" in found) {
      console.error(found.error);
      process.exit(1);
    }
    console.log(`  ${name} → ${found.found} (${found.detail ?? ""})`);
    points.push(found.point);
  }
  const view = await mapView(points, out, { km });
  console.log(`${view.out}  (zoom ${view.zoom.toFixed(1)}, ${Math.round(view.metresPer100)} m per 100 px; spots on it: "map": "${out}", [x, y] as its grid labels them)`);
}

async function inksCommand(args: string[]) {
  const page = Number(option(args, "--page") ?? 0) || undefined;
  const [source, ...spots] = args.filter((arg) => !arg.startsWith("--"));
  if (!source || !spots.length) {
    console.error("Usage: bun scripts/research.ts inks <url|file> x,y [x,y…] [--page N]");
    process.exit(1);
  }
  const plan = await loadPlan(source, page);
  console.log((await inksAt(plan, spots.map((spot) => spot.split(",").map(Number) as [number, number]))).join("\n"));
}

/**
 * `photos`: the pictures a page shows, each with what a photo in the
 * research needs (its address, page and credit), and a sheet of them,
 * small and numbered, to look at.
 */
async function photosCommand(args: string[]) {
  const out = option(args, "--out");
  const url = args.find((arg) => !arg.startsWith("--"));
  if (!url) {
    console.error("Usage: bun scripts/research.ts photos <page url> [--out <jpg>]");
    process.exit(1);
  }
  const blocked = unfree(url);
  if (blocked) {
    console.log(`Not listed: ${blocked}.`);
    process.exit(1);
  }
  const listing = await findPhotos(url);
  if ("error" in listing) {
    console.log(`(not read: ${listing.error})`);
    process.exit(1);
  }
  const photos = listing.photos.slice(0, 24);
  if (!photos.length) {
    console.log(
      `No photos on ${url} (pictures under 500 pixels, logos and icons are left out). If the page draws its pictures with JavaScript, try the developer's news or press page, or Wikipedia.`,
    );
    return;
  }
  console.log(
    `${listing.title ? `${listing.title}\n` : ""}${listing.photos.length} pictures${listing.photos.length > photos.length ? ` (the first ${photos.length} shown)` : ""}:`,
  );
  const sheet: { bytes: Uint8Array; label: string }[] = [];
  for (const [i, photo] of photos.entries()) {
    // Measured as fetched: what a page says of a size may not hold. Of
    // Wikimedia's, only a small one is, and `check` measures those picked.
    const small = smaller(photo);
    const picture = await fetchPicture(small, photo.page);
    const { width, height } = "error" in picture || small !== photo.url ? photo : picture;
    const notFree =
      unfree(photo.url) ?? (photo.licence !== undefined && unfreeLicence(photo.licence) ? "its licence isn't free" : undefined);
    const lines = [
      `[${i + 1}] ${width}×${height}${width < height * 1.2 ? " (not landscape)" : ""}${photo.lead ? " · the page's lead picture" : ""}${notFree ? ` · NOT FREE TO USE: ${notFree}` : ""}${"error" in picture ? ` · couldn't fetch it (${picture.error})` : ""}`,
      `    "url": ${JSON.stringify(photo.url)}`,
      `    "source": ${JSON.stringify(photo.page)}`,
      photo.credit ? `    "credit": ${JSON.stringify(photo.credit)}` : "    credit: the page names none; credit the page's owner",
      ...(photo.date ? [`    "date": ${JSON.stringify(photo.date)}`] : []),
      ...(photo.licence ? [`    licence: ${photo.licence}`] : []),
      ...(photo.alt ? [`    alt text: ${photo.alt.slice(0, 200)}`] : []),
      ...(photo.caption ? [`    caption: ${photo.caption.slice(0, 300)}`] : []),
    ];
    console.log(lines.join("\n"));
    if (!("error" in picture)) sheet.push({ bytes: picture.bytes, label: `${i + 1} · ${width}×${height}` });
  }
  if (sheet.length) {
    const file = out ?? join(pagesDir, `photos-${createHash("sha1").update(url).digest("hex").slice(0, 12)}.jpg`);
    console.log(`\nThe pictures, numbered (look at them before choosing): ${await contactSheet(sheet, file)}`);
  }
}

type LogoDeveloper = { slug: string; name: string; count: number; website?: string; logo?: string; source?: string };

/** The developers Planfri's projects name, most projects first, each with its logo. */
async function logoDevelopers(site: string) {
  const response = await agentFetch(site, "/api/agent/logos");
  const body = (await response.json().catch(() => ({}))) as { error?: string; developers?: LogoDeveloper[] };
  if (!response.ok || !body.developers) {
    console.log(`Planfri refused (${response.status}): ${body.error ?? response.statusText}`);
    process.exit(1);
  }
  return body.developers;
}

/** What the arguments name, without options and their values. */
function named(args: string[], options: string[]) {
  return args.filter((arg, i) => !arg.startsWith("--") && !options.includes(args[i - 1]));
}

function knownDeveloper(developers: LogoDeveloper[], name: string) {
  const found = developers.find(({ slug }) => slug === developerSlug(name));
  if (found) return found;
  console.log(`No project on Planfri names «${name}» as its developer (see: logos).`);
  process.exit(1);
}

/** Lists developers, or finds the logos of those named and draws them on a sheet. */
async function logosCommand(args: string[]) {
  const developers = await logoDevelopers(await siteFor(args.includes("--local")));
  const names = named(args, ["--out", "--site"]);
  const given = option(args, "--site");
  if (given && (names.length !== 1 || !URL.canParse(given))) {
    console.error("Usage: logos <developer> --site <https://…>: one developer's own site");
    process.exit(1);
  }
  if (!names.length) {
    const missing = args.includes("--missing");
    const shown = developers.filter(({ logo }) => !missing || !logo);
    console.log(
      `${developers.length} developers, ${developers.filter(({ logo }) => logo).length} with a logo${missing ? `; the ${shown.length} without` : ""}:`,
    );
    for (const { slug, name, count, website, logo, source } of shown)
      console.log(
        `- ${slug} «${name}», ${count} project${count === 1 ? "" : "s"}${website ? `, ${website}` : ""}${logo && !missing ? `, logo from ${source}` : ""}`,
      );
    return;
  }
  const asked = names.map((name) => knownDeveloper(developers, name));
  const results: Awaited<ReturnType<typeof findLogos>>[] = new Array(asked.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(5, asked.length) }, async () => {
      while (next < asked.length) {
        const at = next++;
        results[at] = await findLogos(asked[at], given);
      }
    }),
  );
  for (const { listing } of results) {
    console.log(`\n${listing.slug} «${listing.name}»${listing.website ? `, ${listing.website}` : ", no site known"}`);
    if (listing.entity) console.log(`  Wikidata took it for: ${listing.entity}`);
    for (const [i, found] of listing.found.entries())
      console.log(
        `  [${i + 1}] ${found.what}: ${found.url}${found.crop ? ` --crop ${found.crop.join(",")}` : ""}${found.issues.length ? ` (${found.issues.join("; ")})` : ""}`,
      );
    if (!listing.found.length) console.log("  Nothing found: look on its site, then logo <developer> <url> --source <page>.");
    for (const why of listing.failed) console.log(`  not read: ${why}`);
  }
  const file =
    option(args, "--out") ??
    join(pagesDir, `logos-${createHash("sha1").update(asked.map(({ slug }) => slug).join()).digest("hex").slice(0, 12)}.png`);
  await logoSheet(
    results.map(({ listing, tiles }) => ({ title: `${listing.name}  ·  ${listing.slug}`, tiles })),
    file,
  );
  console.log(
    `\nEach drawn as Planfri would show it, large, and at its sizes on light and dark (look before choosing): ${file}\nPut them up with: logo <developer>=<number> …`,
  );
}

/** Puts developers' logos on Planfri, or takes one away. */
async function logoCommand(args: string[]) {
  const usage = () => {
    console.error(
      "Usage: logo <developer>=<number>... | logo <developer> <url|file> --source <page> [--crop l,t,r,b] [--ground <#hex>] [--ink <#hex>] [--out <png>] | logo <developer> --remove",
    );
    process.exit(1);
  };
  const site = await siteFor(args.includes("--local"));
  const developers = await logoDevelopers(site);
  const names = named(args, ["--source", "--crop", "--ground", "--ink", "--out"]);
  if (!names.length) usage();
  const picks: { developer: LogoDeveloper; pick: LogoPick | null }[] = [];
  if (args.includes("--remove"))
    for (const name of names) picks.push({ developer: knownDeveloper(developers, name), pick: null });
  else if (names.every((name) => /^[^/]+=\d+$/.test(name)))
    for (const name of names) {
      const [who, number] = name.split("=");
      const developer = knownDeveloper(developers, who);
      const pick = recordedLogos(developer.slug)?.found[Number(number) - 1];
      if (!pick) {
        console.log(`${developer.slug} has no find ${number} from today: run logos ${developer.slug} first.`);
        process.exit(1);
      }
      picks.push({ developer, pick });
    }
  else {
    const [who, url, ...more] = names;
    const source = option(args, "--source");
    const crop = option(args, "--crop")?.split(",").map(Number);
    const ground = option(args, "--ground");
    const ink = option(args, "--ink");
    if (!url || more.length || !source || (crop && (crop.length !== 4 || crop.some(Number.isNaN)))) return usage();
    const blocked = unfree(url) ?? unfree(source);
    if (blocked) {
      console.log(`Not used: ${blocked}.`);
      process.exit(1);
    }
    picks.push({
      developer: knownDeveloper(developers, who),
      pick: { url, source, ...(crop && { crop: crop as LogoPick["crop"] }), ...(ground && { ground }), ...(ink && { ink }) },
    });
  }
  const out = option(args, "--out");
  const logos: { developer: string; logo: string | null; source?: string }[] = [];
  let failed = false;
  for (const { developer, pick } of picks) {
    if (!pick) {
      logos.push({ developer: developer.slug, logo: null });
      continue;
    }
    try {
      const tile = await logoTile(pick);
      if (tile.issues.length) console.log(`${developer.slug}: ${tile.issues.join("; ")}`);
      if (out) {
        await logoSheet([{ title: `${developer.name}  ·  ${developer.slug}`, tiles: [tile] }], out);
        console.log(`Drawn, not sent: ${out}\nThe same without --out puts it on Planfri.`);
        return;
      }
      const sent = await uploadWebp(site, await uploadableLogo(tile));
      if ("error" in sent) throw new Error(sent.error);
      logos.push({ developer: developer.slug, logo: sent.src, source: pick.source });
    } catch (error) {
      failed = true;
      console.log(`${developer.slug}: not sent (${(error as Error).message})`);
    }
  }
  if (logos.length) {
    const response = await agentFetch(site, "/api/agent/logos", { method: "POST", body: JSON.stringify({ logos }) });
    const body = (await response.json().catch(() => ({}))) as { error?: string; developers?: { slug: string; name: string }[] };
    if (!response.ok) {
      console.log(`Planfri refused (${response.status}): ${body.error ?? response.statusText}`);
      process.exit(1);
    }
    for (const { slug, name } of body.developers ?? [])
      console.log(`${name}: ${logos.find(({ developer }) => developer === slug)?.logo ? "logo up" : "logo taken away"}, ${site}/utvikler/${slug}`);
  }
  if (failed) process.exit(1);
}

async function layersCommand(args: string[]) {
  const fields = option(args, "--fields");
  try {
    if (fields) return console.log(await layerFields(fields));
    const words = args.filter((arg) => !arg.startsWith("--")).join(" ").trim();
    if (!words) {
      console.error("Usage: bun scripts/research.ts layers <words> | layers --fields <layer url>");
      process.exit(1);
    }
    console.log(await searchLayers(words));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

function option(args: string[], name: string) {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const [, value] = args.splice(at, 2);
  if (!value) {
    console.error(`${name} takes a value`);
    process.exit(1);
  }
  return value;
}

/** The agents' key for Planfri: `dev` on a local dev server without one of its own. */
function agentToken(local: boolean) {
  if (local) return process.env.AGENT_TOKEN || "dev";
  let token = process.env.PLANFRI_AGENT_TOKEN;
  if (!token)
    try {
      token = readFileSync(join(homedir(), ".config", "planfri", "agent.env"), "utf8")
        .match(/^PLANFRI_AGENT_TOKEN=(.+)$/m)?.[1]
        ?.trim();
    } catch {}
  if (!token) {
    console.error(
      "Set PLANFRI_AGENT_TOKEN, or put PLANFRI_AGENT_TOKEN=… in ~/.config/planfri/agent.env (the site's AGENT_TOKEN).",
    );
    process.exit(1);
  }
  return token;
}

async function suggestCommand(args: string[]) {
  const project = option(args, "--project");
  const note = option(args, "--note") ?? "";
  const local = args.includes("--local");
  const file = args.find((arg) => !arg.startsWith("--"));
  // The note is for the moderator, read at a glance; links go in the sources.
  if (/https?:\/\/|www\./i.test(note) || note.length > 300) {
    console.log("The note is short (≤300 characters) and has no links: put them in the JSON's sources.");
    process.exit(1);
  }
  const research = await readResearch(file);
  if ("error" in research) {
    console.log(research.error);
    process.exit(1);
  }
  const { raw } = research;
  if (mend(raw).length) {
    console.log("Not sent: run check on it first.");
    process.exit(1);
  }
  const site = await siteFor(local);
  // What `check` passed, as it built it; else checked now.
  const checked = recalled(raw, project, site);
  if (raw.drawing !== undefined && !checked) {
    console.log("Not sent: it goes up at once, so run check on this file first and look at the drawing's preview.");
    process.exit(1);
  }
  const located = checked ?? (await review(raw, { project, site, folder: file ? dirname(resolvePath(file)) : process.cwd() }));
  if (!located) {
    console.log("Not sent: fix these and run it again.");
    process.exit(1);
  }
  const { drawn } = located;
  // The address's spot goes along, for the dot on the map; a drawing's
  // line or area as it was built.
  const sent: Raw = {
    ...raw,
    ...(located.point && { point: located.point }),
    ...(drawn &&
      (drawn.shape === "dot"
        ? { point: drawn.points[0] }
        : { shape: drawn.shape, geometry: drawn.points })),
    ...(located.events && { events: located.events.length ? located.events : undefined }),
    ...(located.sections && { crossSections: located.sections }),
    ...(located.mapDrawing !== undefined && { mapDrawing: located.mapDrawing }),
  };
  // New photos are copied to Planfri first, and named there.
  if (Array.isArray(sent.photos)) {
    const photos: unknown[] = [];
    for (const item of sent.photos as Raw[]) {
      const url = str(item?.url);
      if (!url || onPlanfri(url, site)) {
        photos.push(item);
        continue;
      }
      const uploaded = await uploadPhoto(site, url, str(item.source));
      if ("error" in uploaded) {
        console.log(`Not sent: the photo ${url} couldn't be copied to Planfri (${uploaded.error}).`);
        process.exit(1);
      }
      photos.push({ ...item, url: uploaded.src });
    }
    sent.photos = photos;
  }
  const drawing = drawn && {
    drawing: { grade: drawn.grade, how: drawn.how, issues: drawn.issues, osm: drawn.osm },
  };
  // A suggestion waiting in Forslag is updated; else a new one is sent.
  const response = located.suggestion
    ? await agentFetch(site, `/api/agent/queue/${located.suggestion}`, {
        method: "POST",
        body: JSON.stringify({
          action: "update",
          raw: formatResearch(sent),
          ...(note && { note }),
          ...drawing,
        }),
      })
    : await agentFetch(site, "/api/agent", {
        method: "POST",
        body: JSON.stringify({
          raw: formatResearch(sent),
          project: located.project ?? project,
          note,
          replace: args.includes("--replace"),
          ...drawing,
        }),
      });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    projectId?: string;
    published?: boolean;
    url?: string;
    held?: string[];
    changes?: string[];
    warnings?: string[];
  };
  if (!response.ok) {
    console.log(
      response.status === 409
        ? `Not sent: ${body.error} Send it with --replace to take that one's place, holding all it had that you still find right.`
        : `Planfri refused it (${response.status}): ${body.error ?? response.statusText}`,
    );
    process.exit(1);
  }
  const why = body.held?.length ? `, as:\n${body.held.map((one) => `- ${one}`).join("\n")}` : ".";
  if (body.published) {
    console.log(`Published${body.url ? `: ${body.url}` : ""}`);
    if (body.held?.length) console.log(`But not its drawing${why}\nPut that right and send the drawing again.`);
  } else {
    console.log(`Updated the suggestion in Forslag, where it still waits${why}`);
    if (body.changes) console.log(`It fills in: ${body.changes.join(", ")}.`);
  }
  for (const warning of body.warnings ?? []) console.log(`- ${warning}`);
}

/** How moderators took what agents sent lately: what they turned down, and why. */
async function feedbackCommand(args: string[]) {
  const local = args.includes("--local");
  const days = Number(option(args, "--days") ?? 30);
  const response = await fetch(`${await siteFor(local)}/api/agent?days=${days}`, {
    headers: { Authorization: `Bearer ${agentToken(local)}` },
  });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    waiting?: number;
    published?: number;
    approved?: number;
    turnedDown?: { title: string; reason: string; at: string }[];
  };
  if (!response.ok) {
    console.log(`Planfri refused (${response.status}): ${body.error ?? response.statusText}`);
    process.exit(1);
  }
  const down = body.turnedDown ?? [];
  console.log(
    `Last ${days} days: ${body.approved} approved, ${body.published} published and not yet looked over, ${body.waiting} waiting, ${down.length} turned down${down.length ? ":" : "."}`,
  );
  for (const item of down) console.log(`- ${item.at} ${item.title}: ${item.reason || "(no reason given)"}`);
}

/**
 * What waits in Forslag, members' and agents' alike, oldest first:
 * `--kind` keeps to one kind (agent, project, correction, update),
 * `--undrawn` to those not on the map yet.
 */
async function queueCommand(args: string[]) {
  const local = args.includes("--local");
  const kind = option(args, "--kind");
  const response = await agentFetch(await siteFor(local), "/api/agent/queue");
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    items?: {
      id: string;
      kind: string;
      title: string;
      projectId?: string;
      author: string;
      createdAt: string;
      drawn: boolean;
      grade?: string;
      reviewed?: boolean;
    }[];
  };
  if (!response.ok) {
    console.log(`Planfri refused (${response.status}): ${body.error ?? response.statusText}`);
    process.exit(1);
  }
  const items = (body.items ?? []).filter(
    (item) =>
      (!kind || item.kind.includes(kind)) && (!args.includes("--undrawn") || !item.drawn),
  );
  console.log(`${items.length} waiting${items.length ? ":" : "."}`);
  for (const item of items)
    console.log(
      `- ${item.id} ${item.kind} «${item.title}»${item.projectId ? ` (${item.projectId})` : ""}, ${item.author}, ${item.createdAt}${
        item.drawn ? (item.grade ? `, drawn (${item.grade})` : "") : ", not drawn"
      }${item.reviewed ? ", assessed" : ""}`,
    );
  if (items.length) console.log("Read one with: show <id> [--out <file>]");
}

/** Says what the agent makes of a suggestion waiting (`review`), or turns it down (`reject`). */
async function judgeCommand(action: "review" | "reject", args: string[]) {
  const local = args.includes("--local");
  const [id, ...words] = args.filter((arg) => !arg.startsWith("--"));
  const text = words.join(" ").trim();
  if (!id || !text) {
    console.error(`Usage: ${action} <suggestion id> <${action === "review" ? "assessment" : "why"}, in Norwegian>`);
    process.exit(1);
  }
  const response = await agentFetch(await siteFor(local), `/api/agent/queue/${encodeURIComponent(id)}`, {
    method: "POST",
    body: JSON.stringify(action === "review" ? { action, text } : { action, reason: text }),
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    console.log(`Planfri refused (${response.status}): ${body.error ?? response.statusText}`);
    process.exit(1);
  }
  console.log(action === "review" ? "Assessment saved; the moderator sees it with the suggestion." : "Turned down.");
}

/**
 * Publishes agents' own suggestions waiting in Forslag, new projects and
 * changes, as they stand: sent back unchanged, with their notes, they go up
 * as if sent now. `--distinct` names projects one lies along but isn't.
 */
async function approveCommand(args: string[]) {
  const local = args.includes("--local");
  const distinct = option(args, "--distinct")?.split(",").filter(Boolean);
  const ids = args.filter((arg) => !arg.startsWith("--"));
  if (!ids.length || (distinct && ids.length > 1)) {
    console.error("Usage: approve <suggestion id>... | approve <suggestion id> --distinct <project id>,…");
    process.exit(1);
  }
  const site = await siteFor(local);
  let failed = false;
  for (const id of ids) {
    const waiting = await currentSuggestion(site, id);
    const [first = "", ...lines] = waiting?.head.split("\n") ?? [];
    if (!waiting?.raw || !first.endsWith("by the agent")) {
      console.log(`${id}: not an agent's suggestion waiting in Forslag (see: queue --kind agent); a moderator approves members'.`);
      failed = true;
      continue;
    }
    // The note as it stands: sent along, it marks the unchanged research as sent again.
    const at = lines.findIndex((line) => line.startsWith("Note: "));
    const end = lines.findIndex(
      (line, index) => index > at && /^(Kept back, as: |Nothing keeps it back|Changes: |Drawing \(|Assessed: )/.test(line),
    );
    const note = at < 0 ? "" : lines.slice(at, end < 0 ? undefined : end).join("\n").slice("Note: ".length);
    const response = await agentFetch(site, `/api/agent/queue/${encodeURIComponent(id)}`, {
      method: "POST",
      // Without what places it, which the queue gives without what was built
      // from it, Planfri keeps the drawing as stored.
      body: JSON.stringify({ action: "update", raw: JSON.stringify({ ...waiting.raw, drawing: undefined, address: undefined, ...(distinct && { distinct }) }), note }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      error?: string;
      published?: boolean;
      url?: string;
      held?: string[];
    };
    const title = first.match(/«(.*)»/)?.[1] ?? str(waiting.raw.title) ?? id;
    if (!response.ok) {
      console.log(`${title}: Planfri refused (${response.status}): ${body.error ?? response.statusText}`);
      failed = true;
    } else if (body.published) {
      console.log(`${title}: published${body.url ? `, ${body.url}` : ""}.`);
      if (body.held?.length) console.log(`  But not its drawing, which still waits, as: ${body.held.join("; ")}`);
    } else {
      console.log(`${title}: not published, as: ${(body.held ?? []).join("; ")}`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
}

function existsDir(path: string) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Removes this worktree and its branch, when research is all it held. */
function finishCommand() {
  const git = (...args: string[]) =>
    spawnSync("git", args, { encoding: "utf8" }).stdout.trim();
  const tree = git("rev-parse", "--show-toplevel");
  const main = join(git("rev-parse", "--path-format=absolute", "--git-common-dir"), "..");
  const branch = git("branch", "--show-current");
  const kept = (why: string) => {
    console.log(`Worktree kept: ${why}.`);
    process.exit(0);
  };
  if (!tree || git("rev-parse", "--git-dir") === git("rev-parse", "--git-common-dir"))
    kept("this is the main checkout");
  if (git("status", "--porcelain")) kept("it has uncommitted changes");
  // Against what's pushed: landing never moves the local main, so it lags
  // behind the origin/main worktrees start from.
  const own = spawnSync("git", ["rev-list", "--count", "HEAD", "--not", "--remotes=origin"], {
    encoding: "utf8",
  });
  if (own.status) kept(own.stderr.trim());
  if (own.stdout.trim() !== "0") kept("it has commits not pushed to origin");
  spawnSync("bun", ["scripts/preview.ts", "stop"], { cwd: tree, stdio: "ignore" });
  process.chdir(main);
  const removed = spawnSync("git", ["worktree", "remove", "--force", tree], { encoding: "utf8" });
  if (removed.status) kept(removed.stderr.trim());
  if (branch) spawnSync("git", ["branch", "-D", branch]);
  console.log(`Removed the worktree${branch ? ` and ${branch}` : ""}.`);
}

const [command, ...rest] = process.argv.slice(2);
if (command === "read") await readCommand(rest);
else if (command === "check") await checkCommand(rest);
else if (command === "suggest") await suggestCommand(rest);
else if (command === "find" || command === "show") await lookupCommand(command, rest);
else if (command === "nb") await nbCommand(rest);
else if (command === "osm") await osmCommand(rest);
else if (command === "layers") await layersCommand(rest);
else if (command === "plan") await planCommand(rest);
else if (command === "street") await streetCommand(rest);
else if (command === "draw") await drawCommand(rest);
else if (command === "map") await mapCommand(rest);
else if (command === "inks") await inksCommand(rest);
else if (command === "photos") await photosCommand(rest);
else if (command === "logos") await logosCommand(rest);
else if (command === "logo") await logoCommand(rest);
else if (command === "feedback") await feedbackCommand(rest);
else if (command === "queue") await queueCommand(rest);
else if (command === "review" || command === "reject") await judgeCommand(command, rest);
else if (command === "approve") await approveCommand(rest);
else if (command === "finish") finishCommand();
else {
  console.error(
    "Usage: bun scripts/research.ts find <words> [--place <place>] [--without-sections] | show <id|url|suggestion id> [--out <file>] | queue [--kind <kind>] [--undrawn] | review|reject <suggestion id> <text> | approve <suggestion id>... [--distinct <project ids>] | read <url>... [--links] [--grep <words>] | nb <words> [--from <year>] [--to <year>] | osm <name> [--near <place>] | layers <words> | plan <url|file> [--page N] [--crop …] [--find <words>] [--pages] | map <place>… --out <png> | street <project id> [--at <place>]… | draw <file|project id> [--at <place>] [--reach <m>] [--plan] [--air] | inks <url|file> x,y… | photos <page url> [--out <jpg>] | logos [<developer>…] [--missing] [--site <url>] | logo <developer>=<number>… | check [file] | suggest [file] [--note <text>] [--replace] | feedback | finish",
  );
  process.exit(1);
}
