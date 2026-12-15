import type { Point } from "./data";
import { fold } from "./search";

/**
 * A place anywhere in Norway, by Kartverket's place names: what the search
 * offers beyond the places the site's projects name (see `api/steder`).
 */
export type FarPlace = {
  name: string;
  /** What it is, in a word: "By", "Tettsted", "Bydel", "Kommune". */
  kind: string;
  /** Its municipality, and the county that holds it. */
  municipality: string;
  county: string;
  center: Point;
  /** How far round it the map frames, in km: a town's built-up area, about. */
  reach: number;
};

/**
 * The kinds of place looked for, best first, each with what it's called
 * here and how far round it the map frames.
 */
const kinds: Record<string, { word: string; reach: number }> = {
  by: { word: "By", reach: 5 },
  tettsted: { word: "Tettsted", reach: 3 },
  administrativBydel: { word: "Bydel", reach: 2 },
  bydel: { word: "Bydel", reach: 2 },
  tettsteddel: { word: "Strøk", reach: 1.5 },
  tettbebyggelse: { word: "Strøk", reach: 1.5 },
  kommune: { word: "Kommune", reach: 12 },
  bygdelagBygd: { word: "Bygd", reach: 4 },
  grend: { word: "Grend", reach: 3 },
};
/** Kartverket's name for each kind, as its answers give it, to ours. */
const byTitle = new Map(
  Object.entries({
    By: "by",
    Tettsted: "tettsted",
    "Administrativ bydel": "administrativBydel",
    Bydel: "bydel",
    Tettsteddel: "tettsteddel",
    Tettbebyggelse: "tettbebyggelse",
    Kommune: "kommune",
    "Bygdelag (bygd)": "bygdelagBygd",
    Grend: "grend",
  }),
);
const rank = Object.keys(kinds);

/** At most this many: they follow the site's own places in the search. */
const most = 4;

type Answer = {
  navn?: {
    navneobjekttype: string;
    stedsnavn: { skrivemåte: string }[];
    kommuner?: { kommunenavn: string }[];
    fylker?: { fylkesnavn: string }[];
    representasjonspunkt: { nord: number; øst: number };
  }[];
};

/**
 * The places named as `query` begins, from Kartverket: towns before
 * villages, one of each name in a municipality (the town, not the
 * municipality it names: "Lillestrøm", not "Lillestrøm kommune" too).
 */
export async function farPlaces(query: string): Promise<FarPlace[]> {
  // Letters, digits and the marks names carry; Kartverket's own syntax
  // (wildcards, quotes) stays out.
  const words = query.normalize("NFC").replace(/[^\p{L}\p{N}\s'.-]/gu, " ").trim().replace(/\s+/g, " ");
  if (words.length < 2 || words.length > 60) return [];
  const url = new URL("https://ws.geonorge.no/stedsnavn/v1/sted");
  url.searchParams.set("sok", `${words}*`);
  url.searchParams.set("utkoordsys", "4326");
  url.searchParams.set("treffPerSide", "20");
  url.searchParams.set("side", "1");
  for (const kind of rank) url.searchParams.append("navneobjekttype", kind);
  const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error(`Kartverket answered ${response.status}`);
  const answer = (await response.json()) as Answer;
  const found: (FarPlace & { order: number })[] = [];
  for (const item of answer.navn ?? []) {
    const kind = byTitle.get(item.navneobjekttype);
    const name = item.stedsnavn[0]?.skrivemåte;
    if (!kind || !name) continue;
    const municipality = item.kommuner?.[0]?.kommunenavn ?? "";
    found.push({
      name: kind === "kommune" ? name.replace(/ kommune$/i, "") : name,
      kind: kinds[kind].word,
      municipality,
      county: item.fylker?.[0]?.fylkesnavn ?? "",
      center: [item.representasjonspunkt.nord, item.representasjonspunkt.øst],
      reach: kinds[kind].reach,
      order: rank.indexOf(kind),
    });
  }
  // One of each name in a municipality, its best kind; those whose name is
  // what was typed first, then the best kinds, then Kartverket's order.
  const typed = fold(words);
  const kept = new Map<string, (typeof found)[number]>();
  for (const place of found) {
    const key = `${fold(place.name)}|${place.municipality}`;
    const held = kept.get(key);
    if (!held || place.order < held.order) kept.set(key, place);
  }
  return [...kept.values()]
    .map((place, index) => ({ place, index, exact: fold(place.name) === typed ? 0 : 1 }))
    .sort((a, b) => a.exact - b.exact || a.place.order - b.place.order || a.index - b.index)
    .slice(0, most)
    .map(({ place }) => ({
      name: place.name,
      kind: place.kind,
      municipality: place.municipality,
      county: place.county,
      center: place.center,
      reach: place.reach,
    }));
}

/** What the search says of a place: "By i Ullensaker", "Kommune i Akershus". */
export function farPlaceNote(place: FarPlace) {
  if (place.kind === "Kommune" || !place.municipality || place.municipality === place.name)
    return [place.kind, place.county].filter(Boolean).join(" i ");
  return `${place.kind} i ${place.municipality}`;
}
