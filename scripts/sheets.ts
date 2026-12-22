/**
 * How phones' sheets move, where it goes wrong: what Safari is made to do as
 * one sets off and comes to rest, which Chromium doesn't show, and whether
 * everything in it is where it should be on every frame. Run it when you
 * change how a sheet moves or what a sheet holds (some 40 s a build):
 *
 *   bun scripts/sheets.ts [--ab [--ref <rev>]] [--explain] [list|project|photo|/path …]
 *
 * A production build of this worktree; with `--ab` its base's too, side by
 * side (scripts/builds.ts). `list` is the map's list, `project` a project
 * without photos, `photo` one led by one; all three unless some are named. A
 * path opens a panel of its own (`/sted/oslo`). It exits 1 when this branch is
 * past a limit. In WebKit (scripts/webkit.ts):
 *
 * - **layers made**: how many layers a drag makes as it sets off, and how
 *   many screens they cover. Each is drawn and given memory then, and dropped
 *   at the end: the choppiness at either end of a slide. `--explain` lists
 *   why each was made. `stacking` or `overlap` by the dozen: something is
 *   painted after a thing that is animated (sheet-shape.ts says what to do).
 * - **made again let go**: layers dropped and made anew as the slide sets off:
 *   an animation Safari takes to be over, or not begun.
 * - **tapped, off undrawn**: of three taps on the list's grip, how often the
 *   slide was under way by the frame after its new layout, which the page
 *   spends drawing it: the sheet is first seen some way along.
 *
 * - **rows late**: the most rows of a list in sight and not drawn yet on a
 *   frame, as it is flicked up. Safari skips what `content-visibility: auto`
 *   is on until the page has seen it in sight; Chromium draws it well ahead.
 *
 * In Chromium:
 *
 * - **out of place**: how far anything in sight is from where it rests, as a
 *   drag sets off and as it ends.
 * - **longest task**: the page's, by CPU time, along a slide and in the two
 *   seconds after: a note, without a limit, as it varies.
 *
 * In both, on every frame: **blur off its edge**, the bottom blur's distance
 * from the sheet's edge, and **over the head**, how far it covers the
 * header or a photo that leads the sheet.
 *
 * What it can't say is how an iPhone feels: tell the user it hasn't been
 * tried on one.
 */
import { parseArgs } from "node:util";
import type { Page } from "@playwright/test";
import { browse } from "./browse";
import { buildsServed, stopServers } from "./builds";
import { eachFrame, type Finger, fingerOn } from "./finger";
import { inSlot } from "./slot";
import { type Layer, launchWebKit, layersOf } from "./webkit";

if (!process.env.PLANFRI_SLOT)
  process.exit(await inSlot(["bun", ...process.argv.slice(1)], { cwd: process.cwd(), who: `sheets ${process.argv.slice(2).join(" ")}`.trim() }));

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { ab: { type: "boolean" }, ref: { type: "string" }, explain: { type: "boolean" } },
});
const sheets = positionals.length ? positionals : ["list", "project", "photo"];
const wrong = sheets.find((name) => !["list", "project", "photo"].includes(name) && !name.startsWith("/"));
if (wrong) {
  console.error(`No sheet "${wrong}": list, project, photo, or a path such as /sted/oslo.`);
  process.exit(1);
}

/** The most each may be on this branch. */
const limits: Record<string, number> = {
  "layers made": 80,
  "screens they cover": 4,
  "made again let go": 3,
  "tapped, off undrawn": 0,
  "rows late": 0,
  "blur off its edge (px)": 1.5,
  "blur over the head (px)": 1.5,
  "out of place (px)": 1.5,
};
type Measured = Record<string, number>;
const screen = { width: 390, height: 844 };
const worst = (into: Measured, name: string, value: number) => (into[name] = Math.max(into[name] ?? 0, value));

const listSheet = "[data-explorer-drawer]";
const panelSheet = "[data-panel-drawer]";
const topOf = (page: Page, sheet: string) => page.evaluate((sheet) => document.querySelector(sheet)!.getBoundingClientRect().top, sheet);

/**
 * Waits for the sheet to have come `where` it was taken and stand there: read
 * sooner, on a busy machine, a compare finds nothing out of place in a sheet
 * that hasn't moved, or everything in one still on its way.
 */
async function stands(page: Page, sheet: string, where: (top: number) => boolean, what: string) {
  let last = Number.NaN;
  for (let tries = 0; tries < 200; tries++) {
    await pause(page);
    const top = await topOf(page, sheet);
    if (where(top) && top === last) return;
    last = top;
  }
  throw new Error(`The sheet never ${what} (its top at ${last}).`);
}

/** Opens `name` at the middle height, by the list's card at `card` for a project; the sheet's selector, or null when that card's isn't one of its kind. */
async function opened(page: Page, finger: Finger, name: string, card: number) {
  if (name === "list") return listSheet;
  if (name.startsWith("/")) {
    if ((await topOf(page, panelSheet)) < 100) {
      const top = await topOf(page, panelSheet);
      await finger.drag({ x: 120, y: top + 12 }, { x: 120, y: top + 330 });
      await Bun.sleep(1200);
    }
    return panelSheet;
  }
  await page.locator(`${listSheet} [data-card-link]`).nth(card).tap();
  await page.waitForSelector(`${panelSheet}[data-settled]`, { timeout: 15_000 });
  await Bun.sleep(1800);
  const photo = await page.evaluate((sheet) => !!document.querySelector(`${sheet} [data-lead-gallery]`), panelSheet);
  return photo === (name === "photo") ? panelSheet : null;
}

/** How a sheet's bottom blur stands, for `eachFrame`. */
const blurOf = (sheet: string) => {
  const popup = document.querySelector(sheet);
  const blur = popup?.parentElement?.querySelector("[data-edge-blur=bottom]");
  if (!popup || !blur?.checkVisibility({ visibilityProperty: true })) return null;
  const deepest = [...blur.children].map((layer) => /blur\(([\d.]+)/.exec(getComputedStyle(layer).getPropertyValue("backdrop-filter"))?.[1]);
  if (Math.max(...deepest.map((radius) => Number(radius ?? 0))) < 0.2) return null;
  const box = blur.getBoundingClientRect();
  const edge = Math.min(window.innerHeight, popup.parentElement!.getBoundingClientRect().bottom);
  if (box.top > edge - 1) return null;
  const heads = [...popup.querySelectorAll("[data-list-header], [data-project-header], [data-panel-header], [data-lead-gallery]")];
  const head = Math.max(0, ...heads.map((element) => element.getBoundingClientRect().bottom));
  return { off: edge - box.bottom, over: Math.min(head, edge) - box.top };
};
function noteBlur(into: Measured, frames: ReturnType<typeof blurOf>[]) {
  worst(into, "blur off its edge (px)", 0);
  worst(into, "blur over the head (px)", 0);
  for (const frame of frames) {
    if (!frame) continue;
    worst(into, "blur off its edge (px)", frame.off);
    worst(into, "blur over the head (px)", frame.over);
  }
}

/** How many rows in sight aren't drawn, for `eachFrame`. */
const rowsLate = (sheet: string) => {
  const popup = document.querySelector(sheet);
  if (!popup) return 0;
  const edge = Math.min(window.innerHeight, popup.parentElement!.getBoundingClientRect().bottom) - 8;
  return [...popup.querySelectorAll("li")].slice(0, 40).filter((row) => {
    const { top, bottom } = row.getBoundingClientRect();
    return top < edge && bottom > 0 && row.firstElementChild?.checkVisibility({ contentVisibilityAuto: false }) && !row.firstElementChild.checkVisibility({ contentVisibilityAuto: true });
  }).length;
};

const fresh = (now: Layer[], before: Layer[]) => now.filter((layer) => !before.some(({ id }) => id === layer.id));
const pause = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done))));

async function inWebKit(url: string, name: string, card: number, into: Measured, why: string[]) {
  const b = await browse({ base: url, phone: true, motion: true, webkit: true });
  try {
    const page = await b.open(name.startsWith("/") ? name : "/");
    const finger = await fingerOn(page);
    const sheet = await opened(page, finger, name, card);
    if (!sheet) return false;
    await Bun.sleep(1200);
    for (const way of [-1, 1]) {
      const before = await layersOf(page);
      const start = { x: 110, y: (await topOf(page, sheet)) + 12 };
      const to = (by: number) => finger.move({ x: start.x, y: start.y + way * by });
      const seen = await eachFrame(page, blurOf, sheet, async () => {
        await finger.down(start);
        for (const by of [8, 20]) await to(by);
        await Bun.sleep(150);
        const set = await layersOf(page, { explain: options.explain });
        const made = fresh(set, before);
        worst(into, "layers made", made.length);
        worst(into, "screens they cover", made.reduce((sum, { box }) => sum + box.width * box.height, 0) / (screen.width * screen.height));
        if (options.explain && way < 0) why.push(...explained(made));
        for (const by of [60, 110, 160]) await to(by);
        await Bun.sleep(100);
        const held = await layersOf(page);
        await to(175);
        await to(190);
        await finger.up();
        await pause(page);
        worst(into, "made again let go", fresh(await layersOf(page), held).length);
        await Bun.sleep(1300);
      });
      noteBlur(into, seen);
    }
    // Flicked up a height at a time, the list from its fold: what each brings into sight.
    const heights = name === "list" ? [screen.height - 110, null, null] : [null];
    for (const fold of heights) {
      const from = await topOf(page, sheet);
      if (fold !== null) {
        await finger.drag({ x: 110, y: from + 12 }, { x: 110, y: fold + 12 }, { hold: 150 });
        await stands(page, sheet, (top) => top > fold - 40, "folded");
        // As long as it takes to be left be.
        await Bun.sleep(1200);
        continue;
      }
      const late = await eachFrame(page, rowsLate, sheet, async () => {
        await finger.drag({ x: 110, y: from + 12 }, { x: 110, y: from - 110 }, { ms: 90 });
        await stands(page, sheet, (top) => top < from - 100, "went up as flicked");
      });
      worst(into, "rows late", Math.max(0, ...late));
      await Bun.sleep(1200);
    }
    if (name === "list") {
      const top = await topOf(page, sheet);
      await finger.drag({ x: 110, y: top + 12 }, { x: 110, y: top + 200 }, { hold: 120 });
    }
    if (name === "list") into["tapped, off undrawn"] = 0;
    for (let tap = 0; name === "list" && tap < 3; tap++) {
      // Up from the middle height, and back there for the next.
      await stands(page, sheet, (top) => top > 100, "went back to its middle height");
      const frames = await eachFrame(
        page,
        (sheet) => {
          const slide = document
            .querySelector(sheet)!
            .getAnimations()
            .find((animation) => animation instanceof CSSTransition && animation.transitionProperty === "transform");
          return slide ? Number(slide.currentTime) : null;
        },
        sheet,
        async () => {
          await page.locator(`${sheet} button.cursor-grab`).first().dispatchEvent("click");
          await stands(page, sheet, (top) => top < 100, "came up when tapped");
        },
      );
      // None drawn, it was over before the page got to one.
      const slide = frames.filter((at) => at !== null);
      if ((slide[0] ?? 1) > 0 || (slide[1] ?? 1) > 0) into["tapped, off undrawn"]++;
      const top = await topOf(page, sheet);
      await finger.drag({ x: 110, y: top + 12 }, { x: 110, y: top + 200 }, { hold: 120 });
    }
    return true;
  } finally {
    await b.close();
  }
}

/** Why layers were made, those of a kind together. */
function explained(layers: Layer[]) {
  const kinds = new Map<string, number>();
  for (const { why, html = "" } of layers) {
    const names = html.match(/^<[\w-]+|data-[\w-]+/g)?.slice(0, 3).join(" ") ?? "?";
    const kind = `${(why ?? []).join(", ") || "?"}  ${names}>  ${/class="([^"]{0,50})/.exec(html)?.[1] ?? ""}`;
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  return [...kinds].sort((a, b) => b[1] - a[1]).map(([kind, count]) => `${String(count).padStart(4)} × ${kind}`);
}

/** Where everything in sight in a sheet stands, kept in the page; then how far each is from there. */
const stand = (sheet: string) => {
  const popup = document.querySelector(sheet)!;
  const above = popup.getBoundingClientRect().top;
  const at = new Map<Node, DOMRect>();
  const see = (node: Node, box: DOMRect | undefined) => {
    if (box && box.width > 2 && box.height > 2 && box.right > 0 && box.left < innerWidth && box.top < innerHeight && box.bottom > 0)
      at.set(node, new DOMRect(box.x, box.y - above, box.width, box.height));
  };
  const visit = (element: Element) => {
    if (element.matches("dialog, [popover], [data-edge-blur]") || !(getComputedStyle(element).display === "contents" || element.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }))) return;
    const box = element.getBoundingClientRect();
    // For screen readers alone.
    if (box.width === 1 && box.height === 1) return;
    if (element.matches("img, svg, button")) see(element, box);
    if (element instanceof SVGElement) return;
    for (const child of element.childNodes)
      if (child instanceof Element) visit(child);
      else if (child.nodeValue?.trim()) {
        const text = document.createRange();
        text.selectNodeContents(child);
        see(child, text.getClientRects()[0]);
      }
  };
  visit(popup);
  const kept = window as unknown as { stood?: typeof at };
  const before = kept.stood;
  kept.stood = at;
  let [far, what] = [0, ""];
  for (const [node, was] of before ?? []) {
    const now = at.get(node);
    if (!now) continue;
    // By whichever side it keeps to: a small mark may be drawn a hair small.
    const across = Math.min(Math.abs(now.left - was.left), Math.abs(now.right - was.right), Math.abs(now.x + now.width / 2 - was.x - was.width / 2));
    const off = Math.max(across, Math.abs(now.top - was.top));
    if (off > far) [far, what] = [off, (node.nodeValue ?? (node as Element).getAttribute("aria-label") ?? node.nodeName).trim().slice(0, 40)];
  }
  return { far, what };
};

async function inChromium(url: string, name: string, card: number, into: Measured, notes: string[]) {
  const b = await browse({ base: url, phone: true, motion: true });
  try {
    const page = await b.open(name.startsWith("/") ? name : "/");
    const finger = await fingerOn(page);
    const sheet = await opened(page, finger, name, card);
    if (!sheet) return;
    await Bun.sleep(1200);
    const place = async (when: string, count = true) => {
      const { far, what } = await page.evaluate(stand, sheet);
      if (!count) return;
      worst(into, "out of place (px)", far);
      if (far > limits["out of place (px)"]) notes.push(`${when}: "${what}" is ${far.toFixed(1)} px off`);
    };
    const middle = await topOf(page, sheet);
    for (const way of [-1, 1]) {
      const from = await topOf(page, sheet);
      const start = { x: 120, y: from + 12 };
      const to = (by: number) => finger.move({ x: start.x, y: start.y + way * by });
      await place("", false);
      noteBlur(
        into,
        await eachFrame(page, blurOf, sheet, async () => {
          await finger.down(start);
          await Bun.sleep(40);
          // The first past what Chromium swallows, the next past what only sets
          // the origin (from its content's top edge the whole pull counts).
          for (const by of [18, 19]) {
            await to(by);
            await Bun.sleep(80);
          }
          await stands(page, sheet, (top) => Math.abs(top - from) >= 0.5 && Math.abs(top - from) < 24, "set off by some pixels");
          await place(way < 0 ? "setting off up" : "setting off down");
          const far = way < 0 ? middle + 40 : middle * 0.7;
          for (let by = 40; by < far; by += 30) {
            await to(by);
            await Bun.sleep(16);
          }
          await to(far);
          // Up, held past its full height, where it stands as it will at rest.
          if (way < 0) await stands(page, sheet, (top) => top < 100, "came up to its full height");
          await place("", false);
          await finger.up();
          await Bun.sleep(1300);
        }),
      );
      if (way < 0) await place("come to rest");
    }
    /** Its top drawn down to `far`, and let go once it's held still: to the nearest height, not flicked on. */
    const pull = async (far: number) => {
      const top = await topOf(page, sheet);
      const frames = await eachFrame(page, blurOf, sheet, async () => {
        await finger.drag({ x: 120, y: top + 12 }, { x: 120, y: far + 12 }, { hold: 150 });
        await Bun.sleep(1200);
      });
      noteBlur(into, frames);
    };
    // Down onto its head and back, where the blur meets that: the list folds
    // to it, a panel springs back from some way, and closes from farther.
    if (sheet === listSheet) {
      await pull(screen.height - 110);
      await pull(middle + 40);
    } else await pull(middle + 180);
    Object.assign(into, await longestTasks(page, finger, sheet));
    if (sheet !== listSheet) await pull(screen.height - 100);
  } finally {
    await b.close();
  }
}

/** The page's longest tasks along a slide up and after it, in ms of CPU time. */
async function longestTasks(page: Page, finger: Finger, sheet: string) {
  const browser = page.context().browser();
  const top = await page.evaluate((sheet) => document.querySelector(sheet)?.getBoundingClientRect().top ?? null, sheet);
  if (!browser || top === null || top < 100) return null;
  await page.evaluate(() => document.addEventListener("touchend", () => performance.mark("sheet-let-go"), { capture: true, passive: true }));
  await browser.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "blink.user_timing"] });
  await finger.drag({ x: 120, y: top + 12 }, { x: 120, y: Math.max(70, top - 280) });
  await Bun.sleep(2300);
  type Event = { name: string; pid: number; tid: number; ph: string; ts: number; dur?: number; tdur?: number };
  const { traceEvents } = JSON.parse((await browser.stopTracing()).toString()) as { traceEvents: Event[] };
  const let_go = traceEvents.findLast(({ name }) => name === "sheet-let-go");
  if (!let_go) return null;
  const tasks = traceEvents.filter(({ name, ph, pid, tid }) => name === "RunTask" && ph === "X" && pid === let_go.pid && tid === let_go.tid);
  const longest = (from: number, until: number) =>
    Math.max(0, ...tasks.filter(({ ts }) => ts - let_go.ts >= from * 1000 && ts - let_go.ts < until * 1000).map(({ tdur, dur }) => (tdur ?? dur ?? 0) / 1000));
  return { "longest task sliding (ms)": longest(20, 340), "longest task after (ms)": longest(340, 2300) };
}

// WebKit's libraries fetched, if they are to be, before anything is timed.
await (await launchWebKit()).close();
const targets = await buildsServed({ ref: options.ref, base: !!(options.ab || options.ref) });
let past = false;
for (const name of sheets) {
  const results = new Map<string, Measured>();
  const [why, notes]: string[][] = [[], []];
  // The first card of its kind, the same in both builds, which share a database.
  let card = 0;
  for (const { label, url } of targets.toReversed()) {
    const measured: Measured = {};
    results.set(label, measured);
    const branch = label === "branch";
    while (!(await inWebKit(url, name, card, measured, branch ? why : []))) if (++card > 12) throw new Error(`None of the list's first projects is a ${name}.`);
    await inChromium(url, name, card, measured, branch ? notes : []);
  }
  const labels = targets.map(({ label }) => label);
  console.log(`\n${name.padEnd(28)}${labels.map((label) => label.padStart(9)).join("")}${"limit".padStart(9)}`);
  const branch = results.get("branch")!;
  for (const metric of Object.keys(branch)) {
    const limit = limits[metric];
    const over = limit !== undefined && !(branch[metric] <= limit);
    past ||= over;
    const shown = labels.map((label) => (results.get(label)![metric] ?? Number.NaN).toFixed(Number.isInteger(branch[metric]) ? 0 : 1).padStart(9));
    console.log(`${over ? "✗" : limit === undefined ? " " : "✓"} ${metric.padEnd(26)}${shown.join("")}${(limit === undefined ? "" : String(limit)).padStart(9)}`);
  }
  for (const note of notes) console.log(`  ${note}`);
  if (why.length) console.log(`  Layers made as it set off, by why:\n${why.slice(0, 25).map((line) => `  ${line}`).join("\n")}`);
}
stopServers();
console.log(past ? "\nPast a limit: see the head of scripts/sheets.ts for what each says." : "\nWithin the limits. None of it is an iPhone: say so.");
process.exit(past ? 1 : 0);
