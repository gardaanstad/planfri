/**
 * Cross-sections for the research skill (`scripts/research.ts`): a street
 * project's street as it lies today, read off OpenStreetMap through
 * Planfri's own street tiles (`/api/gater`) with the widths Statens vegvesen
 * has measured (NVDB), the places along its line, and what `check` holds a
 * section to. In its words:
 *
 * - `at` and `from`, places along the line: `"0.35 km"` or `"350 m"` from its
 *   start, `"40 %"` along it, `["Helgesens gate", "Sannergata"]` half way
 *   between two streets that cross it, a place or an address near it, or
 *   `[lat, lng]`.
 * - `toward`, the way it's looked along: a compass point (`"north"`, `"nordøst"`),
 *   or a street or place the line goes towards.
 * - `"before": "osm"`, today's street there.
 *
 * NVDB's data is under the Norwegian Licence for Open Government Data
 * (NLOD), credited where a section shows.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import type { Point } from "../app/lib/data";
import { osloDay } from "../app/lib/consultations";
import { foldName } from "../app/lib/agent-drawing";
import { type CrossSection, type Lane, type LaneKind, type SectionLayout, deckId, kindInfo, layoutOf, sectionId, sectionLetter, takesSections, totalWidth, turnedLayout, withLayout } from "../app/lib/street";
import { cutAcross } from "../app/lib/street-cut";
import { type StreetLine, streetLine } from "../app/lib/street-geometry";
import { type GroundLine, type W, bearingOf, bearingsApart, groundLine, distinct, heading, lengthOf, nearest, opposed, placeAt, pointOf, rightOf, worldOf } from "../app/lib/street-line";
import { type Measure, withMeasures } from "../app/lib/street-measured";
import { crossingShare } from "../app/lib/street-corners";
import { type StreetContent, streetTileUrl, streetTilesIn } from "../app/lib/street-tiles";
import { readLayout, writeSections, writeStrip } from "../app/lib/research-sections";
import { baseMap, cacheDir, findPlace, type Frame, frameFor, locateAddress, nvdbApi, pixelIn, svgPng, text, wktParts } from "./research-map";

type Raw = Record<string, unknown>;

// ------------------------------------------------------------- the streets

const tiles = new Map<string, Promise<StreetContent | { error: string }>>();
/** How long to wait between tries, in seconds: Planfri reads a few blocks at a time for each address, and a batch of agents shares one. */
const waits = [5, 10, 15, 20, 30, 30, 30];
/** A tile of Planfri's streets; it may first have to be read off OpenStreetMap, which takes its time. */
export function streetTileAt(site: string, x: number, y: number) {
  const key = `${site}/${x}/${y}`;
  const under = tiles.get(key);
  if (under) return under;
  const read = (async () => {
    for (let attempt = 0; attempt <= waits.length; attempt++) {
      const response = await fetch(`${site}${streetTileUrl(x, y)}`, { signal: AbortSignal.timeout(90_000) }).catch(() => undefined);
      if (response?.ok) return (await response.json()) as StreetContent;
      if (response?.status === 404) return { error: `${site} doesn't serve streets yet (${streetTileUrl(x, y)})` };
      if (response?.status === 400) return { ways: [], trees: [] };
      if (attempt < waits.length) await Bun.sleep(waits[attempt] * 1000 * (0.7 + Math.random() * 0.6));
    }
    return { error: "OpenStreetMap's servers don't answer just now; try again in a few minutes" };
  })();
  tiles.set(key, read);
  return read;
}

/** The streets within some `reach` metres of places, each once. */
async function streetsNear(site: string, points: readonly Point[], reach = 90): Promise<StreetLine[] | { error: string }> {
  const wanted = new Map<string, { x: number; y: number }>();
  for (const point of points) {
    const [x, y] = worldOf(point).map((value) => value / 256);
    const pad = (reach * groundLine([point, point]).perMetre) / 256;
    for (const tile of streetTilesIn({ west: x - pad, east: x + pad, north: y - pad, south: y + pad })) wanted.set(`${tile.x}/${tile.y}`, tile);
  }
  const lines = new Map<number, StreetLine>();
  const queue = [...wanted.values()];
  let failed: { error: string } | undefined;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let next = queue.shift(); next && !failed; next = queue.shift()) {
        const tile = await streetTileAt(site, next.x, next.y);
        if ("error" in tile) failed = tile;
        else
          for (const way of tile.ways) {
            if (lines.has(way.id)) continue;
            const line = streetLine(way.id, way.tags, way.line);
            if (line) lines.set(way.id, line);
          }
      }
    }),
  );
  return failed ?? [...lines.values()];
}

const named = (line: StreetLine) => line.tags.name ?? line.tags["tunnel:name"] ?? line.tags.ref;
/** The road a place on the project's line is on: the nearest that runs its way, those of consequence first. */
function roadAt(lines: readonly StreetLine[], at: W, dir: W) {
  let best: { line: StreetLine; cost: number } | undefined;
  for (const line of lines) {
    if (!line.road) continue;
    const { distance, dir: way, beyond } = nearest(line, at);
    if (distance > 30 || beyond > 5) continue;
    const along = Math.abs(way[0] * dir[0] + way[1] * dir[1]);
    if (along < 0.75) continue;
    const cost = distance + (line.minor ? 12 : 0) + (1 - along) * 20;
    if (!best || cost < best.cost) best = { line, cost };
  }
  return best?.line;
}

// ---------------------------------------------------------------- measured

type NvdbRoad = {
  egenskaper?: { navn: string; verdi?: unknown }[];
  geometri?: { wkt?: string; egengeometri?: boolean };
  lokasjon?: { adresser?: { navn?: string }[]; vegsystemreferanser?: { kortform?: string }[] };
};

/** What Statens vegvesen has measured across a street: where on the cut, and how wide; nothing at all when NVDB doesn't answer. */
async function measuresAcross(origin: W, dir: W, perMetre: number, street: StreetLine): Promise<Measure[] | undefined> {
  const [lat, lng] = pointOf(origin);
  const [dLat, dLng] = [35 / 111_320, 35 / (111_320 * Math.cos((lat * Math.PI) / 180))];
  const box = [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map((value) => value.toFixed(6)).join(",");
  const ask = async (type: number, tries = 3): Promise<NvdbRoad[] | undefined> => {
    const response = await fetch(`${nvdbApi}/vegobjekter/api/v4/vegobjekter/${type}?kartutsnitt=${box}&srid=4326&inkluder=egenskaper,geometri,lokasjon&antall=200`, {
      headers: { "X-Client": "planfri-research", Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    }).catch(() => undefined);
    if (response?.ok) return ((await response.json()) as { objekter?: NvdbRoad[] }).objekter ?? [];
    if (tries <= 1) return undefined;
    await Bun.sleep(2_000);
    return ask(type, tries - 1);
  };
  const right = rightOf(dir);
  const reach = 40;
  const end = (side: 1 | -1): W => [origin[0] + right[0] * side * reach * perMetre, origin[1] + right[1] * side * reach * perMetre];
  const [a, b] = [end(-1), end(1)];
  /** Where the cut meets it, if it runs the street's way there. */
  const across = (object: NvdbRoad) => {
    let met: number | undefined;
    for (const line of wktParts(object.geometri?.wkt ?? "").lines) {
      const points = line.map(worldOf);
      for (let i = 0; i < points.length - 1; i++) {
        const hit = crossingShare(a, b, points[i], points[i + 1]);
        const way = heading(points[i], points[i + 1]);
        if (hit === undefined || Math.abs(way[0] * dir[0] + way[1] * dir[1]) < 0.7) continue;
        const at = (hit - 0.5) * 2 * reach;
        if (met === undefined || Math.abs(at) < Math.abs(met)) met = at;
      }
    }
    return met;
  };
  const number = (object: NvdbRoad, ...names: string[]) => {
    for (const name of names) {
      const value = Number(object.egenskaper?.find((one) => one.navn === name)?.verdi);
      if (value > 0) return value;
    }
    return undefined;
  };
  const [roads, walks] = await Promise.all([ask(838), ask(48)]);
  if (!roads || !walks) return undefined;
  // Another road over or under this one isn't it: by its name or number.
  const name = street.tags.name && foldName(street.tags.name);
  const ref = street.tags.ref?.replace(/\s/g, "").replace(/^E/i, "EV").toUpperCase();
  const own = (object: NvdbRoad) => {
    const names = object.lokasjon?.adresser?.flatMap((one) => (one.navn ? [foldName(one.navn)] : [])) ?? [];
    const refs = object.lokasjon?.vegsystemreferanser?.map((one) => (one.kortform ?? "").split(" ")[0]) ?? [];
    return (name !== undefined && names.includes(name)) || (ref !== undefined && refs.some((one) => one === ref || one.replace(/^[A-Z]+/, "") === ref));
  };
  const met = roads.flatMap((object) => {
    const [at, width] = [across(object), number(object, "Dekkebredde", "Dekkebredde, normal", "Vegbredde")];
    return at === undefined || !width ? [] : [{ object, measure: { kind: "road" as const, at, width, driven: number(object, "Kjørebanebredde") } }];
  });
  const mine = met.filter(({ object }) => own(object));
  return [
    ...(mine.length ? mine : met).map(({ measure }) => measure),
    ...walks.flatMap((object): Measure[] => {
      const [at, width] = [object.geometri?.egengeometri ? across(object) : undefined, number(object, "Bredde, gjennomsnitt")];
      return at === undefined || !width ? [] : [{ kind: "walk", at, width }];
    }),
  ];
}

export type Today = SectionLayout & { /** The street's name or number. */ street?: string; bearing: number; osm: string; nvdb?: true; notes: string[]; /** Why it can't be today's: a measurement says otherwise. */ contradicted?: string };
/** The road a numbered project's title names: "E18 …" → "E18", "Rv. 150 …" → "150", as OpenStreetMap has a road's `ref`. */
const numberIn = (title: string) => {
  const match = /\b(E|Rv\.?|Fv\.?|Fylkesveg|Riksveg)\s?(\d{1,4})\b/i.exec(title);
  return match && (/^e$/i.test(match[1]) ? `E${match[2]}` : match[2]);
};
/** Whether a road there is another than the one the project is about, which a new road passes over, under or by. */
function anothers(title: string, road: StreetLine) {
  const number = numberIn(title);
  if (!number) return false;
  const refs = (road.tags.ref ?? "").split(";").map((ref) => ref.replace(/\s/g, ""));
  const name = road.tags.name;
  return !refs.includes(number) && !(name && foldName(title).includes(foldName(name)));
}

const noRoad = "no road along the project's line there in OpenStreetMap";
/** Today's street at a place on a project's line, or why there's none to read. */
export async function streetToday(site: string, title: string, line: GroundLine, along: number, bearing?: number): Promise<Today | { error: string }> {
  const { at, dir } = placeAt(line, along);
  const lines = await streetsNear(site, [pointOf(at)]);
  if ("error" in lines) return lines;
  const main = roadAt(lines, at, dir);
  if (!main) return { error: noRoad };
  if (anothers(title, main)) return { error: `the road there is ${named(main) ?? "another"}, not the project's` };
  const cut = cutAcross(lines, main, at, { bearing: bearing ?? bearingOf(dir) });
  const near = nearest(main, at);
  const turn = opposed(bearingOf(near.dir), cut.bearing);
  const way: W = turn ? [-near.dir[0], -near.dir[1]] : near.dir;
  // Over a tunnel, NVDB's widths may be the tunnel's: the street there is as the map has it.
  const answered = main.tunnel ? [] : await measuresAcross(near.foot, way, main.perMetre, main);
  const measures = answered ?? [];
  const { lanes, measured, notes, contradicted } = cut.lanes.length ? withMeasures(cut, measures, main.painted) : { lanes: cut.lanes, measured: false, notes: [], contradicted: undefined };
  if (!answered) notes.push("NVDB didn't answer: run it again for the widths Statens vegvesen has measured");
  else if (!measures.length && cut.lanes.length && !main.tunnel) notes.push("NVDB has no measured widths here: those marked ~ are what such strips usually are");
  if (lanes.some((lane) => lane.kind === "unknown")) notes.push("`unknown` is ground between ways OpenStreetMap doesn't say what is; a cut elsewhere on the stretch may be without it");
  return { lanes, decks: cut.decks, street: named(main), bearing: cut.bearing, osm: osloDay(Date.now()), ...(measured && { nvdb: true }), notes, contradicted };
}

// -------------------------------------------------------------- the places

const compassWords: Record<string, number> = {
  north: 0, nord: 0, n: 0, northeast: 45, nordøst: 45, nordaust: 45, ne: 45, nø: 45, east: 90, øst: 90, aust: 90, e: 90, ø: 90, southeast: 135, sørøst: 135, søraust: 135, se: 135, sø: 135,
  south: 180, sør: 180, s: 180, southwest: 225, sørvest: 225, sw: 225, sv: 225, west: 270, vest: 270, w: 270, v: 270, northwest: 315, nordvest: 315, nw: 315, nv: 315,
};
const compassNames = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
export const compassOf = (bearing: number) => compassNames[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];

const kilometres = (metres: number) => `${(metres / 1000).toFixed(2)} km`;
/** Where a section is cut, to the metre. */
const spotted = (metres: number) => `${(metres / 1000).toFixed(3)} km`;
type Side = { name: string; along: number };
/** The named streets that cross a stretch of the line or end on it, in order. */
function sideStreets(line: GroundLine, lines: readonly StreetLine[], own: ReadonlySet<string>): Side[] {
  const met = new Map<string, number>();
  for (const other of lines) {
    const name = other.tags.name;
    if (!name || own.has(name) || other.tunnel || !(other.road || other.tags.highway === "pedestrian")) continue;
    const half = Math.max(10, other.kerbs[1] + 8);
    for (const point of other.points) {
      const { distance, along, beyond } = nearest(line, point);
      if (distance > half || beyond > 12) continue;
      const key = [...met.keys()].find((one) => one.startsWith(`${name}|`) && Math.abs(met.get(one)! - along) < 60);
      if (!key) met.set(`${name}|${Math.round(along)}`, along);
      break;
    }
  }
  return [...met].map(([key, along]) => ({ name: key.split("|")[0], along })).sort((a, b) => a.along - b.along);
}

/** A place in the agent's words as a distance along the line. */
async function alongAt(site: string, line: GroundLine, asked: unknown, city: string | undefined): Promise<{ along: number; said?: string } | { error: string }> {
  const length = lengthOf(line);
  if (Array.isArray(asked) && asked.length === 2 && asked.every((value) => typeof value === "number")) {
    const { along, distance } = nearest(line, worldOf(asked as Point));
    if (distance > 150) return { error: `[${asked.join(", ")}] is ${Math.round(distance)} m from the project's line` };
    return { along, ...(distance > 15 && { said: `${Math.round(distance)} m from the point you gave` }) };
  }
  const sides = async () => {
    const step = Math.max(150, length / 40);
    const lines = await streetsNear(site, Array.from({ length: Math.floor(length / step) + 1 }, (_, i) => pointOf(placeAt(line, i * step).at)));
    return "error" in lines ? lines : sideStreets(line, lines, new Set());
  };
  if (Array.isArray(asked) && asked.length === 2 && asked.every((value) => typeof value === "string")) {
    const all = await sides();
    if ("error" in all) return all;
    const spots = (asked as string[]).map((name) => all.filter((side) => foldName(side.name) === foldName(name)));
    const missing = spots.findIndex((spot) => !spot.length);
    if (missing >= 0) return { error: `no street «${asked[missing]}» crosses the line; those that do: ${all.map((side) => side.name).join(", ") || "none"}` };
    // The two nearest each other, where a street crosses twice.
    const [a, b] = spots[0].flatMap((one) => spots[1].map((other) => [one, other] as const)).sort((x, y) => Math.abs(x[0].along - x[1].along) - Math.abs(y[0].along - y[1].along))[0];
    return { along: (a.along + b.along) / 2, said: `between ${a.name} and ${b.name}` };
  }
  if (typeof asked !== "string") return { error: `"${String(asked)}" isn't a place: "0.35 km", "40 %", ["Street", "Street"], a place, or [lat, lng]` };
  const match = /^(\d+(?:[.,]\d+)?)\s*(km|m|%)$/i.exec(asked.trim());
  if (match) {
    const value = Number(match[1].replace(",", "."));
    const along = match[2] === "%" ? (length * value) / 100 : match[2].toLowerCase() === "km" ? value * 1000 : value;
    return along > length + 1 ? { error: `${asked} is past the line's end, ${kilometres(length)}` } : { along };
  }
  const address = /\d/.test(asked) ? await locateAddress(asked) : undefined;
  let point: Point | undefined;
  let said = asked;
  if (address && typeof address !== "string") [point, said] = [address.point, address.name];
  else {
    const all = await sides();
    const crossing = "error" in all ? undefined : all.find((side) => foldName(side.name) === foldName(asked));
    if (crossing) return { error: `${crossing.name} crosses the line, and a section is cut between crossings: give the two streets it lies between, ["${crossing.name}", "…"], or a distance (it crosses at ${kilometres(crossing.along)})` };
    const place = await findPlace(asked, { kind: "road", city });
    if ("error" in place) return (await streetNear(line, asked)) ?? { error: place.error };
    [point, said] = [place.point, place.found];
  }
  const { along, distance } = nearest(line, worldOf(point));
  if (distance > 400) {
    // A street of that name by the line, before a place of the same name far from it.
    const street = await streetNear(line, asked);
    if (street) return street;
  }
  if (distance > 400) return { error: `«${said}» is ${Math.round(distance)} m from the project's line; give a distance along it ("0.35 km")` };
  return { along, said };
}

/** The address nearest the line on a street of a name, where there's one by it. */
async function streetNear(line: GroundLine, asked: string): Promise<{ along: number; said: string } | undefined> {
  const [lat, lng] = pointOf(placeAt(line, lengthOf(line) / 2).at);
  const url = `https://ws.geonorge.no/adresser/v1/punktsok?${new URLSearchParams({ lat: String(lat), lon: String(lng), radius: String(Math.min(20_000, Math.round(lengthOf(line) / 2 + 300))), treffPerSide: "1" })}`;
  const answer = async (address: string) => {
    const response = await fetch(address, { signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
    return response?.ok ? ((await response.json()) as { adresser?: { adressetekst: string; kommunenummer: string; representasjonspunkt: { lat: number; lon: number } }[] }).adresser ?? [] : [];
  };
  const [here] = await answer(url);
  if (!here) return undefined;
  const all = await answer(`https://ws.geonorge.no/adresser/v1/sok?${new URLSearchParams({ adressenavn: asked.split(",")[0].trim(), kommunenummer: here.kommunenummer, treffPerSide: "1000", utkoordsys: "4258" })}`);
  const best = all
    .map(({ adressetekst, representasjonspunkt: { lat, lon } }) => ({ adressetekst, ...nearest(line, worldOf([lat, lon])) }))
    .sort((a, b) => a.distance - b.distance)[0];
  return best && best.distance < 200 ? { along: best.along, said: `by ${best.adressetekst}` } : undefined;
}

/** What a place on a long road is called by, for naming a section there. */
async function nameNear([lat, lng]: Point): Promise<string | undefined> {
  const response = await fetch(`https://ws.geonorge.no/stedsnavn/v1/punkt?${new URLSearchParams({ nord: String(lat), ost: String(lng), koordsys: "4258", radius: "1500", treffPerSide: "100" })}`, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
  if (!response?.ok) return undefined;
  const { navn = [] } = (await response.json()) as { navn?: { navneobjekttype: string; meterFraPunkt: number; stedsnavn: { skrivemåte: string }[] }[] };
  const settled = ["Tettsted", "Tettsteddel", "Tettstedsdel", "By", "Bydel", "Grend", "Bygdelag (bygd)", "Boligfelt", "Tettbebyggelse"];
  const [best] = navn.filter((one) => settled.includes(one.navneobjekttype)).sort((a, b) => a.meterFraPunkt - b.meterFraPunkt);
  return best?.stedsnavn[0]?.skrivemåte;
}

/** The way a section is looked along: the line's own, or the other way round. */
async function bearingAt(site: string, line: GroundLine, along: number, toward: unknown, city: string | undefined): Promise<number | { error: string }> {
  const way = bearingOf(placeAt(line, along).dir);
  const other = (way + 180) % 360;
  if (toward === undefined) return way;
  if (typeof toward !== "string") return { error: `"toward" is a compass point or a place the line goes towards` };
  const word = compassWords[foldName(toward).replace(/[\s-]/g, "")];
  if (word !== undefined) {
    const apart = bearingsApart(way, word);
    if (Math.abs(apart - 90) < 15) return { error: `the line runs ${compassOf(way)}–${compassOf(other)} there, across «${toward}»: say one of those` };
    return apart < 90 ? way : other;
  }
  const end = await alongAt(site, line, toward, city);
  if (!("error" in end)) return end.along >= along ? way : other;
  // A street that crosses is a fine place to look towards, wherever it is along it.
  const crossing = /\(it crosses at ([\d.]+) km\)/.exec(end.error);
  if (crossing) return Number(crossing[1]) * 1000 >= along ? way : other;
  const place = await findPlace(toward, { kind: "road", city });
  if ("error" in place) return { error: place.error };
  const here = placeAt(line, along).at;
  const there = worldOf(place.point);
  return bearingsApart(bearingOf(heading(here, there)), way) < 90 ? way : other;
}

const lineOf = (geometry: readonly Point[]) => groundLine(distinct(geometry));

/**
 * `street`: a project's street from its start to its end, where its lanes
 * change, today's section in each stretch, and the streets that cross it.
 */
export async function streetReport(site: string, title: string, geometry: readonly Point[], at: string[], city?: string): Promise<void> {
  const line = lineOf(geometry);
  const length = lengthOf(line);
  const start = placeAt(line, 0);
  const say = (...lines: string[]) => console.log(lines.join("\n"));
  say(`${title}: ${kilometres(length)}, setting out ${compassOf(bearingOf(start.dir))} from ${pointOf(start.at).map((value) => value.toFixed(5)).join(", ")}. Strips run left to right looking along the line; forward drives on along it.`);
  const show = async (along: number, head: string) => {
    const today = await streetToday(site, title, line, along);
    if ("error" in today) return say(`${head}: ${today.error}`);
    say(`${head}${today.street ? `, ${today.street}` : ""}, looking ${compassOf(today.bearing)}:`, ...layoutLines(today, "  "), ...today.notes.map((note) => `  Note: ${note}`), ...(today.contradicted ? [`  Not to be used as "osm": ${today.contradicted}`] : []));
  };
  if (at.length) {
    for (const asked of at) {
      const found = await alongAt(site, line, asked.includes("|") ? asked.split("|").map((part) => part.trim()) : asked, city);
      if ("error" in found) say(`${asked}: ${found.error}`);
      else await show(found.along, `${spotted(found.along)}${found.said ? ` (${found.said})` : ""}`);
    }
    return;
  }
  // A long road at some places, each told as it's read.
  if (length > 6000) {
    const spots = Array.from({ length: 8 }, (_, i) => ((i + 0.5) * length) / 8);
    say(`It's long: read at ${spots.length} places; see others with --at. Each may take a minute the first time.`);
    for (const along of spots) {
      const name = await nameNear(pointOf(placeAt(line, along).at));
      await show(along, `${kilometres(along)}${name ? `, by ${name}` : ""}`);
    }
    return;
  }
  // Every 25 m along a street.
  const step = Math.max(10, Math.min(25, length / 8));
  const spots = Array.from({ length: Math.max(1, Math.floor(length / step)) }, (_, i) => (i + 0.5) * step);
  const lines = await streetsNear(site, spots.map((along) => pointOf(placeAt(line, along).at)));
  if ("error" in lines) return say(lines.error);
  type Stretch = { from: number; to: number; key: string; street?: string; spots: number[] };
  const stretches: Stretch[] = [];
  for (const along of spots) {
    const { at: spot, dir } = placeAt(line, along);
    const met = roadAt(lines, spot, dir);
    // On new ground, whatever roads it passes.
    const main = met && !anothers(title, met) ? met : undefined;
    const cut = main && cutAcross(lines, main, spot, { bearing: bearingOf(dir) });
    const key = cut ? [...cut.lanes.filter(({ kind }) => kind !== "unknown"), ...cut.decks.flatMap(({ form, tubes }) => [{ kind: form, dir: undefined }, ...tubes.flat()])].map(({ kind, dir }) => `${kind}${dir ?? ""}`).join(" ") : "none";
    const street = main && named(main);
    const last = stretches[stretches.length - 1];
    if (last?.key === key && last.street === street) last.spots.push(along);
    else stretches.push({ from: along - step / 2, to: 0, key, street, spots: [along] });
    stretches[stretches.length - 1].to = along + step / 2;
  }
  // A turning lane or a gap at a crossing is no stretch of its own: a lone
  // spot goes with the one before it, and those alike round it are one.
  const kept: Stretch[] = [];
  for (const stretch of stretches) {
    const last = kept[kept.length - 1];
    if (last && ((last.key === stretch.key && last.street === stretch.street) || stretch.to - stretch.from < 45)) {
      last.to = stretch.to;
      if (last.key === stretch.key) last.spots.push(...stretch.spots);
    } else kept.push(stretch);
  }
  const crossing = sideStreets(line, lines, new Set(kept.flatMap(({ street }) => street ?? [])));
  const there = kept.filter(({ key }) => key !== "none");
  const bare = kept.filter(({ key }) => key === "none");
  if (bare.length)
    say(`${there.length ? "On new ground, with no street of the project's own today" : "All on new ground: no street of the project's own today"} (leave out "before"): ${bare.map(({ from, to }) => `${(Math.max(0, from) / 1000).toFixed(2)}–${kilometres(Math.min(length, to))}`).join(", ")}.`);
  const most = 9;
  const shown = [...there].sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, most);
  for (const stretch of there) {
    if (!shown.includes(stretch)) continue;
    // Read in its middle, clear of the crossings.
    const middle = [...stretch.spots].sort((a, b) => clear(b, crossing) - clear(a, crossing) || Math.abs(a - (stretch.from + stretch.to) / 2) - Math.abs(b - (stretch.from + stretch.to) / 2))[0];
    await show(middle, `${kilometres(Math.max(0, stretch.from))}–${kilometres(Math.min(length, stretch.to))} (read at ${spotted(middle)})`);
  }
  if (there.length > most) say(`And ${there.length - most} shorter stretches; see them with --at.`);
  if (crossing.length) say(`Crossing it: ${crossing.slice(0, 40).map((side) => `${side.name} ${kilometres(side.along)}`).join(", ")}.`);
}
const clear = (along: number, crossing: readonly Side[]) => Math.min(30, ...crossing.map((side) => Math.abs(side.along - along)));

/** A layout as the format writes it, to copy or compare. */
function layoutLines({ lanes, decks }: SectionLayout, indent: string) {
  const wide = (strips: readonly Lane[]) => `${strips.some((lane) => lane.about) ? "~" : ""}${Math.round(totalWidth(strips) * 10) / 10} m`;
  const strips = (all: readonly Lane[]) => `${JSON.stringify(all.map(writeStrip)).replaceAll('","', '", "')}  (${wide(all)})`;
  return [
    ...(lanes.length ? [`${indent}${strips(lanes)}`] : []),
    ...decks.flatMap((deck) => [`${indent}${deck.form}${deck.name ? ` «${deck.name}»` : ""}, ${deck.about ? "depth not known" : `${deck.level} m ${deck.form === "bridge" ? "up" : "down"}`}:`, ...deck.tubes.map((tube) => `${indent}  ${strips(tube)}`)]),
  ];
}

// ------------------------------------------------------------- the check

/** How wide a strip of each kind may be before it needs a second look, in metres. */
const usualWidths: Record<LaneKind, readonly [least: number, most: number]> = {
  walk: [1, 12], plaza: [2, 60], platform: [1.5, 12], edge: [0.2, 6], cycle: [1.2, 3], cycleway: [1.5, 6], car: [2.25, 6.5], bus: [2.75, 5], tram: [2.5, 5], parking: [1.8, 6],
  green: [0.3, 60], median: [0.2, 25], buffer: [0.2, 6], shoulder: [0.2, 4], noise: [0.1, 3], unknown: [0.1, 30],
};

/** Marks a page of a plan that was opened as a picture, among its text (`noteOpened` in research.ts). */
export const seenAsPicture = "[opened as a picture]";

/** The numbers a page's text holds, read as metres, centimetres or millimetres. */
function widthsIn(said: string) {
  const all = new Set<number>();
  // Not the page numbers `plan --text` puts between them.
  // Nor a drawing's scale or a slope, 1:3.
  for (const [number] of said.replace(/--- page \d+ of \d+|\b1\s*:\s*\d+/g, "").matchAll(/\d+(?:[.,]\d+)?/g)) {
    const value = Number(number.replace(",", "."));
    for (const metres of [value, value / 100, value / 1000]) if (metres >= 0.1 && metres <= 60) all.add(Math.round(metres * 100));
  }
  return all;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const looks = ({ lanes, decks }: SectionLayout) => JSON.stringify([lanes.map(({ kind, dir, width }) => [kind, dir, width]), decks.map(({ form, tubes, offset }) => [form, tubes, offset])]);
const allLanes = ({ lanes, decks }: SectionLayout) => [...lanes, ...decks.flatMap(({ tubes }) => tubes.flat())];

export type SectionFacts = {
  site: string;
  title: string;
  city?: string;
  categories: string[];
  /** The project's line, as drawn on Planfri or by this file. */
  geometry: Point[];
  geometryType: "line" | "area";
  completed: boolean;
};

/**
 * The sections' share of the check: each new or changed one placed on the
 * line, today's street read there, and what's planned held to its page.
 * Returns them all as Planfri takes them.
 */
export async function reviewSections(
  value: unknown,
  was: readonly Raw[],
  facts: SectionFacts,
  { problems, saidIn }: { problems: string[]; /** What pages opened today said at an address: none when it wasn't opened. */ saidIn: (url: string) => string | undefined },
): Promise<{ sections: Raw[]; changed: CrossSection[] }> {
  const nothing = { sections: [], changed: [] };
  if (!Array.isArray(value)) {
    problems.push(`"crossSections" is a list: [{ "name", "at", "before", "after", "source" }]`);
    return nothing;
  }
  if (!takesSections(facts) && !was.length) {
    problems.push(`Cross-sections are for streets and roads drawn as a line; this ${facts.geometryType === "area" ? "is an area" : "isn't a street"}`);
    return nothing;
  }
  if (facts.geometry.length < 2) {
    problems.push(`The project isn't drawn: a section is cut across its line. Add "drawing" first`);
    return nothing;
  }
  if (value.length > 12) problems.push(`${value.length} sections; at most 12`);
  const line = lineOf(facts.geometry);
  const sections: Raw[] = [];
  const changed: CrossSection[] = [];
  const alongs: number[] = [];
  for (const [index, item] of (value as Raw[]).entries()) {
    const old = was.find((other) => other.id !== undefined && other.id === item?.id);
    if (old && same(old, item)) {
      sections.push(item);
      continue;
    }
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    const said = `Section ${name ? `«${name}»` : index + 1}`;
    const wrong = (what: string) => problems.push(`${said}: ${what}`);
    for (const key of Object.keys(item ?? {})) if (!["id", "name", "at", "toward", "bearing", "from", "before", "after", "source", "osm", "nvdb"].includes(key)) wrong(`unknown key "${key}"`);
    if (item?.id !== undefined && !old) wrong(`"id" names none of the project's sections; leave it out of a new one`);
    if (name.length > 60) wrong("its name is long; say where it is in a few words");
    if (item?.at === undefined) {
      wrong(`say where it's cut: "at"`);
      continue;
    }
    // Where it is, and the way it's looked along.
    const spot = await alongAt(facts.site, line, item.at, facts.city);
    if ("error" in spot) {
      wrong(spot.error);
      continue;
    }
    const kept = item.toward === undefined && typeof item.bearing === "number" ? item.bearing : undefined;
    const bearing = kept ?? (await bearingAt(facts.site, line, spot.along, item.toward, facts.city));
    if (typeof bearing !== "number") {
      wrong(bearing.error);
      continue;
    }
    const from = item.from === undefined ? undefined : await alongAt(facts.site, line, item.from, facts.city);
    if (from && "error" in from) wrong(`"from": ${from.error}`);
    const close = alongs.find((along) => Math.abs(along - spot.along) < 20);
    if (close !== undefined) wrong("another section is cut within 20 m of it");
    alongs.push(spot.along);

    const where = `${spotted(spot.along)}${spot.said ? ` (${spot.said})` : ""}, looking ${compassOf(bearing)}`;
    const lines = [`${said}: ${where}`];
    const made: CrossSection = { id: typeof item.id === "string" ? item.id : sectionId(), ...(name && { name }), at: pointOf(placeAt(line, spot.along).at), bearing: Math.round(bearing * 10) / 10 };
    if (from && !("error" in from)) made.from = pointOf(placeAt(line, from.along).at);
    const source = typeof item.source === "string" ? item.source : undefined;
    const page = source === undefined ? undefined : saidIn(source);
    if (source !== undefined && page === undefined) wrong(`its source isn't a page or a plan you opened today (read it, or open it with plan): ${source}`);
    if (source) made.source = source;

    // A width is the page's own, or marked as an estimate.
    const held = (strips: readonly Lane[]) => {
      if (page === undefined) return;
      const numbers = widthsIn(page);
      const exact = [...new Set(strips.filter((lane) => !lane.about).map((lane) => lane.width))];
      // Stated as it is, or as all of two to four lanes alike.
      const unsaid = exact.filter((width) => ![1, 2, 3, 4].some((lanes) => numbers.has(Math.round(width * lanes * 100))));
      if (!unsaid.length) return;
      const list = (widths: readonly number[]) => widths.map((width) => `${width} m`).join(", ");
      if (page.includes(seenAsPicture)) lines.push(`    Note: widths can't be checked against a drawing's text: look again that it says each of ${list(exact)}; mark one it doesn't as an estimate (~${unsaid[0]})`);
      else wrong(`${list(unsaid)} ${unsaid.length > 1 ? "aren't" : "isn't"} in the text of its source: open the page that says so (plan --page N --out for a drawing), or mark ${unsaid.length > 1 ? "them" : "it"} as an estimate (~${unsaid[0]})`);
    };

    // Today's.
    let today: SectionLayout | undefined;
    if (item.before === "osm") {
      const read = await streetToday(facts.site, facts.title, line, spot.along, bearing);
      if ("error" in read) wrong(`"before": "osm": ${read.error}. On new ground there's no street today: leave out "before"; else cut it where the street runs`);
      else {
        if (read.contradicted) wrong(`today's street isn't as OpenStreetMap has it: ${read.contradicted}. Cut it elsewhere along the stretch, give today's strips from a source that shows them, or leave out "before"`);
        today = { lanes: read.lanes, decks: read.decks.map((deck) => ({ ...deck, id: deckId() })) };
        Object.assign(made, withLayout("before", today), { osm: read.osm, ...(read.nvdb && { nvdb: true }) });
        lines.push(`  Today, ${read.street ?? "the road"} in OpenStreetMap${read.nvdb ? ", widths measured by Statens vegvesen" : ""}:`, ...layoutLines(today, "    "), ...read.notes.map((note) => `    Note: ${note}`));
      }
    } else if (item.before === null) {
      lines.push("  Today: taken away");
    } else if (item.before !== undefined) {
      today = readLayout(item.before, wrong);
      if (today) {
        const standing = old && same(old.before, item.before);
        if (standing) Object.assign(made, { ...(typeof old.osm === "string" && { osm: old.osm }), ...(old.nvdb === true && { nvdb: true }) });
        else if (!source) wrong(`today's street is "before": "osm", or strips from a page named in "source"`);
        Object.assign(made, withLayout("before", today));
        lines.push("  Today:", ...layoutLines(today, "    "));
        if (!standing) held(allLanes(today));
      }
    }

    // The planned one.
    if (item.after === null) lines.push("  Planned: taken away");
    else if (item.after !== undefined) {
      const planned = readLayout(item.after, wrong);
      if (planned) {
        Object.assign(made, withLayout("after", planned));
        lines.push("  Planned:", ...layoutLines(planned, "    "));
        const strips = allLanes(planned);
        if (facts.completed) wrong(`the project is completed: its street is today's, "before"; leave out "after"`);
        if (!source) wrong(`the planned street needs the page or plan that shows it: "source"`);
        if (today && looks(today) === looks(planned)) wrong(`the planned street is the same as today's; leave out "after"`);
        for (const lane of strips) if (kindInfo[lane.kind].directed && !lane.dir) wrong(`"${writeStrip(lane)}" needs the way it runs: forward, backward or both`);
        // Seen from the wrong end a street is its own mirror image.
        if (item.toward === undefined && kept === undefined && looks(planned) !== looks(turnedLayout(planned))) wrong(`its two sides differ, so say which way it's looked along: "toward": a compass point or a street or place`);
        held(strips);
        if (today?.lanes.length && planned.lanes.length && !planned.decks.length && !today.decks.length) {
          const wider = Math.round((totalWidth(planned.lanes) - totalWidth(today.lanes)) * 10) / 10;
          if (Math.abs(wider) >= 1.5) lines.push(`    Note: it's ${Math.abs(wider)} m ${wider > 0 ? "wider" : "narrower"} than today's: right where the plan takes ground beside the street${wider > 0 ? "" : " away from it"}; between the same houses, a strip is missing or misread in one of them`);
        }
      }
    }
    if ((item.before ?? undefined) === undefined && (item.after ?? undefined) === undefined) wrong(`needs today's street ("before") or the planned one ("after")`);
    for (const lane of new Set([...(item.before === "osm" ? [] : today ? allLanes(today) : []), ...allLanes(layoutOf(made, "after") ?? { lanes: [], decks: [] })])) {
      const [least, most] = usualWidths[lane.kind];
      if (lane.width >= least && lane.width <= most) continue;
      const odd = `"${writeStrip(lane)}" is an odd width for ${lane.kind} (usually ${least}–${most} m)`;
      // The source may well say so; an estimate has no reason to.
      if (lane.about) wrong(`${odd}; check the unit and the strip`);
      else lines.push(`    Note: ${odd}: look again that the source says so`);
    }
    console.log(lines.join("\n"));
    changed.push(made);
    sections.push(...writeSections([made]).map((one) => ({ ...one, ...(item.before === null && { before: null }), ...(item.after === null && { after: null }) })));
  }
  const order = alongs.some((along, i) => i > 0 && along < alongs[i - 1]);
  if (order && !was.length) problems.push("List the sections in order along the line, from its start");
  return { sections, changed };
}

// ----------------------------------------------------------- the preview

const colours: Record<LaneKind, string> = {
  walk: "#d9d4cb", plaza: "#cfc7b8", platform: "#cbb994", edge: "#e4dfd6", cycle: "#c65f4c", cycleway: "#d58a78", car: "#5b6067", bus: "#7a4b46", tram: "#8b8f95", parking: "#8fa0b5",
  green: "#8fb56f", median: "#b9bdb3", buffer: "#c9cbc4", shoulder: "#777c83", noise: "#4b5a4a", unknown: "#f1eee8",
};
const pale = new Set<LaneKind>(["walk", "plaza", "platform", "edge", "green", "median", "buffer", "unknown", "parking", "cycleway"]);
const escaped = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const [picture, mapWide, mapHigh, rowHigh] = [1100, 330, 250, 128];

/** A row of strips to scale: what each is, how wide, and the way it runs (up away, down towards). */
function rowOf(lanes: readonly Lane[], x0: number, y: number, scale: number) {
  let x = x0;
  const parts: string[] = [];
  for (const lane of lanes) {
    const wide = lane.width * scale;
    const middle = x + wide / 2;
    const ink = pale.has(lane.kind) ? "#1f2328" : "#ffffff";
    const word = [lane.kind, lane.trees && "trees", lane.rails && "rails", lane.barrier && "barrier", lane.shared && "shared"].filter(Boolean).join(" ");
    parts.push(`<rect x="${x}" y="${y}" width="${wide}" height="62" fill="${colours[lane.kind]}" stroke="#ffffff" stroke-width="1"/>`);
    const plain = (tx: number, ty: number, value: string, size: number, color: string, more = "") => `<text x="${tx}" y="${ty}" text-anchor="middle" font-family="IBM Plex Sans" font-size="${size}" fill="${color}" ${more}>${escaped(value)}</text>`;
    if (wide > 78) parts.push(plain(middle, y + 26, word, 12, ink));
    else if (wide > 13) parts.push(plain(middle + 4, y + 31, word.slice(0, 11), 10.5, ink, `transform="rotate(-90 ${middle + 4} ${y + 31})"`));
    const tip = (up: boolean, at: number) => `<path d="M${at - 5} ${y + (up ? 54 : 46)} L${at + 5} ${y + (up ? 54 : 46)} L${at} ${y + (up ? 45 : 55)} Z" fill="${ink}"/>`;
    if (lane.dir && wide > 78) parts.push(lane.dir === "both" ? tip(true, middle - 7) + tip(false, middle + 7) : tip(lane.dir === "forward", middle));
    else if (lane.dir && wide > 13) parts.push(`<path d="${lane.dir === "backward" ? `M${middle - 5} ${y + 66} L${middle + 5} ${y + 66} L${middle} ${y + 73} Z` : `M${middle - 5} ${y - 4} L${middle + 5} ${y - 4} L${middle} ${y - 11} Z`}" fill="#1f2328"/>`);
    if (wide > 13) parts.push(plain(middle, y + 88, `${lane.about ? "~" : ""}${lane.width}`, 11, "#1f2328"));
    x += wide;
  }
  return parts.join("");
}

/**
 * The picture an agent holds against the plan before sending: for each new
 * or changed section where it's cut on Kartverket's map, its left and right
 * marked, beside today's strips and the planned ones, to one scale.
 */
export async function sectionsPreview(sections: readonly CrossSection[], geometry: readonly Point[], title: string): Promise<string> {
  const line = lineOf(geometry);
  const blocks = await Promise.all(
    sections.map(async (section, index) => {
      const rows = (["before", "after"] as const).flatMap((side) => {
        const layout = layoutOf(section, side);
        const name = side === "before" ? "Today" : "Planned";
        if (!layout) return [];
        return [
          ...(layout.lanes.length ? [{ name, lanes: layout.lanes }] : []),
          ...layout.decks.flatMap((deck) => deck.tubes.map((lanes, i) => ({ name: `${name}: ${deck.name ?? deck.form}${deck.tubes.length > 1 ? `, tube ${i + 1}` : ""}, ${deck.about ? "depth not known" : `${deck.level} m ${deck.form === "bridge" ? "up" : "down"}`}`, lanes }))),
        ];
      });
      const height = Math.max(mapHigh, rows.length * rowHigh + 20) + 44;
      const bearing = section.bearing ?? 0;
      const [left, right] = [compassOf(bearing - 90), compassOf(bearing + 90)];
      const middle = worldOf(section.at!);
      const reach = 170 * line.perMetre;
      const frame: Frame = frameFor([pointOf([middle[0] - reach, middle[1] - reach * 0.7]), pointOf([middle[0] + reach, middle[1] + reach * 0.7])], mapWide, mapHigh, 18);
      const map = await baseMap(frame);
      const path = geometry.map((point) => pixelIn(frame, point).map((value) => value.toFixed(1)).join(",")).join(" ");
      const angle = (bearing * Math.PI) / 180;
      const side = (sign: 1 | -1, by: number) => pixelIn(frame, pointOf([middle[0] + Math.cos(angle) * by * sign * line.perMetre, middle[1] + Math.sin(angle) * by * sign * line.perMetre]));
      const [[lx, ly], [rx, ry]] = [side(-1, 32), side(1, 32)];
      const ahead = pixelIn(frame, pointOf([middle[0] + Math.sin(angle) * 45 * line.perMetre, middle[1] - Math.cos(angle) * 45 * line.perMetre]));
      const [mx, my] = pixelIn(frame, section.at!);
      const over = `<svg xmlns="http://www.w3.org/2000/svg" width="${mapWide}" height="${mapHigh}"><polyline points="${path}" fill="none" stroke="#e8175d" stroke-width="4" stroke-opacity="0.45"/><line x1="${lx}" y1="${ly}" x2="${rx}" y2="${ry}" stroke="#111827" stroke-width="3"/><line x1="${mx}" y1="${my}" x2="${ahead[0]}" y2="${ahead[1]}" stroke="#111827" stroke-width="2" stroke-dasharray="4 3"/><circle cx="${ahead[0]}" cy="${ahead[1]}" r="4" fill="#111827"/>${text(lx - 5, ly - 6, "L", 15, "#111827")}${text(rx - 5, ry - 6, "R", 15, "#111827")}</svg>`;
      const scale = Math.min(30, (picture - mapWide - 50) / Math.max(...rows.map(({ lanes }) => totalWidth(lanes)), 1));
      const x = mapWide + 30;
      const drawn = rows
        .map(({ name, lanes }, i) => `${text(x, 58 + i * rowHigh, `${name}, ${Math.round(totalWidth(lanes) * 10) / 10} m`, 13, "#111827")}${rowOf(lanes, x, 74 + i * rowHigh, scale)}`)
        .join("");
      const head = text(14, 26, `${sectionLetter(index)}${section.name ? ` · ${section.name}` : ""} · looking ${compassOf(bearing)}: left (L) is ${left}, right (R) is ${right}; an arrow up drives away, down towards`, 14, "#111827");
      return { height, layers: [{ input: map, left: 14, top: 40 }, { input: svgPng(over), left: 14, top: 40 }, { input: svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${picture}" height="${height}">${head}${drawn}</svg>`), left: 0, top: 0 }] };
    }),
  );
  let top = 0;
  const layers = blocks.flatMap(({ height, layers: own }) => {
    const placed = own.map((layer) => ({ ...layer, top: layer.top + top }));
    top += height;
    return placed;
  });
  mkdirSync(join(cacheDir, "previews"), { recursive: true });
  const file = join(cacheDir, "previews", `snitt-${foldName(title).replace(/[^a-z0-9æøå]+/g, "-").slice(0, 50)}-${Bun.hash(JSON.stringify(sections)).toString(16).slice(0, 6)}.png`);
  writeFileSync(file, await sharp({ create: { width: picture, height: top, channels: 3, background: "#ffffff" } }).composite(layers).png().toBuffer());
  return file;
}

/**
 * The project's line on Kartverket's map with its distances marked, to hold
 * a plan's own map to: where its sections are cut, in the line's kilometres.
 * All of it, or up close round the places asked for.
 */
export async function streetMap(title: string, geometry: readonly Point[], site: string, at: string[], out: string, city?: string): Promise<string> {
  const line = lineOf(geometry);
  const length = lengthOf(line);
  const spots: number[] = [];
  for (const asked of at) {
    const found = await alongAt(site, line, asked.includes("|") ? asked.split("|").map((part) => part.trim()) : asked, city);
    if ("error" in found) return `${asked}: ${found.error}`;
    spots.push(found.along);
  }
  const [from, to] = spots.length ? [Math.max(0, Math.min(...spots) - 250), Math.min(length, Math.max(...spots) + 250)] : [0, length];
  const [width, height] = [1400, 1000];
  const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000];
  const inView = Array.from({ length: 60 }, (_, i) => pointOf(placeAt(line, from + ((to - from) * i) / 59).at));
  const frame = frameFor(inView, width, height, 18, 0.000004);
  const pixels = (along: number) => pixelIn(frame, pointOf(placeAt(line, along).at));
  // Marks some 70 pixels apart along the line.
  const [a, b] = [pixels((from + to) / 2 - 5), pixels((from + to) / 2 + 5)];
  const perMetre = Math.hypot(b[0] - a[0], b[1] - a[1]) / 10;
  const step = steps.find((one) => one * perMetre >= 70) ?? 10_000;
  const path = geometry.map((point) => pixelIn(frame, point).map((value) => value.toFixed(1)).join(",")).join(" ");
  const marks: string[] = [];
  for (let along = Math.ceil(from / step) * step; along <= to; along += step) {
    const { at: spot, dir } = placeAt(line, along);
    const [x, y] = pixelIn(frame, pointOf(spot));
    const [rx, ry] = rightOf(dir);
    marks.push(`<line x1="${x - rx * 9}" y1="${y - ry * 9}" x2="${x + rx * 9}" y2="${y + ry * 9}" stroke="#111827" stroke-width="2.5"/>${text(x + rx * 15, y + ry * 15 + 4, `${along / 1000} km`, 14, "#111827").replace("<text ", rx < 0 ? '<text text-anchor="end" ' : "<text ")}`);
  }
  const ends = [text(...endLabel(pixels(from)), "start", 15, "#e8175d")].filter(() => from === 0);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><polyline points="${path}" fill="none" stroke="#e8175d" stroke-width="4" stroke-opacity="0.6"/>${marks.join("")}${ends.join("")}</svg>`;
  await sharp(await baseMap(frame)).composite([{ input: svgPng(svg), left: 0, top: 0 }]).png().toFile(out);
  return `${out}  (${title}: its line with a mark each ${step >= 1000 ? `${step / 1000} km` : `${step} m`}, from its start; "at" takes them: "${(step / 1000).toFixed(2)} km")`;
}
const endLabel = ([x, y]: [number, number]): [number, number] => [x - 44, y - 12];
