/**
 * The research script's logos (see `scripts/research.ts`): `logos <developer>…`
 * finds each developer's logo where it's the developer's own or free to use
 * (its site's icons and header, Wikidata's logo or coat of arms on Wikimedia
 * Commons) and draws every find as Planfri would show it, numbered, on one
 * sheet; `logo` sends the one picked.
 *
 * Planfri marks a developer with a square of 20 to 64 pixels, so what's
 * wanted is a symbol, not a line of letters. Each logo is drawn on a square
 * tile (`logoTile`) before it's sent: a transparent or white one trimmed and
 * centred on white with even margins, an app icon with a ground of its own
 * out to the edges. A wide logo that begins or ends in a symbol is offered
 * cropped to it too. What was found is kept in the system's temp folder, so
 * `logo <developer> <number>` can name it.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { svgPng, text } from "./research-map";
import { unfree } from "./research-photos";

const cacheDir = join(tmpdir(), "planfri-research", "logo-cache");
const agent = "Mozilla/5.0 (compatible; PlanfriResearch/1.0)";
const sha1 = (value: string | Uint8Array) => createHash("sha1").update(value).digest("hex");

/** The tile as it's sent: three times the largest mark's 64 pixels. */
const tileSize = 192;

/** A logo as it can be drawn: where its picture is, the page it's on, and how to cut it. */
export type LogoPick = {
  /** The picture's address, or a file (a page's own inline SVG, saved). */
  url: string;
  /** The page it's from. */
  source: string;
  /** Part of the picture, in percent of it: left, top, right, bottom. */
  crop?: [number, number, number, number];
  /** A ground to stand on, for a logo made for a dark one: `#1c2420`. */
  ground?: string;
  /** The colour its page draws it in, for an SVG that leaves it to the page. */
  ink?: string;
};
export type FoundLogo = LogoPick & {
  /** What it is: "site icon 180×180", "Wikidata: coat of arms". */
  what: string;
};

// ------------------------------------------------------------ pictures

async function kept(key: string, read: () => Promise<Uint8Array>) {
  const path = join(cacheDir, sha1(key));
  try {
    if (Date.now() - statSync(path).mtimeMs < 86_400_000) return new Uint8Array(readFileSync(path));
  } catch {}
  const bytes = await read();
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(path, bytes);
  return bytes;
}

/** Wikimedia turns away a fetcher in a hurry: one request at a time, a moment between them. */
let wikimedia: Promise<unknown> = Promise.resolve();
/** When a host that asked for a pause may be asked again, kept for the next run too. */
const pausePath = (host: string) => join(cacheDir, `paused-${host}`);
function pausedUntil(host: string) {
  try {
    return Number(readFileSync(pausePath(host), "utf8"));
  } catch {
    return 0;
  }
}

async function get(url: string, accept: string): Promise<Response> {
  if (!/\.(wikidata|wikimedia)\.org$/.test(new URL(url).host)) return ask(url, accept);
  const answer = wikimedia.then(() => ask(url, accept));
  wikimedia = answer.catch(() => {}).then(() => Bun.sleep(1000));
  return answer;
}

async function ask(url: string, accept: string) {
  const { host } = new URL(url);
  let response: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = pausedUntil(host) - Date.now();
    // A long pause isn't waited out: what else is found is drawn, and the rest read another time.
    if (wait > 70_000) throw new Error(`${host} asks for a pause: run it again in ${Math.ceil(wait / 60_000)} min`);
    if (wait > 0) await Bun.sleep(wait);
    response = await fetch(url, {
      headers: { "user-agent": agent, accept, "accept-language": "nb,no;q=0.9,en;q=0.5" },
      signal: AbortSignal.timeout(20_000),
      redirect: "follow",
    });
    if (response.status !== 429 && response.status !== 503) break;
    mkdirSync(cacheDir, { recursive: true });
    const seconds = Number(response.headers.get("retry-after")) || 2 * (attempt + 1);
    writeFileSync(pausePath(host), String(Date.now() + seconds * 1000));
  }
  if (!response?.ok) throw new Error(`HTTP ${response?.status}`);
  return response;
}

async function fetchBytes(url: string) {
  if (!/^https?:/.test(url)) return new Uint8Array(readFileSync(url));
  return kept(url, async () => {
    const response = await get(url, "image/svg+xml,image/png,image/*;q=0.9,*/*;q=0.5");
    if (/html/.test(response.headers.get("content-type") ?? "")) throw new Error("a page, not a picture");
    return new Uint8Array(await response.arrayBuffer());
  });
}

/** An .ico's largest picture, as PNG; sharp reads none. */
async function fromIcon(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22 || view.getUint32(0, true) !== 0x00010000) return undefined;
  const entries = Array.from({ length: view.getUint16(4, true) }, (_, i) => 6 + i * 16)
    .filter((at) => at + 16 <= bytes.length)
    .map((at) => ({
      width: bytes[at] || 256,
      bits: view.getUint16(at + 6, true),
      size: view.getUint32(at + 8, true),
      offset: view.getUint32(at + 12, true),
    }))
    .sort((a, b) => b.width - a.width || b.bits - a.bits);
  for (const { size, offset } of entries) {
    const data = bytes.subarray(offset, offset + size);
    if (data[0] === 0x89 && data[1] === 0x50) return data;
    // A bitmap without its file's header: only the plain 32-bit kind.
    if (data.length < 40 || view.getUint16(offset + 14, true) !== 32) continue;
    const width = view.getInt32(offset + 4, true);
    const height = view.getInt32(offset + 8, true) / 2;
    if (data.length < 40 + width * height * 4) continue;
    const rgba = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const from = 40 + ((height - 1 - y) * width + x) * 4;
        rgba.set([data[from + 2], data[from + 1], data[from], data[from + 3]], (y * width + x) * 4);
      }
    return new Uint8Array(await sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer());
  }
  return undefined;
}

type Pixels = { data: Buffer; width: number; height: number; /** Its own size, if it isn't drawn in lines. */ own?: number };

/** An SVG in the colour its page gives it: for `currentColor`, and for what has none. */
function inked(svg: string, ink: string) {
  const own = svg.replaceAll(/currentColor/gi, ink);
  const [root = ""] = own.match(/<svg\b[^>]*>/i) ?? [];
  return /\sfill=/i.test(root) ? own : own.replace(/<svg\b/i, `<svg fill="${ink}"`);
}

async function pixels(bytes: Uint8Array, ink?: string): Promise<Pixels> {
  let read = (await fromIcon(bytes)) ?? bytes;
  // An SVG that says it's XML 1.1 is refused for it alone.
  if (read[0] === 0x3c) {
    const svg = Buffer.from(read).toString("utf8").replace(/^<\?xml[^>]*\?>/, "");
    read = Buffer.from(ink ? inked(svg, ink) : svg);
  }
  const meta = await sharp(read, { limitInputPixels: false }).metadata();
  const long = Math.max(meta.width ?? 0, meta.height ?? 0);
  if (!long) throw new Error("not a picture sharp can read");
  const lines = meta.format === "svg";
  // Drawn in lines: as large as wanted. sharp's density is at most 100 000.
  const density = lines ? Math.min(2400, Math.max(72, (72 * 1000) / long)) : undefined;
  const { data, info } = await sharp(read, { limitInputPixels: false, ...(density && { density }) })
    .rotate()
    .resize({ width: 1000, height: 1000, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, ...(!lines && { own: long }) };
}

type Box = { left: number; top: number; width: number; height: number };

function cut({ data, width, own }: Pixels, box: Box): Pixels {
  const part = Buffer.alloc(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    const from = ((box.top + y) * width + box.left) * 4;
    data.copy(part, y * box.width * 4, from, from + box.width * 4);
  }
  return { data: part, width: box.width, height: box.height, own };
}

type Colour = [number, number, number];
const hex = ([r, g, b]: Colour) => `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
const near = (a: Colour, b: Colour, by: number) => a.every((value, i) => Math.abs(value - b[i]) <= by);
const white: Colour = [255, 255, 255];

/**
 * The colour most of the picture's outermost pixels have, how many of them
 * have it, and whether the picture is filled in out to its corners (which
 * may be rounded), as a shield or a disc isn't, nor a shape with holes.
 */
function edge({ data, width, height }: Pixels) {
  const ring: Colour[] = [];
  let total = 0;
  const at = (x: number, y: number) => {
    total++;
    const i = (y * width + x) * 4;
    if (data[i + 3] > 240) ring.push([data[i], data[i + 1], data[i + 2]]);
  };
  // One pixel in: the outermost is often blended with what's outside.
  const inset = Math.min(1, Math.floor(Math.min(width, height) / 4));
  for (let x = inset; x < width - inset; x++) {
    at(x, inset);
    at(x, height - 1 - inset);
  }
  for (let y = inset; y < height - inset; y++) {
    at(inset, y);
    at(width - 1 - inset, y);
  }
  const middle = (channel: number) => ring.map((pixel) => pixel[channel]).sort((a, b) => a - b)[ring.length >> 1] ?? 255;
  const colour: Colour = [middle(0), middle(1), middle(2)];
  // A grid over all but the outer eighth, its corners just inside rounded ones.
  const steps = Array.from({ length: 39 }, (_, i) => 0.12 + (0.76 * i) / 38);
  const solid = steps.every((x) =>
    steps.every((y) => data[(Math.floor(y * height) * width + Math.floor(x * width)) * 4 + 3] > 240),
  );
  const filled = ring.length / total > 0.55 && solid;
  return { colour, filled, same: ring.filter((pixel) => near(pixel, colour, 14)).length / total };
}

/** Whether a pixel is the logo's: filled in, and not its white or plain ground. */
const drawn = (data: Buffer, i: number, ground: Colour | undefined) =>
  data[i + 3] > 24 && !(ground && near([data[i], data[i + 1], data[i + 2]], ground, 12));

function bounds({ data, width, height }: Pixels, ground: Colour | undefined): Box | undefined {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (drawn(data, (y * width + x) * 4, ground)) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
  return right < 0 ? undefined : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** Whether what's drawn would be lost on white: a logo made for a dark ground. */
function pale({ data }: Pixels) {
  let [all, light] = [0, 0];
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3] > 128) {
      all++;
      if (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2] > 222) light++;
    }
  return all > 0 && light / all > 0.6;
}

/**
 * A wide logo's symbol, where it stands before or after the letters: the
 * part up to the first gap clearly wider than those between letters, or
 * from the last one, if about as wide as it's tall.
 */
function symbolBox(image: Pixels, ground: Colour | undefined, box: Box): Box | undefined {
  if (box.width < box.height * 1.7) return undefined;
  const filled = Array.from({ length: box.width }, (_, x) => {
    for (let y = 0; y < box.height; y++)
      if (drawn(image.data, ((box.top + y) * image.width + box.left + x) * 4, ground)) return true;
    return false;
  });
  const gaps: { from: number; to: number }[] = [];
  for (let x = 0; x < filled.length; x++)
    if (!filled[x]) {
      const last = gaps.at(-1);
      if (last && last.to === x) last.to++;
      else gaps.push({ from: x, to: x + 1 });
    }
  const wide = (gap: { from: number; to: number }) => gap.to - gap.from;
  const middle = gaps.map(wide).sort((a, b) => a - b)[gaps.length >> 1] ?? 0;
  const clear = gaps.filter((gap) => wide(gap) >= box.height * 0.05 && (gaps.length < 3 || wide(gap) >= middle * 1.6));
  const squarish = (width: number) => width >= box.height * 0.45 && width <= box.height * 1.6;
  const first = clear.find((gap) => squarish(gap.from));
  const last = clear.findLast((gap) => squarish(box.width - gap.to));
  const part = first ? { from: 0, to: first.from } : last ? { from: last.to, to: box.width } : undefined;
  if (!part) return undefined;
  const slice = { left: box.left + part.from, top: box.top, width: part.to - part.from, height: box.height };
  const own = bounds(cut(image, slice), ground);
  return own && { left: slice.left + own.left, top: slice.top + own.top, width: own.width, height: own.height };
}

export type LogoTile = {
  /** The tile, as PNG, `tileSize` square. */
  png: Buffer;
  /** What to know before using it. */
  issues: string[];
  /** Its symbol alone, in percent of the picture, if it's a wide logo with one. */
  symbol?: LogoPick["crop"];
};

/** A logo drawn on its square tile (see above). */
export async function logoTile(pick: LogoPick): Promise<LogoTile> {
  let image = await pixels(await fetchBytes(pick.url), pick.ink);
  const issues: string[] = [];
  const whole = { left: 0, top: 0, width: image.width, height: image.height };
  let part = whole;
  if (pick.crop) {
    const [left, top, right, bottom] = pick.crop.map((value) => value / 100);
    part = {
      left: Math.round(left * image.width),
      top: Math.round(top * image.height),
      width: Math.max(1, Math.round((right - left) * image.width)),
      height: Math.max(1, Math.round((bottom - top) * image.height)),
    };
    image = cut(image, part);
  }
  const rim = edge(image);
  // Filled to its edges in one colour (its corners may be rounded): its own ground.
  const grounded = rim.filled && rim.same > 0.55;
  const onWhite = grounded && near(rim.colour, white, 10);
  const ratio = image.width / image.height;
  let ground = pick.ground ?? "#ffffff";
  let box: Box | undefined;
  let share = 0.8;
  let symbol: LogoTile["symbol"];
  if (rim.filled && !onWhite && ratio > 0.8 && ratio < 1.25) {
    // An app icon: out to the tile's edges, its ground under rounded corners.
    ground = pick.ground ?? hex(rim.colour);
    box = { left: 0, top: 0, width: image.width, height: image.height };
    share = 1;
  } else {
    const plain = grounded ? rim.colour : undefined;
    box = bounds(image, plain);
    if (!box) throw new Error("nothing drawn on it");
    if (grounded && !onWhite) ground = pick.ground ?? hex(rim.colour);
    const found = pick.crop ? undefined : symbolBox(image, plain, box);
    if (found) {
      const round = (value: number) => Math.round(value * 10) / 10;
      symbol = [
        round((found.left / image.width) * 100),
        round((found.top / image.height) * 100),
        round(((found.left + found.width) / image.width) * 100),
        round(((found.top + found.height) / image.height) * 100),
      ];
    }
    if (box.width > box.height * 2.2) issues.push("wide: hard to read as a small square; prefer a symbol");
    if (!plain && !pick.ground && pale(cut(image, box))) issues.push("pale, made for a dark ground: give its ground");
  }
  const logo = cut(image, box);
  const scale = image.own ? image.own / Math.max(whole.width, whole.height) : Infinity;
  if (Math.max(logo.width, logo.height) * scale < 72) issues.push("small: blurred on a sharp screen");
  const inner = Math.round(tileSize * share);
  const drawing = await sharp(logo.data, { raw: { width: logo.width, height: logo.height, channels: 4 } })
    .resize({ width: inner, height: inner, fit: share === 1 ? "cover" : "inside" })
    .png()
    .toBuffer();
  const png = await sharp({ create: { width: tileSize, height: tileSize, channels: 3, background: ground } })
    .composite([{ input: drawing, gravity: "centre" }])
    .png()
    .toBuffer();
  return { png, issues, ...(symbol && { symbol }) };
}

/** The tile as it's sent: WebP without loss, some 1 to 6 kB. */
export const uploadableLogo = (tile: LogoTile) => sharp(tile.png).webp({ lossless: true }).toBuffer();

// ------------------------------------------------------------ finding

/** The icons and header logos a developer's site names. */
async function fromSite(site: string): Promise<FoundLogo[]> {
  const response = await get(site, "text/html");
  const base = response.url || site;
  const html = await response.text();
  const found: { url: string; what: string; rank: number }[] = [];
  const resolve = (url: string | null | undefined) => {
    if (!url || url.startsWith("data:")) return undefined;
    try {
      return new URL(url.trim().replaceAll("&amp;", "&"), base).href;
    } catch {
      return undefined;
    }
  };
  const add = (url: string | undefined, what: string, rank: number) => {
    if (url) found.push({ url, what, rank });
  };
  let manifest: string | undefined;
  await new HTMLRewriter()
    .on("link[rel][href]", {
      element(el) {
        const rel = el.getAttribute("rel")!.toLowerCase();
        const href = resolve(el.getAttribute("href"));
        const size = parseInt(el.getAttribute("sizes") ?? "", 10) || 0;
        if (/\bmanifest\b/.test(rel)) manifest = href;
        else if (/apple-touch-icon/.test(rel)) add(href, `site's app icon ${size || ""}`, 1000 + size);
        else if (/\bicon\b/.test(rel) && !/mask/.test(rel))
          add(href, `site's icon ${size || ""}`, /\.svg(\?|$)/.test(href ?? "") ? 1100 : size);
      },
    })
    .on("img", {
      element(el) {
        const src = el.getAttribute("src") ?? el.getAttribute("data-src");
        const words = [src, el.getAttribute("alt"), el.getAttribute("class"), el.getAttribute("id")].join(" ");
        if (/logo|våpen|vapen/i.test(words)) add(resolve(src), "logo on the site", 900 - found.length);
      },
    })
    .transform(new Response(html))
    .text();
  if (manifest)
    try {
      const { icons = [] } = (await (await get(manifest, "application/json")).json()) as {
        icons?: { src: string; sizes?: string; purpose?: string }[];
      };
      for (const icon of icons) {
        const size = parseInt(icon.sizes ?? "", 10) || 0;
        const url = URL.canParse(icon.src, manifest) ? new URL(icon.src, manifest).href : undefined;
        if (icon.purpose !== "monochrome") add(url, `site's app icon ${size || ""}`, 980 + Math.min(size, 100) / 10);
      }
    } catch {}
  // Where they lie when a page doesn't say.
  if (!found.some(({ rank }) => rank >= 1000)) add(resolve("/apple-touch-icon.png"), "site's app icon", 990);
  add(resolve("/favicon.ico"), "site's icon", 1);
  const logos = found.sort((a, b) => b.rank - a.rank).map(({ url, what }) => ({ url, what: what.trim(), source: base }));
  // A logo written into the page itself: the first SVG something calls a logo.
  const inline = [...html.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)].find(
    ({ 0: svg, index }) =>
      svg.length > 400 && /logo/i.test(`${html.slice(Math.max(0, index - 400), index)}${svg.slice(0, 300)}`) && !/<use\b/i.test(svg),
  )?.[0];
  if (inline) {
    mkdirSync(cacheDir, { recursive: true });
    const file = join(cacheDir, `${sha1(inline).slice(0, 16)}.svg`);
    writeFileSync(file, /\sxmlns=/.test(inline) ? inline : inline.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"'));
    logos.splice(Math.min(3, logos.length), 0, { url: file, what: "logo in the page (SVG)", source: base });
  }
  return logos;
}

type Claim = {
  rank: string;
  mainsnak?: { datavalue?: { value?: unknown } };
  qualifiers?: Record<string, unknown>;
};

async function wikidata<T>(params: Record<string, string>) {
  const url = `https://www.wikidata.org/w/api.php?${new URLSearchParams({ format: "json", ...params })}`;
  const bytes = await kept(url, async () => new Uint8Array(await (await get(url, "application/json")).arrayBuffer()));
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

/** Its logo and coat of arms by Wikidata, their files on Commons, and the site it names. */
async function fromWikidata(name: string): Promise<{ logos: FoundLogo[]; website?: string; entity?: string }> {
  type Hit = { id: string; label?: string; description?: string };
  const { search = [] } = await wikidata<{ search?: Hit[] }>({
    action: "wbsearchentities", search: name, language: "nb", uselang: "nb", type: "item", limit: "5",
  });
  // A municipality or a county by its description, else what's named so.
  const public_ = /kommune$/i.test(name);
  const hit = public_ ? search.find((item) => /kommune/i.test(item.description ?? "")) : search[0];
  if (!hit) return { logos: [] };
  const { entities } = await wikidata<{ entities: Record<string, { claims?: Record<string, Claim[]> }> }>({
    action: "wbgetentities", ids: hit.id, props: "claims",
  });
  const claims = entities[hit.id]?.claims ?? {};
  const values = (property: string) => {
    // Those not said to have ended, the preferred alone if there is one.
    const now = (claims[property] ?? []).filter((claim) => claim.rank !== "deprecated" && !claim.qualifiers?.P582);
    const preferred = now.filter((claim) => claim.rank === "preferred");
    return (preferred.length ? preferred : now)
      .map((claim) => claim.mainsnak?.datavalue?.value)
      .filter((value): value is string => typeof value === "string");
  };
  const entity = `${hit.label ?? hit.id}${hit.description ? `, ${hit.description}` : ""}`;
  const files = (property: string, what: string) =>
    values(property)
      .slice(-2)
      .map((file): FoundLogo => {
        const name = file.replaceAll(" ", "_");
        const title = encodeURIComponent(name);
        const hash = createHash("md5").update(name).digest("hex");
        return {
          // Where Commons keeps it, by its name's hash: one request, not a redirect's three.
          url: `https://upload.wikimedia.org/wikipedia/commons/${hash[0]}/${hash.slice(0, 2)}/${title}`,
          source: `https://commons.wikimedia.org/wiki/File:${title}`,
          what: `Wikidata: ${what}`,
        };
      });
  return {
    logos: [...files("P94", "coat of arms"), ...files("P8972", "small logo"), ...files("P2910", "icon"), ...files("P154", "logo")],
    website: values("P856").at(-1),
    entity,
  };
}

export type LogoListing = {
  slug: string;
  name: string;
  /** The sites looked on. */
  website?: string;
  /** What Wikidata took the name for, to tell it's the right one. */
  entity?: string;
  found: (FoundLogo & { issues: string[] })[];
  failed: string[];
};

const listingPath = (slug: string) => join(cacheDir, `found-${slug}.json`);

/** What `logos` found for a developer today, by its slug. */
export function recordedLogos(slug: string): LogoListing | undefined {
  try {
    if (Date.now() - statSync(listingPath(slug)).mtimeMs > 86_400_000) return undefined;
    return JSON.parse(readFileSync(listingPath(slug), "utf8")) as LogoListing;
  } catch {
    return undefined;
  }
}

/** The most finds drawn for a developer: a row of the sheet. */
const atMost = 8;

/** A developer's logo wherever it may be found, each drawn on its tile, near copies once. */
export async function findLogos(developer: { slug: string; name: string; website?: string }, given?: string) {
  const failed: string[] = [];
  const because = (error: unknown) => (error instanceof Error ? error.message : String(error));
  const known = await fromWikidata(developer.name).catch((error) => {
    failed.push(`Wikidata: ${because(error)}`);
    return { logos: [], website: undefined, entity: undefined };
  });
  // Wikidata's first: the site its projects' pages are on may be a project's own.
  const websites = given ? [given] : [known.website, developer.website].filter((site): site is string => !!site);
  const site: FoundLogo[] = [];
  const hosts = new Set<string>();
  for (const website of websites) {
    const { origin, host, href } = new URL(website);
    const name = host.replace(/^www\./, "");
    if (hosts.has(name)) continue;
    hosts.add(name);
    let read = false;
    // A page that has moved: the site's first one instead.
    for (const page of new Set([href, `${origin}/`]))
      try {
        site.push(...(await fromSite(page)));
        read = true;
        break;
      } catch (error) {
        failed.push(`${page}: ${because(error)}`);
      }
    // A site that shows scripts no pages may still show them its icons.
    if (!read)
      for (const path of ["/apple-touch-icon.png", "/favicon.ico"])
        site.push({ url: `${origin}${path}`, what: "site's icon", source: `${origin}/` });
  }
  const candidates = [...known.logos, ...site].filter(
    (logo, i, all) => !unfree(logo.url) && all.findIndex((other) => other.url === logo.url) === i,
  );
  const drawn: { logo: FoundLogo; tile: LogoTile; look: Buffer }[] = [];
  const add = async (logo: FoundLogo, tile: LogoTile) => {
    // The same picture at another size looks the same small.
    const look = await sharp(tile.png).resize(16, 16).greyscale().raw().toBuffer();
    const twin = drawn.some((other) => {
      let off = 0;
      for (let i = 0; i < look.length; i++) off += Math.abs(look[i] - other.look[i]);
      return off / look.length < 6;
    });
    if (!twin) drawn.push({ logo, tile, look });
  };
  for (const logo of candidates.slice(0, 16)) {
    if (drawn.length >= atMost) break;
    try {
      const tile = await logoTile(logo);
      if (tile.symbol) {
        const part = { ...logo, crop: tile.symbol, what: `${logo.what}, its symbol` };
        await add(part, await logoTile(part));
      }
      await add(logo, tile);
    } catch (error) {
      if (!/^HTTP 404|a page, not/.test(because(error))) failed.push(`${logo.url}: ${because(error)}`);
    }
  }
  const finds = drawn.slice(0, atMost);
  const listing: LogoListing = {
    slug: developer.slug,
    name: developer.name,
    ...(hosts.size && { website: [...hosts].join(", ") }),
    entity: known.entity,
    found: finds.map(({ logo, tile }) => ({ ...logo, issues: tile.issues })),
    failed,
  };
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(listingPath(developer.slug), JSON.stringify(listing));
  return { listing, tiles: finds.map(({ tile }) => tile) };
}

// ------------------------------------------------------------ the sheet

const themes = [
  { ground: "#ffffff", border: "#e4e7e3" },
  { ground: "#1b211e", border: "#313834" },
];

/** A tile with the mark's corners and hairline, at a size. */
async function mark(png: Buffer, size: number, radius: number, border: string) {
  const mask = Buffer.from(`<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}"/></svg>`);
  const line = Buffer.from(
    `<svg width="${size}" height="${size}"><rect x=".5" y=".5" width="${size - 1}" height="${size - 1}" rx="${radius - 0.5}" fill="none" stroke="${border}"/></svg>`,
  );
  return sharp(await sharp(png).resize(size, size).composite([{ input: line }]).png().toBuffer())
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
}

/**
 * Developers' logos on one sheet, a row each: numbered, large and at the
 * sizes Planfri shows them (36 and 24 pixels), on the light and dark themes.
 */
export async function logoSheet(rows: { title: string; tiles: LogoTile[] }[], out: string) {
  const cell = { w: 156, h: 122 };
  const head = 26;
  const columns = Math.max(4, ...rows.map((row) => row.tiles.length));
  const width = columns * cell.w;
  const layers: OverlayOptions[] = [];
  for (const [at, row] of rows.entries()) {
    const top = at * (head + cell.h);
    const labels = row.tiles.map((_, i) => text(i * cell.w + 8, head + 14, `${i + 1}`, 14, "#111")).join("");
    for (const [i, tile] of row.tiles.entries()) {
      const left = i * cell.w;
      layers.push({ input: await mark(tile.png, 88, 14, themes[0].border), left: left + 22, top: top + head + 8 });
      for (const [side, theme] of themes.entries()) {
        const y = top + head + 4 + side * 58;
        layers.push({
          input: { create: { width: 38, height: 58, channels: 3, background: theme.ground } },
          left: left + 114,
          top: y,
        });
        layers.push({ input: await mark(tile.png, 24, 5, theme.border), left: left + 121, top: y + 4 });
        layers.push({ input: await mark(tile.png, 20, 5, theme.border), left: left + 123, top: y + 33 });
      }
    }
    layers.push({
      input: svgPng(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${head + cell.h}">${text(8, 19, row.title.slice(0, 90), 14, "#111")}${labels}</svg>`,
      ),
      left: 0,
      top,
    });
  }
  await sharp({
    create: { width, height: rows.length * (head + cell.h), channels: 3, background: "#eef0ed" },
  })
    .composite(layers)
    .png()
    .toFile(out);
  return out;
}
