/**
 * Tools for the research skill (`.agents/skills/research`), so it reads
 * pages in one step and checks its answer without reading the parser.
 *
 *   bun scripts/research.ts find <words> [--place <county or city>] [--local]
 *   bun scripts/research.ts show <id|address> [--local]
 *   bun scripts/research.ts read <url>... [--links] [--max <chars>]
 *   bun scripts/research.ts osm <words> [--near <place>] [--local]
 *   bun scripts/research.ts check [file] [--project <url|id>] [--local]   (stdin without a file)
 *   bun scripts/research.ts suggest [file] [--project <url|id>] [--note <text>] [--sure] [--local]
 *   bun scripts/research.ts finish
 *
 * `find` lists the projects on Planfri that match, each with its id; `show`
 * prints one in full as Markdown (its facts, phases, sources, updates), so
 * research can fill what's missing or wrong rather than start over.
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
 *
 * `check` reads the answer as Planfri's editor will (`readRawInput`), and
 * prints what it fills and what it can't use, then what breaks the skill's
 * rules: a description or an event's text not found word for
 * word in the page it names as its source, a source that isn't a page `read`
 * fetched, events or dated steps out of order, a timeline without one step
 * `now` or with a dated step unsourced, an estimated budget (`Est. …`)
 * without its line in the description ("Budsjettet er et anslag …", after
 * the quote's source). An `address` is looked up in Kartverket's addresses
 * (Geonorge), and must name one: its spot is printed. A `drawing` is built
 * from what it names (scripts/research-map.ts), graded (sure, likely,
 * rough; see app/lib/agent-drawing.ts) and drawn on the map as a preview,
 * whose file is printed for the agent to look at.
 *
 * `suggest` checks the answer as `check` does and, with nothing to fix, sends
 * it to Planfri's Forslag as "Agent" (`/api/agent`): a new project, or changes
 * to one named by `--project` (its address or id) or by the same title. A
 * moderator opens it in the editor, draws it and saves; one with an
 * `address` goes with its spot as `point`, a dot on the map, and is
 * approved in Forslag as it is; one with a `drawing` goes with its line or
 * area. With `--sure` (the drawing graded sure, and the agent has looked at
 * its preview) a new project, or a drawing for a project without one, is
 * published at once, if the site's own checks agree, and moderators look it
 * over afterwards; else it waits in Forslag. It goes to
 * www.planfri.no with `PLANFRI_AGENT_TOKEN` (from the environment or
 * `~/.config/planfri/agent.env`), or with `--local` to this worktree's dev
 * server, which takes "dev" unless it has an `AGENT_TOKEN` of its own.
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
import { join } from "node:path";
import {
  type DrawingFacts,
  drawingSummary,
  readDrawingSpec,
} from "../app/lib/agent-drawing";
import { blankProject, type Point, type Project, type Status } from "../app/lib/data";
import { estimatedBudget, readRawInput } from "../app/lib/raw-input";
import { devServer, worktree } from "./dev-server";
import {
  locateAddress,
  renderPreview,
  resolveDrawing,
  searchOsm,
} from "./research-map";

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

const skipped =
  "script, style, noscript, svg, template, iframe, nav, header, footer, form, aside, button, select, dialog, [aria-hidden=true], [hidden], .visually-hidden, .sr-only, [role=navigation], [role=banner], [role=contentinfo]";
const blocks = new Set(
  "p div section article main li ul ol h1 h2 h3 h4 h5 h6 br tr table blockquote figure figcaption dd dt dl hr pre".split(
    " ",
  ),
);

type Page = { url: string; title: string; text: string; links: string[] };

/** A page's readable text, its main part when it marks one. */
async function htmlText(html: string, url: string): Promise<Page> {
  let skipDepth = 0;
  let mainDepth = 0;
  let title = "";
  let inTitle = false;
  const all: string[] = [];
  const main: string[] = [];
  const links = new Map<string, string>();
  let link: { href: string; text: string } | undefined;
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
  const rewriter = new HTMLRewriter()
    .on(skipped, {
      element() {
        skips = true;
      },
    })
    .on("main, article, [role=main]", {
      element() {
        isMain = true;
      },
    })
    .on("*", {
      element(el) {
        const [skip, inMain] = [skips, isMain];
        skips = isMain = false;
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
            if (target.host === host && target.href !== url)
              link = { href: target.href, text: "" };
          } catch {}
        if (skip) skipDepth++;
        if (inMain) mainDepth++;
        if (/^h\d$/.test(tag)) push("#".repeat(Number(tag[1])) + " ");
        if (tag === "li") push("- ");
        el.onEndTag(() => {
          if (tag === "title") inTitle = false;
          if (tag === "a" && link) {
            const text = decode(link.text).replace(/\s+/g, " ").trim();
            if (!links.get(link.href)) links.set(link.href, text);
            link = undefined;
          }
          if (skip) skipDepth--;
          if (inMain) mainDepth--;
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
    // The page's own subpages, or, when it has none, every link on the site.
    links: (() => {
      const all = [...links].map(([href, text]) => (text ? `${text}: ${href}` : href));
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
  };
}

async function read(url: string): Promise<Page | { url: string; error: string }> {
  try {
    const parsed = new URL(url);
    if (parsed.host.endsWith("wikipedia.org")) {
      const page = await wikipedia(parsed);
      if (page) return page;
    }
    const response = await fetch(parsed, {
      headers: { "user-agent": agent, "accept-language": "nb,no;q=0.9,en;q=0.5" },
      signal: AbortSignal.timeout(20_000),
      redirect: "follow",
    });
    if (!response.ok) return { url, error: `HTTP ${response.status}` };
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("pdf"))
      return { url, error: "a PDF; open it another way if it's needed" };
    if (!type.includes("html") && !type.includes("text"))
      return { url, error: `not a web page (${type})` };
    const page = await htmlText(await response.text(), response.url || url);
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

async function readCommand(args: string[]) {
  const withLinks = args.includes("--links");
  const maxAt = args.indexOf("--max");
  const max = maxAt >= 0 ? Number(args[maxAt + 1]) : 15_000;
  const urls = args.filter(
    (arg, i) => !arg.startsWith("--") && !(maxAt >= 0 && i === maxAt + 1),
  );
  if (!urls.length) {
    console.error("Usage: bun scripts/research.ts read <url>... [--links] [--max <chars>]");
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
    console.log(
      page.text.length > max
        ? `${page.text.slice(0, max)}\n\n[… ${page.text.length - max} more characters; --max ${page.text.length} shows all]`
        : page.text,
    );
    if (withLinks && page.links.length)
      console.log(`\nLinks:\n${page.links.join("\n")}`);
  }
}

const keyOrder = [
  "planfri",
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
  "estimates",
  "website",
  "partOf",
  "sections",
  "related",
  "shape",
  "address",
  "drawing",
];
/** A step's phase: the four, and `shelved` for a proposal set aside. */
const stepPhases = ["proposed", "shelved", "planned", "construction", "completed"];
const stepKeys = ["phase", "date", "source", "now"];

const blank: Project = { ...blankProject, geometryType: "line" };

async function checkCommand(args: string[]) {
  const project = option(args, "--project");
  const local = args.includes("--local");
  const file = args.find((arg) => !arg.startsWith("--"));
  const pasted = file ? readFileSync(file, "utf8") : await Bun.stdin.text();
  if (!(await review(pasted, { project, site: await siteFor(local) }))) process.exit(1);
  console.log("No problems found.");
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

/** The facts of a project on Planfri a change's drawing is checked against. */
async function projectFacts(site: string, project: string) {
  try {
    const response = await fetch(`${site}/api/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_project", arguments: { id: project } } }),
    });
    const body = (await response.json()) as { result?: { content?: { text?: string }[]; isError?: boolean } };
    const text = body.result?.content?.[0]?.text ?? "";
    if (body.result?.isError) return undefined;
    const front = /^---\n([^]*?)\n---/.exec(text)?.[1] ?? "";
    const field = (key: string) => {
      const line = new RegExp(`^${key}: (.+)$`, "m").exec(front)?.[1];
      try {
        return line ? JSON.parse(line) : undefined;
      } catch {
        return undefined;
      }
    };
    return {
      id: field("id") as string | undefined,
      title: field("title") as string | undefined,
      categories: field("categories") as string[] | undefined,
      city: field("city") as string | undefined,
      phase: field("status") as Status | undefined,
    };
  } catch {
    return undefined;
  }
}

/**
 * Prints what breaks the skill's rules; whether nothing does, and then the
 * spot its `address` is on, and its drawing, if any.
 */
async function review(
  pasted: string,
  { project, site }: { project?: string; site: string },
): Promise<false | { point?: [number, number]; drawn?: Drawn }> {
  const problems: string[] = [];
  let result = readRawInput(pasted, blank);
  // A drawing alone, for a project without one, fills nothing until it's built below.
  if ("error" in result && result.error.startsWith("Tegningen er ikke laget"))
    result = { patch: {}, filled: [], warnings: [] };
  if ("error" in result) {
    console.log(`Planfri can't read it: ${result.error}`);
    return false;
  }
  // Programmes and related projects are matched in the editor, against
  // the projects on Planfri, which this check doesn't have.
  // The drawing is built below, from "drawing".
  for (const warning of result.warnings)
    if (!warning.startsWith("Fant ikke") && !warning.startsWith("Tegningen er ikke laget"))
      problems.push(`Planfri: ${warning}`);

  const start = pasted.indexOf("{");
  const raw = JSON.parse(pasted.slice(start, pasted.lastIndexOf("}") + 1)) as Record<
    string,
    unknown
  >;
  const keys = Object.keys(raw);
  for (const key of keys)
    if (key === "status" || key === "skip")
      problems.push(
        `"${key}" is the first version's; list the steps in "timeline", the one it's in with "now": true, and leave out phases it never had`,
      );
    else if (!keyOrder.includes(key)) problems.push(`Unknown key "${key}"`);
  if (raw.planfri !== 2) problems.push(`"planfri" must be 2`);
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
    if (!page) problems.push(`The source for ${what} isn't a page read today: ${url}`);
    return page;
  };

  if (raw.timeline !== undefined) {
    if (!Array.isArray(raw.timeline) || !raw.timeline.length)
      problems.push(`"timeline" is a list of steps: [{ "phase", "date", "source", "now" }]`);
    else {
      const steps = raw.timeline as Record<string, unknown>[];
      const now = steps.findIndex((step) => step?.now === true);
      if (steps.filter((step) => step?.now === true).length !== 1)
        problems.push(`Timeline: exactly one step is "now": true, where the project is`);
      let before: { phase: string; date: string } | undefined;
      steps.forEach((step, index) => {
        const phase = String(step?.phase ?? "");
        const name = `${phase}${typeof step?.date === "string" ? ` ${step.date}` : ""}`;
        for (const key of Object.keys(step ?? {}))
          if (!stepKeys.includes(key))
            problems.push(`Timeline: step ${name} has an unknown key "${key}"`);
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
        if (step.source === undefined) problems.push(`Timeline: ${name} has no source`);
        sourced(`step ${name}`, step.source);
        if (phase === "completed" && now >= 0 && index > now && steps[now]?.phase === "proposed")
          problems.push(`Timeline: a proposal has no year; leave out completed's date`);
        if (before && date.slice(0, before.date.length) < before.date.slice(0, date.length))
          problems.push(`Timeline: ${name} is before ${before.phase} ${before.date}`);
        before = { phase, date };
      });
    }
  }
  if (Array.isArray(raw.events)) {
    if (raw.events.length > 8) problems.push(`${raw.events.length} events; at most 8`);
    const dates = raw.events.map((event: { date?: unknown }) => String(event?.date ?? ""));
    if (dates.some((date, i) => i && date < dates[i - 1]))
      problems.push("Events aren't oldest first");
    for (const event of raw.events as Record<string, unknown>[]) {
      const title = String(event?.title ?? "");
      if (/^(byggestart|åpning|åpnet|ferdigstilt)$/i.test(title.trim()))
        problems.push(`Event "${title}" repeats a phase's start`);
      if (/\.$/.test(title)) problems.push(`Event "${title}" ends with a full stop`);
      if (title.length > 60) problems.push(`Event "${title}" is long (${title.length})`);
      for (const key of Object.keys(event ?? {}))
        if (!["date", "title", "body", "source"].includes(key))
          problems.push(`Event "${title}" has an unknown key "${key}"`);
      if (event?.source === undefined) problems.push(`Event "${title}" has no source`);
      const page = sourced(`event "${title}"`, event?.source);
      if (typeof event?.body === "string") {
        if (event.source === undefined)
          problems.push(`Event "${title}" has a body but no source to quote`);
        else if (page && !page.text.includes(fold(event.body)))
          problems.push(
            `Event "${title}": its body isn't word for word in its source: "${event.body.slice(0, 80)}…"`,
          );
      }
    }
  }

  if (Array.isArray(raw.consultations)) {
    for (const item of raw.consultations as Record<string, unknown>[]) {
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

  const sources = (raw.sources ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(sources))
    if (key !== "description")
      problems.push(
        `"sources" has a key "${key}"; only "description" — a step's page goes in its "source"`,
      );

  // An estimated budget is said so in the description's last paragraph,
  // a line of its own after the quote's source (or the whole description).
  const estimated = typeof raw.budget === "string" && estimatedBudget.test(raw.budget);
  let description = typeof raw.description === "string" ? raw.description : undefined;
  if (description !== undefined) {
    const last = description.split("\n\n").at(-1) ?? "";
    if (estimateNote.test(last)) {
      if (!estimated) problems.push(`The description notes an estimate, but "budget" isn't "Est. …"`);
      if (last.length > 200 || last.includes("\n"))
        problems.push("The estimate's note is one short line");
      description = description.slice(0, -last.length).replace(/\n+$/, "") || undefined;
    } else if (estimated)
      problems.push(`An estimated budget needs a last line in the description: "Budsjettet er et anslag …"`);
  } else if (estimated)
    problems.push(`An estimated budget needs a "description" with its note: "Budsjettet er et anslag …"`);

  if (description !== undefined) {
    const paragraphs = description.split("\n\n");
    const source = paragraphs.pop() ?? "";
    if (!/^\(Fra .+\)$/.test(source))
      problems.push(`The description doesn't end with its source, "(Fra …)"`);
    if (sources.description === undefined)
      problems.push(`The description has no page in "sources"`);
    const quoted = sourced("the description", sources.description);
    const found = paragraphs.map((paragraph) =>
      pages.find((page) => page.text.includes(fold(paragraph))),
    );
    found.forEach((page, i) => {
      if (!page)
        problems.push(
          `Description paragraph ${i + 1} isn't word for word in any page read today: "${paragraphs[i].slice(0, 80)}…"`,
        );
    });
    const from = [...new Set(found.filter((page) => page).map((page) => page!.url))];
    if (from.length > 1) problems.push("The description quotes more than one page");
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

  let drawn: Drawn | undefined;
  if (raw.drawing !== undefined) {
    if (raw.programme === true) problems.push(`A programme has no drawing of its own: its sections have`);
    const known = project ? await projectFacts(site, project) : undefined;
    if (project && !known) problems.push(`No project "${project}" on Planfri to check the drawing against`);
    const timeline = Array.isArray(raw.timeline) ? (raw.timeline as Record<string, unknown>[]) : [];
    const now = timeline.find((step) => step?.now === true)?.phase;
    const facts: DrawingFacts = {
      title: result.patch.title ?? known?.title ?? "",
      partOf: typeof raw.partOf === "string" ? raw.partOf : undefined,
      categories: result.patch.categories ?? known?.categories ?? [],
      city: result.patch.city ?? known?.city ?? "",
      phase: typeof now === "string" ? (now as DrawingFacts["phase"]) : known?.phase,
    };
    const spec = readDrawingSpec(raw.drawing, facts.categories);
    if ("error" in spec) problems.push(spec.error);
    else if (spec.method !== "dot" && raw.shape !== undefined)
      problems.push(`"shape" comes from the drawing; leave it out`);
    else {
      const resolved = await resolveDrawing(spec, facts, { site, except: known?.id });
      if ("error" in resolved) problems.push(`Drawing: ${resolved.error}`);
      else {
        const { drawing, assessment } = resolved;
        const how = drawingSummary(drawing, assessment.size);
        const preview = await renderPreview(resolved, facts.title || "Tegning").catch(
          (error: Error) => `(no preview: ${error.message})`,
        );
        const lines = [
          `Drawing: ${drawing.shape}, ${drawing.points.length} points. ${how}`,
          ...drawing.places.map((place) => `  «${place.asked}» → ${place.found}${place.detail ? ` (${place.detail})` : ""}`),
          ...(resolved.regions.length ? [`  In ${[...new Set(resolved.regions.map((r) => `${r.municipality} (${r.county})`))].join(", ")}`] : []),
          ...drawing.notes.map((note) => `  Note: ${note}`),
          ...assessment.overlaps
            .filter((overlap) => overlap.share < 0.5)
            .map((overlap) => `  Near Planfri's «${overlap.title}» (${overlap.id}), ${Math.round(overlap.share * 100)} % along it`),
          `  Grade: ${assessment.grade}${
            assessment.grade === "sure"
              ? " — look at the preview; if it's right, send with --sure to publish it at once"
              : assessment.grade === "likely"
                ? " — a moderator approves it"
                : " — a sketch: a moderator draws it"
          }`,
          ...assessment.issues.map((issue) => `  - ${issue.text}`),
          ...assessment.overlaps
            .filter((overlap) => overlap.share >= 0.5)
            .slice(0, 1)
            .map((overlap) => `  If it's the same project, send what's new as changes: suggest --project ${overlap.id}`),
          `  Preview: ${preview}`,
        ];
        console.log(lines.join("\n"));
        drawn = {
          shape: drawing.shape,
          points: drawing.points,
          grade: assessment.grade,
          how,
          issues: assessment.issues.map((issue) => issue.text),
          osm: [...new Set(drawing.parts.flatMap((part) => part.ids))].slice(0, 40),
        };
      }
    }
  }

  if (problems.length) console.log(problems.map((problem) => `- ${problem}`).join("\n"));
  return problems.length ? false : { point, drawn };
}

/** The line an estimated budget adds to the description. */
const estimateNote = /^Budsjettet er et anslag\b/;

/** Planfri, or with `--local` this worktree's dev server (one of its own, stopped on exit, if Preview isn't serving it). */
async function siteFor(local: boolean) {
  if (!local) return "https://www.planfri.no";
  return (await devServer(worktree(import.meta.dir))).url;
}

/**
 * `find` and `show`: what Planfri already has, through its MCP server's
 * `search_projects` (a line per project, with its id) and `get_project`
 * (one in full, as Markdown).
 */
async function lookupCommand(command: "find" | "show", args: string[]) {
  const local = args.includes("--local");
  const place = option(args, "--place");
  const words = args.filter((arg) => !arg.startsWith("--")).join(" ").trim();
  if (!words && !place) {
    console.error(command === "find" ? "Usage: find <words> [--place <county or city>]" : "Usage: show <id or address>");
    process.exit(1);
  }
  const call =
    command === "find"
      ? { name: "search_projects", arguments: { query: words || undefined, place, limit: 15 } }
      : { name: "get_project", arguments: { id: words } };
  const response = await fetch(`${await siteFor(local)}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: call }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    result?: { content?: { text?: string }[]; isError?: boolean };
    error?: { message?: string };
  };
  const text = body.result?.content?.[0]?.text ?? body.error?.message ?? response.statusText;
  console.log(text);
  if (!response.ok || body.error || body.result?.isError) process.exit(1);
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

async function suggestCommand(args: string[]) {
  const project = option(args, "--project");
  const note = option(args, "--note") ?? "";
  const local = args.includes("--local");
  const sure = args.includes("--sure");
  const file = args.find((arg) => !arg.startsWith("--"));
  const pasted = file ? readFileSync(file, "utf8") : await Bun.stdin.text();
  // The note is for the moderator, read at a glance; links go in the sources.
  if (/https?:\/\/|www\./i.test(note) || note.length > 300) {
    console.log("The note is short (≤300 characters) and has no links: put them in the JSON's sources.");
    process.exit(1);
  }
  const site = await siteFor(local);
  const located = await review(pasted, { project, site });
  if (!located) {
    console.log("Not sent: fix these and run it again.");
    process.exit(1);
  }
  const { drawn } = located;
  if (sure && drawn?.grade !== "sure") {
    console.log(
      drawn
        ? `Not sent: the drawing is ${drawn.grade}, not sure; send it without --sure for a moderator, or make it sure`
        : `Not sent: --sure publishes a drawing, and this has none`,
    );
    process.exit(1);
  }
  let raw = pasted.slice(pasted.indexOf("{"), pasted.lastIndexOf("}") + 1);
  // The address's spot goes along, for the dot on the map; a drawing's
  // line or area as it was built.
  if (located.point)
    raw = JSON.stringify({ ...JSON.parse(raw), point: located.point }, null, 2);
  if (drawn)
    raw = JSON.stringify(
      {
        ...JSON.parse(raw),
        ...(drawn.shape === "dot"
          ? { point: drawn.points[0] }
          : { shape: drawn.shape, geometry: drawn.points }),
      },
      (key, value) =>
        // The points on one line each, not a number per line.
        key === "geometry" ? (value as Point[]).map((point) => `\u0000${point[0]},${point[1]}`) : value,
      2,
    ).replace(/"\\u0000(-?[\d.]+),(-?[\d.]+)"/g, "[$1, $2]");
  let token = process.env.PLANFRI_AGENT_TOKEN;
  if (local) token = process.env.AGENT_TOKEN || "dev";
  else if (!token) {
    try {
      token = readFileSync(join(homedir(), ".config", "planfri", "agent.env"), "utf8")
        .match(/^PLANFRI_AGENT_TOKEN=(.+)$/m)?.[1]
        ?.trim();
    } catch {}
  }
  if (!token) {
    console.error(
      "Set PLANFRI_AGENT_TOKEN, or put PLANFRI_AGENT_TOKEN=… in ~/.config/planfri/agent.env (the site's AGENT_TOKEN).",
    );
    process.exit(1);
  }
  const response = await fetch(`${site}/api/agent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      raw,
      project,
      note,
      ...(drawn && {
        drawing: { grade: drawn.grade, how: drawn.how, issues: drawn.issues, osm: drawn.osm },
        publish: sure,
      }),
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    projectId?: string;
    matched?: boolean;
    published?: boolean;
    url?: string;
    held?: string[];
    warnings?: string[];
  };
  if (!response.ok) {
    console.error(`Planfri refused it (${response.status}): ${body.error ?? response.statusText}`);
    process.exit(1);
  }
  if (body.published)
    console.log(
      `Published at once${body.url ? `: ${body.url}` : ""}. Moderators look it over in Forslag.`,
    );
  else {
    console.log(
      body.matched
        ? `Sent to Forslag as changes to ${body.projectId}, already on Planfri by that title.`
        : body.projectId
          ? `Sent to Forslag as changes to ${body.projectId}.`
          : "Sent to Forslag as a new project.",
    );
    if (sure && body.held?.length)
      console.log(`Not published at once; a moderator approves it, as:\n${body.held.map((why) => `- ${why}`).join("\n")}`);
  }
  for (const warning of body.warnings ?? []) console.log(`- ${warning}`);
}

/** An address as it compares: no fragment, `www.` or closing slash. */
function address(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.host.replace(/^www\./, "")}${parsed.pathname.replace(/\/$/, "")}${parsed.search}`;
  } catch {
    return url;
  }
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
else if (command === "osm") await osmCommand(rest);
else if (command === "finish") finishCommand();
else {
  console.error(
    "Usage: bun scripts/research.ts find <words> [--place <place>] | show <id|url> | read <url>... | osm <name> [--near <place>] | check [file] [--project <url|id>] | suggest [file] [--project <url|id>] [--note <text>] [--sure] [--local] | finish",
  );
  process.exit(1);
}
