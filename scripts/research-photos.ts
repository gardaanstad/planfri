/**
 * The research script's photos (see `scripts/research.ts`): `photos <page>`
 * lists the pictures a page shows, each with its size and what the page
 * says of it (alt text, caption, the credit in it), and draws them small
 * and numbered on one sheet to look at. A Wikipedia article or a Wikimedia
 * Commons file comes from Wikimedia's API, with each picture's author,
 * licence and date and its file page on Commons. What a page showed is kept
 * in the system's temp folder, so `check` can tell that a photo is one its
 * `source` shows, and the pictures themselves, so `check` and `suggest`
 * needn't fetch them again.
 *
 * `suggest` copies a photo to Planfri rather than linking to it: shrunk to
 * 2000 pixels on its long edge, as WebP, without its metadata.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { svgPng, text } from "./research-map";

const dir = join(tmpdir(), "planfri-research");
const cacheDir = join(dir, "photo-cache");
const agent = "Mozilla/5.0 (compatible; PlanfriResearch/1.0)";

/** An address as it compares: no fragment, `www.` or closing slash. */
export function address(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.host.replace(/^www\./, "")}${parsed.pathname.replace(/\/$/, "")}${parsed.search}`;
  } catch {
    return url;
  }
}

const sha1 = (value: string | Uint8Array) => createHash("sha1").update(value).digest("hex");

/** A picture a page shows, as `photos` found it. */
export type FoundPhoto = {
  /** The picture, as large as the page offers it. */
  url: string;
  /** Other addresses of the same picture (smaller sizes, the original). */
  also?: string[];
  width: number;
  height: number;
  alt?: string;
  caption?: string;
  /** Who the page credits, read off its caption or alt text, or Commons' author and licence. */
  credit?: string;
  /** Wikimedia's: its licence, and when it was taken. */
  licence?: string;
  date?: string;
  /** The page that is its source: Commons' file page for Wikimedia's. */
  page: string;
  /** The page's share picture (`og:image`), or the article's lead picture. */
  lead?: boolean;
};

export type PhotoListing = { page: string; title: string; photos: FoundPhoto[] };

const listingPath = (page: string) => join(dir, `photos-${sha1(address(page)).slice(0, 12)}.json`);

/** What `photos` found on a page today, if it was asked. */
export function recordedListing(page: string): PhotoListing | undefined {
  try {
    const path = listingPath(page);
    if (Date.now() - statSync(path).mtimeMs > 86_400_000) return undefined;
    return JSON.parse(readFileSync(path, "utf8")) as PhotoListing;
  } catch {
    return undefined;
  }
}

function record(listing: PhotoListing) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(listingPath(listing.page), JSON.stringify(listing));
}

/** The photo among those a page showed, by any of its addresses. */
export function foundOn(listing: PhotoListing, url: string) {
  const wanted = address(url);
  return listing.photos.find((photo) => [photo.url, ...(photo.also ?? [])].some((other) => address(other) === wanted));
}

// ------------------------------------------------------------ where from

/**
 * Hosts whose pictures aren't free to use (news, picture agencies, stock,
 * social media, map services), for pages and for the pictures themselves.
 */
const unfreeHosts = [
  // News, and the picture servers they use.
  "nrk.no", "vg.no", "vgc.no", "dagbladet.no", "aftenposten.no", "dn.no", "e24.no", "tu.no", "bt.no",
  "adressa.no", "aftenbladet.no", "nettavisen.no", "tv2.no", "nyheter.tv2.no", "ntb.no", "acdn.no",
  "budstikka.no", "ba.no", "fvn.no", "smp.no", "h-a.no", "ta.no", "oa.no", "rb.no", "glomdalen.no",
  "itromso.no", "nordlys.no", "an.no", "rbnett.no", "tk.no", "sa.no", "dt.no", "laagendalsposten.no",
  "klassekampen.no", "morgenbladet.no", "finansavisen.no", "bygg.no", "byggeindustrien.no", "estate.no",
  "abcnyheter.no", "document.no", "schibsted.com", "polaris.no",
  // Picture agencies and stock.
  "gettyimages.com", "gettyimages.no", "shutterstock.com", "istockphoto.com", "alamy.com", "adobe.com",
  "stock.adobe.com", "dreamstime.com", "depositphotos.com", "123rf.com", "scanpix.no", "unsplash.com",
  "pexels.com", "pixabay.com",
  // Social media.
  "facebook.com", "fbcdn.net", "instagram.com", "cdninstagram.com", "twitter.com", "x.com", "twimg.com",
  "linkedin.com", "licdn.com", "tiktok.com", "youtube.com", "ytimg.com", "pinterest.com", "pinimg.com",
  "flickr.com", "staticflickr.com",
  // Map and street pictures.
  "google.com", "googleapis.com", "gstatic.com", "googleusercontent.com", "mapillary.com", "bing.com",
];

/** Why a page's or picture's pictures aren't Planfri's to show, if they aren't. */
export function unfree(url: string) {
  let host: string;
  try {
    host = new URL(url).host.replace(/^www\./, "");
  } catch {
    return undefined;
  }
  const blocked = unfreeHosts.find((other) => host === other || host.endsWith(`.${other}`));
  return blocked && `${blocked}'s pictures aren't free to use (news, picture agencies, stock, social media and map services aren't); take the developer's, the municipality's or Wikimedia Commons'`;
}

/** A licence on Commons that isn't free, or none. */
export const unfreeLicence = (licence: string | undefined) =>
  !licence || /fair use|non-?free|copyright(ed)?\b|all rights/i.test(licence);

// ------------------------------------------------------------ pictures

export type Picture = { bytes: Uint8Array; width: number; height: number; format: string };

/** A picture by its address, from the cache or fetched (with the page it's on as referrer). */
export async function fetchPicture(url: string, referrer?: string): Promise<Picture | { error: string }> {
  const path = join(cacheDir, sha1(url));
  let bytes: Uint8Array | undefined;
  try {
    bytes = new Uint8Array(readFileSync(path));
  } catch {}
  if (!bytes) {
    try {
      let response: Response | undefined;
      // Wikimedia and others ask a fetcher in a hurry to wait.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await Bun.sleep(1500 * attempt);
        response = await fetch(url, {
          headers: { "user-agent": agent, accept: "image/avif,image/webp,image/*;q=0.9", ...(referrer && { referer: referrer }) },
          signal: AbortSignal.timeout(20_000),
          redirect: "follow",
        });
        if (response.status !== 429 && response.status !== 503) break;
      }
      if (!response?.ok) return { error: `HTTP ${response?.status}` };
      const type = response.headers.get("content-type") ?? "";
      if (type && !type.startsWith("image/") && !type.includes("octet-stream"))
        return { error: `not a picture (${type})` };
      const length = Number(response.headers.get("content-length"));
      if (length > 40_000_000) return { error: "over 40 MB" };
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(path, bytes);
  }
  try {
    const meta = await sharp(bytes, { limitInputPixels: false }).metadata();
    if (!meta.width || !meta.height || meta.format === "svg") return { error: "not a photo" };
    // Turned as its EXIF says, as browsers show it.
    const turned = (meta.orientation ?? 1) >= 5;
    return {
      bytes,
      width: turned ? meta.height : meta.width,
      height: turned ? meta.width : meta.height,
      format: meta.format ?? "unknown",
    };
  } catch {
    return { error: "not a picture sharp can read" };
  }
}

/** A picture as it goes to Planfri: at most 2000 pixels on its long edge, WebP, without metadata. */
export function uploadable(bytes: Uint8Array) {
  return sharp(bytes, { limitInputPixels: false })
    .rotate()
    .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer();
}

/** Pictures small and numbered on one sheet, three to a row, with a line under each. */
export async function contactSheet(items: { bytes: Uint8Array; label: string }[], out: string) {
  const cell = { w: 420, h: 330 };
  const columns = Math.min(3, items.length);
  const tiles: OverlayOptions[] = [];
  for (const [i, item] of items.entries()) {
    const left = (i % columns) * cell.w;
    const top = Math.floor(i / columns) * cell.h;
    const small = await sharp(item.bytes, { limitInputPixels: false })
      .rotate()
      .resize({ width: cell.w - 16, height: cell.h - 46, fit: "inside" })
      .png()
      .toBuffer({ resolveWithObject: true });
    tiles.push({ input: small.data, left: left + Math.round((cell.w - small.info.width) / 2), top: top + 8 });
    tiles.push({
      input: svgPng(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${cell.w}" height="34">${text(8, 23, item.label.slice(0, 52), 15, "#111")}</svg>`,
      ),
      left,
      top: top + cell.h - 36,
    });
  }
  const rows = Math.ceil(items.length / columns);
  await sharp({ create: { width: cell.w * columns, height: cell.h * rows, channels: 3, background: "#e5e7eb" } })
    .composite(tiles)
    .jpeg({ quality: 82 })
    .toFile(out);
  return out;
}

// ------------------------------------------------------------ reading pages

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** HTML's character references as the characters (HTMLRewriter leaves them in attributes and text). */
const decode = (html: string) =>
  html.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name: string) =>
    name[0] === "#"
      ? String.fromCodePoint(name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1)))
      : (entities[name.toLowerCase()] ?? whole),
  );
const tags = (html: string) =>
  decode(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

/**
 * Who a caption or alt text credits: «Foto: Trond Isaksen / Bane NOR»,
 * «Illustrasjon: Snøhetta», «Foto Trond Isaksen». Without a colon only a
 * name counts, since a caption says what it shows the same way:
 * «Illustrasjon av nye Ski torg», «Bildet viser …».
 */
export function creditIn(words: string | undefined) {
  const match =
    words?.match(
      /(?:^|[\s(|.,–-])(?:foto(?:graf)?|fotografi|illustrasjon(?:er)?|ill\.|bilde|photo(?:graph)?|kilde|kreditering|copyright)\s*[:©]\s*([^|\n()]{2,100})/i,
    ) ??
    words?.match(/©\s*([^|\n()]{2,100})/) ??
    words?.match(/(?:^|[\s(|.,–-])(?:[Ff]oto(?:graf)?|[Ii]llustrasjon|[Ii]ll\.|[Pp]hoto|[Cc]opyright)\s+(\p{Lu}[^|\n()]{1,99})/u);
  return match?.[1]
    .replace(/^(?:foto|illustrasjon)\s*:\s*/i, "")
    .replace(/\s+[–-]\s*(?:Klikk for .*)?$/, "")
    .replace(/[.,;:\s]+$/, "")
    .trim();
}

/** The largest picture a `srcset` offers. */
function largest(srcset: string) {
  let best: { url: string; size: number } | undefined;
  for (const part of srcset.split(/,\s+/)) {
    const [url, descriptor = "1x"] = part.trim().split(/\s+/);
    if (!url) continue;
    const size = parseFloat(descriptor) * (descriptor.endsWith("x") ? 1000 : 1);
    if (!best || size > best.size) best = { url, size };
  }
  return best?.url;
}

type Candidate = { urls: string[]; alt?: string; caption?: string; lead?: boolean };

/** A picture's address's query that only resizes or crops it (`?mode=crop&width=430`, `?w=640`). */
const resizing = /^(w|h|width|height|mode|crop|anchor|quality|q|format|fm|fit|auto|rmode|scale|size|preset|transform|dpr|ranchor|center|bgcolor|v)$/i;

/** The picture as large as its server has it: without a query that only resizes it. */
function unresized(url: string) {
  const parsed = new URL(url);
  const keys = [...parsed.searchParams.keys()];
  if (!keys.length || !keys.every((key) => resizing.test(key))) return undefined;
  parsed.search = "";
  return parsed.href;
}

/** Shown at most this size (by its attributes or its address's query): a thumbnail, a face or an icon. */
function tiny(url: string, width: string | null, height: string | null) {
  const query = new URL(url).searchParams;
  const sizes = [
    [width, height],
    [query.get("width") ?? query.get("w"), query.get("height") ?? query.get("h")],
  ];
  return sizes.some(([w, h]) => w && h && Number(w) <= 160 && Number(h) <= 160);
}

/** The pictures a web page shows, in order: its share picture first, then each `<img>` and `<picture>`. */
async function pagePictures(html: string, base: string) {
  const candidates: Candidate[] = [];
  const figures: { caption: string; members: Candidate[] }[] = [];
  let picture: string[] | undefined;
  let inCaption = 0;
  let title = "";
  let inTitle = false;
  const resolve = (url: string | null | undefined) => {
    if (!url || url.startsWith("data:")) return undefined;
    try {
      return new URL(decode(url.trim()), base).href;
    } catch {
      return undefined;
    }
  };
  const rewriter = new HTMLRewriter()
    .on("title", {
      element(el) {
        inTitle = true;
        el.onEndTag(() => {
          inTitle = false;
        });
      },
      text(chunk) {
        if (inTitle) title += chunk.text;
      },
    })
    .on('meta[property="og:image"], meta[property="og:image:url"], meta[name="twitter:image"]', {
      element(el) {
        const url = resolve(el.getAttribute("content"));
        if (url) candidates.unshift({ urls: [unresized(url), url].filter((other): other is string => !!other), lead: true });
      },
    })
    .on("figure", {
      element(el) {
        figures.push({ caption: "", members: [] });
        el.onEndTag(() => {
          const figure = figures.pop();
          const caption = figure && tags(figure.caption);
          if (caption) for (const member of figure.members) member.caption ??= caption;
        });
      },
    })
    .on("figcaption, [class*=caption], [class*=credit], [class*=byline], [class*=copyright], [class*=photographer]", {
      element(el) {
        inCaption++;
        el.onEndTag(() => {
          inCaption--;
          const figure = figures.at(-1);
          if (figure) figure.caption += " ";
        });
      },
      text(chunk) {
        const figure = figures.at(-1);
        if (inCaption && figure) figure.caption += chunk.text;
      },
    })
    .on("picture", {
      element(el) {
        picture = [];
        el.onEndTag(() => {
          picture = undefined;
        });
      },
    })
    .on("picture source", {
      element(el) {
        const url = resolve(largest(el.getAttribute("srcset") ?? el.getAttribute("data-srcset") ?? ""));
        if (url) picture?.push(url);
      },
    })
    .on("img", {
      element(el) {
        const srcset = el.getAttribute("srcset") ?? el.getAttribute("data-srcset") ?? "";
        const urls = [
          ...(picture ?? []),
          resolve(srcset && largest(srcset)),
          resolve(el.getAttribute("data-src") ?? el.getAttribute("data-original") ?? el.getAttribute("data-lazy-src")),
          resolve(el.getAttribute("src")),
        ].filter((url): url is string => !!url);
        if (!urls.length || tiny(urls.at(-1)!, el.getAttribute("width"), el.getAttribute("height"))) return;
        const alt = tags(el.getAttribute("alt") ?? el.getAttribute("title") ?? "") || undefined;
        // The largest first: the picture without a resizing query, then the page's own sizes.
        const largestFirst = urls.flatMap((url) => [unresized(url), url]).filter((url): url is string => !!url);
        const candidate: Candidate = { urls: [...new Set(largestFirst)], alt };
        candidates.push(candidate);
        figures.at(-1)?.members.push(candidate);
      },
    });
  await rewriter.transform(new Response(html)).text();
  return { title: tags(title), candidates };
}

/** Logos, icons and the like, by address: never a project's photo. */
const notPhoto =
  /\.(svg|gif|ico)(\?|$)|logo|icon|sprite|avatar|favicon|placeholder|spinner|blank\.|pixel|tracking|emoji|badge|kontaktperson|ansatte|portrett|profilbilde|byline/i;

async function webPage(url: string): Promise<PhotoListing | { error: string }> {
  const response = await fetch(url, {
    headers: { "user-agent": agent, "accept-language": "nb,no;q=0.9,en;q=0.5" },
    signal: AbortSignal.timeout(20_000),
    redirect: "follow",
  }).catch((error: Error) => ({ error: error.message }) as const);
  if ("error" in response) return response;
  if (!response.ok) return { error: `HTTP ${response.status}` };
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("html")) return { error: `not a web page (${type})` };
  const base = response.url || url;
  const { title, candidates } = await pagePictures(await response.text(), base);
  // One per picture: the same address twice is one candidate, whatever else it was given with.
  const kept: Candidate[] = [];
  for (const candidate of candidates) {
    const urls = candidate.urls.filter((other) => !notPhoto.test(new URL(other).pathname));
    if (!urls.length) continue;
    const same = kept.find((other) => other.urls.some((known) => urls.includes(known)));
    if (same) {
      same.urls = [...new Set([...same.urls, ...urls])];
      same.alt ??= candidate.alt;
      same.caption ??= candidate.caption;
      same.lead ||= candidate.lead;
    } else kept.push({ ...candidate, urls });
  }
  const photos: FoundPhoto[] = [];
  const hashes = new Map<string, FoundPhoto>();
  // Each by the first of its addresses that answers with a picture.
  const results = await mapLimited(kept.slice(0, 40), 8, async (candidate) => {
    for (const [i, url] of candidate.urls.entries()) {
      const picture = await fetchPicture(url, base);
      if (!("error" in picture))
        return { candidate: { ...candidate, urls: [url, ...candidate.urls.filter((_, j) => j !== i)] }, picture };
    }
    return undefined;
  });
  for (const result of results) {
    if (!result) continue;
    const { candidate, picture } = result;
    if (Math.max(picture.width, picture.height) < 500) continue;
    // The same picture under another address: one photo, its words joined.
    const hash = sha1(picture.bytes);
    const twin = hashes.get(hash);
    if (twin) {
      twin.also = [...new Set([...(twin.also ?? []), ...candidate.urls])];
      twin.alt ??= candidate.alt;
      twin.caption ??= candidate.caption;
      twin.credit ??= creditIn(candidate.caption) ?? creditIn(candidate.alt);
      continue;
    }
    const photo: FoundPhoto = {
      url: candidate.urls[0],
      ...(candidate.urls.length > 1 && { also: candidate.urls.slice(1) }),
      width: picture.width,
      height: picture.height,
      ...(candidate.alt && { alt: candidate.alt }),
      ...(candidate.caption && { caption: candidate.caption }),
      ...((creditIn(candidate.caption) ?? creditIn(candidate.alt)) && {
        credit: creditIn(candidate.caption) ?? creditIn(candidate.alt),
      }),
      page: url,
      ...(candidate.lead && { lead: true }),
    };
    hashes.set(hash, photo);
    photos.push(photo);
  }
  return { page: url, title, photos };
}

async function mapLimited<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await work(items[index]);
      }
    }),
  );
  return results;
}

type ImageInfo = {
  url?: string;
  thumburl?: string;
  descriptionurl?: string;
  width?: number;
  height?: number;
  thumbwidth?: number;
  thumbheight?: number;
  mime?: string;
  extmetadata?: Record<string, { value?: string }>;
};

async function wikimediaApi(host: string, params: Record<string, string>) {
  const api = new URL(`https://${host}/w/api.php`);
  api.search = new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...params }).toString();
  const response = await fetch(api, { headers: { "user-agent": agent } });
  if (!response.ok) throw new Error(`Wikimedia: HTTP ${response.status}`);
  return (await response.json()) as {
    query?: { pages?: { title?: string; missing?: boolean; pageimage?: string; imageinfo?: ImageInfo[] }[] };
  };
}

const imageInfo = {
  prop: "imageinfo",
  iiprop: "url|size|mime|extmetadata",
  iiextmetadatafilter: "Artist|Credit|LicenseShortName|DateTimeOriginal|ImageDescription",
  iiurlwidth: "1920",
};

/** A Wikimedia file as a photo: 1920 pixels wide at most (a size Wikimedia keeps), with its author, licence and date. */
function wikimediaPhoto(info: ImageInfo, lead: boolean): FoundPhoto | undefined {
  if (!info.url || !info.descriptionurl || !/^image\/(jpeg|png|webp|tiff)$/.test(info.mime ?? "")) return undefined;
  const meta = (key: string) => tags(info.extmetadata?.[key]?.value ?? "") || undefined;
  // Without Wikimedia's counters in the address.
  const clean = (url: string) => {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) if (key.startsWith("utm_")) parsed.searchParams.delete(key);
    return parsed.href;
  };
  const original = clean(info.url);
  const artist = meta("Artist");
  const licence = meta("LicenseShortName");
  const taken = meta("DateTimeOriginal")?.match(/^\d{4}(-\d{2}(-\d{2})?)?/)?.[0];
  const thumb = info.thumburl && clean(info.thumburl) !== original ? clean(info.thumburl) : undefined;
  // A file narrower than the size asked for comes as it is, whatever the size it's said to be.
  const width = (thumb ? info.thumbwidth : info.width) ?? 0;
  const height = (thumb ? info.thumbheight : info.height) ?? 0;
  if (Math.max(width, height) < 500) return undefined;
  return {
    url: thumb ?? original,
    ...(thumb && { also: [original] }),
    width,
    height,
    ...(meta("ImageDescription") && { caption: meta("ImageDescription")!.slice(0, 300) }),
    ...((artist || licence) && { credit: [artist?.slice(0, 200), licence].filter(Boolean).join(" / ") }),
    ...(licence && { licence }),
    ...(taken && { date: taken }),
    page: info.descriptionurl,
    ...(lead && { lead: true }),
  };
}

/** A Wikipedia article's pictures, or a Commons file's, through Wikimedia's API. */
async function wikimedia(url: URL): Promise<PhotoListing | undefined> {
  const name = /^\/wiki\/(.+)$/.exec(url.pathname)?.[1];
  if (!name) return undefined;
  const titleOf = decodeURIComponent(name).replace(/_/g, " ");
  if (/^(File|Fil):/i.test(titleOf)) {
    const data = await wikimediaApi(url.host, { titles: titleOf, redirects: "1", ...imageInfo });
    const page = data.query?.pages?.[0];
    const photo = page?.imageinfo?.[0] && wikimediaPhoto(page.imageinfo[0], true);
    return { page: url.href, title: page?.title ?? titleOf, photos: photo ? [{ ...photo, page: url.href }] : [] };
  }
  const [lead, files] = await Promise.all([
    wikimediaApi(url.host, { titles: titleOf, redirects: "1", prop: "pageimages", piprop: "name" }),
    wikimediaApi(url.host, { titles: titleOf, redirects: "1", generator: "images", gimlimit: "50", ...imageInfo }),
  ]);
  const leadName = lead.query?.pages?.[0]?.pageimage?.replace(/_/g, " ");
  const photos = (files.query?.pages ?? [])
    .map((page) => {
      const info = page.imageinfo?.[0];
      const isLead = !!leadName && (page.title ?? "").replace(/^[^:]+:/, "") === leadName;
      return info && wikimediaPhoto(info, isLead);
    })
    .filter((photo): photo is FoundPhoto => !!photo)
    .sort((a, b) => Number(!!b.lead) - Number(!!a.lead));
  return { page: url.href, title: lead.query?.pages?.[0]?.title ?? titleOf, photos };
}

/**
 * The pictures a page shows, kept for `check`: a Wikimedia page's through
 * its API (each also kept under its file page on Commons, its source), any
 * other's read off the page and fetched to measure.
 */
export async function findPhotos(url: string): Promise<PhotoListing | { error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { error: "not an address" };
  }
  const wiki = /(^|\.)(wikipedia|wikimedia)\.org$/.test(parsed.host)
    ? await wikimedia(parsed).catch((error: Error) => ({ error: error.message }))
    : undefined;
  const listing = wiki ?? (await webPage(url));
  if ("error" in listing) return listing;
  record(listing);
  for (const photo of listing.photos)
    if (address(photo.page) !== address(listing.page))
      record({ page: photo.page, title: photo.page, photos: [photo] });
  return listing;
}
