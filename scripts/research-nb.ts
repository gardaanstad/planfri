/**
 * The National Library's scans for the research script (see
 * `scripts/research.ts`): newspapers, books and the Storting's papers that
 * anyone may open, whose pages nb.no draws with JavaScript. `nb <words>`
 * searches them and prints what holds the words with its page's address, and
 * `read` opens that address as any other page: its text as the library's
 * character recognition read it, a paragraph to a block of print.
 */

const api = "https://api.nb.no/catalog/v1";
const agent = "Mozilla/5.0 (compatible; PlanfriResearch/1.0)";

async function get(url: string | URL) {
  const response = await fetch(url, { headers: { "user-agent": agent }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`nb.no: HTTP ${response.status}`);
  return response;
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (xml: string) =>
  xml.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex: string, dec: string, name: string) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : (entities[name] ?? whole),
  );

/** A scanned page's text off its ALTO: a paragraph to a block, words split over two lines joined. */
export function altoText(xml: string) {
  const blocks = xml.match(/<TextBlock[\s\S]*?<\/TextBlock>/g) ?? [];
  return blocks
    .map((block) => {
      const words: string[] = [];
      for (const [tag] of block.matchAll(/<String\b[^>]*>/g)) {
        const of = (name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
        const part = of("SUBS_TYPE");
        if (part === "HypPart2") continue;
        words.push(decode((part === "HypPart1" ? of("SUBS_CONTENT") : undefined) ?? of("CONTENT") ?? ""));
      }
      return words.join(" ").replace(/(\p{Ll})[-¬] (?!og\b|eller\b)(\p{Ll})/gu, "$1$2").trim();
    })
    .filter(Boolean)
    .join("\n\n");
}

type Manifest = { label?: string; sequences?: { canvases?: { "@seeAlso"?: { "@id"?: string }; label?: string }[] }[] };

const itemOf = (url: URL) => /^\/items\/([^/]+)/.exec(url.pathname)?.[1];

/** Whether an address is a scanned item's at the National Library. */
export const isScan = (url: URL) => /(^|\.)nb\.no$/.test(url.host) && !!itemOf(url);

/** One scanned page: `https://www.nb.no/items/<id>?page=<n>`, the first being 0 as in nb.no's own addresses. */
export async function readScan(url: URL): Promise<{ title: string; text: string } | { error: string }> {
  const asked = url.searchParams.get("page");
  if (!asked) return { error: "a scanned item: give its page (…?page=<n>), or find it with nb <words>" };
  let id = decodeURIComponent(itemOf(url)!);
  if (id.startsWith("URN:")) {
    const found = (await (await get(`${api}/items?q=${encodeURIComponent(`"${id}"`)}&size=1`)).json()) as Found;
    id = found._embedded?.items?.[0]?.id ?? id;
  }
  const manifest = (await (await get(`${api}/iiif/${id}/manifest`)).json()) as Manifest;
  const canvas = manifest.sequences?.[0]?.canvases?.[Number(asked)];
  if (!canvas) return { error: `no page ${asked} in it` };
  const alto = canvas["@seeAlso"]?.["@id"];
  if (!alto) return { error: "that page has no text read off it" };
  const text = altoText(await (await get(alto.replace(":443", ""))).text());
  return { title: `${manifest.label ?? id}, page ${canvas.label ?? Number(asked) + 1}`, text };
}

type Found = {
  page?: { totalElements?: number };
  _embedded?: { items?: { id: string; metadata?: { title?: string; originInfo?: { issued?: string } }; accessInfo?: { accessAllowedFrom?: string } }[] };
};

export type Scan = { title: string; date?: string; url: string; passages: string[] };

/** The scans anyone may open that hold the words, each with the first page that does and what it says there. */
export async function searchScans(
  words: string,
  { from, to, kind, limit = 6 }: { from?: string; to?: string; kind?: string; limit?: number } = {},
): Promise<{ total: number; scans: Scan[] }> {
  const query = new URL(`${api}/items`);
  query.searchParams.set("q", words);
  query.searchParams.set("searchType", "FULL_TEXT_SEARCH");
  query.searchParams.set("size", String(limit * 2));
  if (kind) query.searchParams.append("filter", `mediatype:${kind}`);
  if (from || to)
    query.searchParams.append("filter", `date:[${(from ?? "1800").replace(/-/g, "").padEnd(8, "01")} TO ${(to ?? "2030").replace(/-/g, "").padEnd(8, "1231".slice((to ?? "").replace(/-/g, "").length > 4 ? 2 : 0))}]`);
  const found = (await (await get(query)).json()) as Found;
  const open = (found._embedded?.items ?? []).filter((item) => item.accessInfo?.accessAllowedFrom === "EVERYWHERE").slice(0, limit);
  // The rarest word tells a passage: a name in quotes, else the longest.
  const key = (/"([^"]+)"/.exec(words)?.[1] ?? words.split(/\s+/).sort((a, b) => b.length - a.length)[0]).toLocaleLowerCase("nb");
  const scans = await Promise.all(
    open.map(async (item): Promise<Scan | undefined> => {
      try {
        const fragments = (await (await get(`${api}/items/${item.id}/contentfragments?q=${encodeURIComponent(words)}`)).json()) as {
          contentFragments?: { pageid?: string }[];
        };
        const manifest = (await (await get(`${api}/iiif/${item.id}/manifest`)).json()) as Manifest;
        const canvases = manifest.sequences?.[0]?.canvases ?? [];
        const pages = [...new Set((fragments.contentFragments ?? []).map((fragment) => fragment.pageid))]
          .map((page) => canvases.findIndex((canvas) => page && canvas["@seeAlso"]?.["@id"]?.endsWith(page)))
          .filter((page) => page >= 0)
          .slice(0, 4);
        // The page that says most of it, of the first few.
        let best: { page: number; passages: string[] } | undefined;
        for (const page of pages) {
          const text = altoText(await (await get(canvases[page]["@seeAlso"]!["@id"]!.replace(":443", ""))).text());
          const passages = text.split("\n\n").filter((block) => block.toLocaleLowerCase("nb").includes(key));
          if (passages.join("").length > (best?.passages.join("").length ?? 0)) best = { page, passages };
        }
        if (!best) return undefined;
        const issued = item.metadata?.originInfo?.issued;
        return {
          title: (manifest.label ?? item.metadata?.title ?? "").trim(),
          ...(issued && { date: issued.replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3") }),
          url: `https://www.nb.no/items/${item.id}?page=${best.page}`,
          passages: best.passages.slice(0, 3).map((passage) => {
            const at = passage.toLocaleLowerCase("nb").indexOf(key);
            const start = Math.max(0, at - 300);
            return `${start ? "… " : ""}${passage.slice(start, at + 500)}${at + 500 < passage.length ? " …" : ""}`;
          }),
        };
      } catch {
        return undefined;
      }
    }),
  );
  return { total: found.page?.totalElements ?? 0, scans: scans.filter((scan): scan is Scan => !!scan) };
}
