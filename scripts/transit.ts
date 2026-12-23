/**
 * Builds the map's transit layer into public/transit (see
 * app/lib/transit-build.ts): Entur's lines with their stops and routes on a
 * weekday and a Saturday, OpenStreetMap's route colours, railway tracks and
 * ferry routes.
 *
 *   bun scripts/transit.ts            (reuses downloads under 12 hours old)
 *   bun scripts/transit.ts --fresh    (downloads everything again)
 *   bun scripts/transit.ts --date 2027-01-13   (the weekday to read)
 *   bun scripts/transit.ts --split    (no downloads: writes the files again
 *                                      from the build public/transit holds)
 *   bun scripts/transit.ts --speeds   (reads the speed limits and the railways
 *                                      being built again, onto the network
 *                                      public/transit holds; downloads only
 *                                      OpenStreetMap's tracks)
 *
 * Run it after a timetable change (mid-December, mid-August) and commit
 * what it writes. Downloads are kept in the system's temp folder. A line
 * closed for works on the day read, its trains replaced by buses, comes out
 * without its stations: what's gone since the last build is said, and
 * `--date` reads another day.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildTransit,
  type EnturLine,
  type OsmRoute,
  type OsmTrack,
  splitNetwork,
  type TransitBuild,
} from "../app/lib/transit-build";
import { type TransitFile, transitFileAddress, transitFileNames, transitFiles, type TransitNetworkIndexFile, type TransitRailways } from "../app/lib/transit";
import { packFeatures, type TransitPacked, unpackFeatures } from "../app/lib/transit-pack";
import { buildConstruction } from "../app/lib/transit-construction";
import { farOf, type HistoryTable, historyOf } from "../app/lib/transit-history";
import { nameRailways } from "../app/lib/transit-railways";
import { buildSpeeds } from "../app/lib/transit-speeds";

const args = process.argv.slice(2);
const fresh = args.includes("--fresh");
const split = args.includes("--split");
const speedsOnly = args.includes("--speeds");
const dateArg = args[args.indexOf("--date") + 1];
const cacheDir = join(tmpdir(), "planfri-transit");
mkdirSync(cacheDir, { recursive: true });

const enturUrl = "https://api.entur.io/journey-planner/v3/graphql";
// Entur asks every client to name itself.
const clientName = process.env.ENTUR_CLIENT_NAME || "planfri-transitbuild";
const userAgent = process.env.OVERPASS_USER_AGENT || "Planfri/1.0 (transit map build)";
const overpassServers = [
  process.env.OSM_OVERPASS_URL,
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
].filter((url): url is string => Boolean(url));
const modes = ["rail", "metro", "tram", "water", "funicular", "cableway"];

/** The next day of the week (0 Sunday) at least a week out, as YYYY-MM-DD. */
function nextDay(weekday: number, from = new Date()) {
  const day = new Date(Date.UTC(from.getFullYear(), from.getMonth(), from.getDate() + 7));
  while (day.getUTCDay() !== weekday) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}
const weekday = dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? dateArg : nextDay(3);
const saturday = nextDay(6, new Date(`${weekday}T12:00:00Z`));

async function cached<T>(name: string, read: () => Promise<T>): Promise<T> {
  const file = join(cacheDir, name);
  if (!fresh && existsSync(file) && Date.now() - statSync(file).mtimeMs < 12 * 3600_000)
    return JSON.parse(readFileSync(file, "utf8")) as T;
  const data = await read();
  writeFileSync(file, JSON.stringify(data));
  return data;
}

class TooBig extends Error {}
async function entur<T>(query: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(enturUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "ET-Client-Name": clientName },
      body: JSON.stringify({ query }),
    });
    const text = await response.text();
    if (text.includes("TooBigBody")) throw new TooBig();
    try {
      const body = JSON.parse(text) as { data?: T; errors?: unknown };
      if (body.data) return body.data;
    } catch {
      /* Retried below. */
    }
    if (attempt >= 3) throw new Error(`Entur: ${text.slice(0, 300)}`);
    await Bun.sleep(2000 * (attempt + 1));
  }
}

const lineFields = `id publicCode name transportMode transportSubmode
  presentation { colour textColour }
  journeyPatterns {
    id
    weekday: serviceJourneysForDate(date: "${weekday}") { id }
    saturday: serviceJourneysForDate(date: "${saturday}") { id }
    pointsOnLink { points }
    quays { latitude longitude stopPlace { id name latitude longitude transportMode parent { id name } } }
  }`;

async function readLines(): Promise<EnturLine[]> {
  const { lines } = await entur<{ lines: { id: string }[] }>(
    `{ lines(transportModes: [${modes.join(",")}]) { id } }`,
  );
  console.log(`Entur: ${lines.length} lines (${weekday}, ${saturday})`);
  const out: EnturLine[] = [];
  // Lines with many departures answer too big together; halve until they fit.
  async function read(ids: string[]): Promise<EnturLine[]> {
    try {
      const data = await entur<{ lines: EnturLine[] }>(
        `{ lines(ids: [${ids.map((id) => JSON.stringify(id)).join(",")}]) { ${lineFields} } }`,
      );
      return data.lines;
    } catch (error) {
      if (!(error instanceof TooBig) || ids.length === 1) {
        console.warn(`Skipped ${ids.join(", ")}:`, error instanceof Error ? error.message : error);
        return [];
      }
      const half = Math.ceil(ids.length / 2);
      return [...(await read(ids.slice(0, half))), ...(await read(ids.slice(half)))];
    }
  }
  const ids = lines.map((line) => line.id);
  for (let i = 0; i < ids.length; i += 8) {
    out.push(...(await read(ids.slice(i, i + 8))));
    process.stdout.write(`\r  ${Math.min(i + 8, ids.length)}/${ids.length}`);
  }
  process.stdout.write("\n");
  return out;
}

async function overpass<T>(query: string): Promise<T[]> {
  let failure: unknown;
  for (const server of overpassServers) {
    try {
      const response = await fetch(server, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": userAgent,
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(300_000),
      });
      if (!response.ok) throw new Error(`Overpass ${response.status}`);
      const body = (await response.json()) as { elements?: T[]; remark?: string };
      if (!Array.isArray(body.elements) || body.remark?.includes("error"))
        throw new Error(body.remark || "Overpass returned no elements");
      return body.elements;
    } catch (error) {
      failure = error;
      console.warn(`Overpass ${server}:`, error instanceof Error ? error.message : error);
    }
  }
  throw failure;
}

// Route relations for their colours; tracks and ferry routes to redraw
// straight stretches, over Norway and the lines running on into Sweden.
const routeQuery = `[out:json][timeout:200];
area["ISO3166-1"="NO"][admin_level=2]->.no;
rel["type"="route"]["route"~"^(train|subway|tram|light_rail|funicular|aerialway)$"](area.no);
out tags bb;`;
const trackQuery = `[out:json][timeout:280];
way["railway"~"^(rail|narrow_gauge|light_rail|subway|tram)$"]["service"!~"^(yard|siding|spur)$"](57.5,4.0,71.5,31.5);
out body geom;`;
// Railways being built, for the speed view.
const constructionQuery = `[out:json][timeout:200];
way["railway"="construction"](57.5,4.0,71.5,31.5);
out body geom;`;
const ferryQuery = `[out:json][timeout:200];
way["route"="ferry"](57.5,4.0,71.5,31.5);
out body geom;`;

const out = join(process.cwd(), "public");

/**
 * A file of the build public/transit holds, by its name in transitFiles:
 * at the address the manifest gives, else (a build from before files were
 * named by their content) at its plain name; unpacked where packed.
 */
function served<T>(name: TransitFile): T {
  const named = join(out, transitFiles[name]);
  const path = existsSync(named) ? named : join(out, `transit/${transitFileNames[name]}.json`);
  const data = JSON.parse(readFileSync(path, "utf8")) as T | TransitPacked;
  return (data && typeof data === "object" && "f" in data && "t" in data ? unpackFeatures(data) : data) as T;
}

/** The build public/transit holds: its network whole (as written before it was split) or in two. */
function written(): Omit<TransitBuild, "report"> {
  type Network = TransitBuild["network"];
  const whole = join(out, "transit/network.json");
  let network: Network;
  if (existsSync(whole)) network = JSON.parse(readFileSync(whole, "utf8")) as Network;
  else {
    // Stations and names are served without their lines, which the index keeps.
    const index = served<TransitNetworkIndexFile>("networkIndex");
    const linesOf = new Map<number, string[]>();
    for (const [line, pairs] of Object.entries(index.lines))
      for (let at = 0; at < pairs.length; at += 2) linesOf.set(pairs[at], [...(linesOf.get(pairs[at]) ?? []), line]);
    const marks = served<Network>("marks").features.map((feature) =>
      feature.properties.l || feature.id === undefined
        ? feature
        : { ...feature, properties: { ...feature.properties, l: `|${(linesOf.get(feature.id) ?? []).join("|")}|` } },
    );
    network = {
      type: "FeatureCollection",
      features: [...served<Network>("edges").features, ...marks].sort((a, b) => (a.id ?? 0) - (b.id ?? 0)),
    };
  }
  return { network, index: served("lines"), sections: served("sections"), routes: served("routes") };
}

async function downloaded() {
  const lines = await cached(`entur-${weekday}.json`, readLines);
  const routes = await cached("osm-routes.json", () => overpass<OsmRoute>(routeQuery));
  console.log(`OSM: ${routes.length} routes`);
  const tracks = await cached("osm-tracks.json", () => overpass<OsmTrack>(trackQuery));
  console.log(`OSM: ${tracks.length} tracks`);
  const ferries = await cached("osm-ferries.json", () => overpass<OsmTrack>(ferryQuery));
  console.log(`OSM: ${ferries.length} ferry routes`);
  const build = buildTransit({ lines, routes, tracks, ferries });
  for (const line of build.report) console.log(line);
  return { ...build, tracks };
}

async function osmTracks() {
  const tracks = await cached("osm-tracks.json", () => overpass<OsmTrack>(trackQuery));
  console.log(`OSM: ${tracks.length} tracks`);
  return tracks;
}

const build = split || speedsOnly ? { ...written(), tracks: null } : await downloaded();
const { network, index, sections, routes } = build;
const servedNetwork = splitNetwork(network);
// The speed limits, read onto the corridors as served, and the railways
// being built; kept as they were where nothing is downloaded.
type Features = Parameters<typeof packFeatures>[0];
let speeds: Features;
let construction: Features;
let railways: TransitRailways;
if (split) {
  speeds = served("speeds");
  construction = served("construction");
  railways = served("railways");
} else {
  const tracks = build.tracks ?? (await osmTracks());
  const read = buildSpeeds(servedNetwork.edges.features, tracks);
  console.log(read.report);
  railways = nameRailways(servedNetwork.edges.features, tracks);
  console.log(`railways: ${[...new Set(railways.map(([name]) => name))].sort().join(", ")}`);
  speeds = read.speeds as Features;
  const built = buildConstruction(await cached("osm-construction.json", () => overpass<OsmTrack>(constructionQuery)));
  console.log(built.report);
  construction = built.construction as Features;
}
/** The stations of what runs on rails, by mode and name. */
const railStations = (marks: Features) =>
  new Set(marks.features.flatMap(({ properties: p }) => (p.k === "s" && p.m !== "ferry" ? [`${p.name} (${p.m})`] : [])));
if (!split && existsSync(join(out, transitFiles.marks))) {
  const [before, now] = [railStations(served<Features>("marks")), railStations(servedNetwork.marks)];
  const [gone, added] = [[...before].filter((station) => !now.has(station)), [...now].filter((station) => !before.has(station))];
  console.log(`Since the last build, gone: ${gone.join(", ") || "none"}; new: ${added.join(", ") || "none"}.`);
  if (gone.length > 3) console.warn(`That's many: is a line closed on ${weekday}? Try another --date.`);
}
// When it all opened, read off a table of our own.
const { history, unwalked } = historyOf(
  servedNetwork.edges.features,
  servedNetwork.marks.features,
  JSON.parse(readFileSync(join(import.meta.dir, "..", "assets", "transit-history.json"), "utf8")) as HistoryTable,
);
for (const { line, opened, from, to, why } of unwalked) console.warn(`History: ${line} (${opened}), ${from} – ${to}: ${why}`);
mkdirSync(join(out, "transit"), { recursive: true });
const files: Record<TransitFile, string> = {
  edges: JSON.stringify(packFeatures(servedNetwork.edges)),
  marks: JSON.stringify(packFeatures(servedNetwork.marks)),
  networkIndex: JSON.stringify(servedNetwork.index),
  lines: JSON.stringify(index),
  sections: JSON.stringify(sections),
  routes: JSON.stringify(routes),
  railways: JSON.stringify(railways),
  speeds: JSON.stringify(packFeatures(speeds)),
  construction: JSON.stringify(packFeatures(construction)),
  history: JSON.stringify(history),
  far: JSON.stringify(farOf(servedNetwork.edges.features, history)),
};
// Each file is named by its content (edges.0123456789ab.json), so browsers
// keep it for good, and the map learns the names from transit-version.ts.
// What's left of earlier builds goes.
const hashes = Object.fromEntries(
  Object.entries(files).map(([name, text]) => [name, createHash("sha256").update(text).digest("hex").slice(0, 12)]),
) as Record<TransitFile, string>;
const names = Object.fromEntries(
  Object.keys(files).map((name) => [name, transitFileAddress(name as TransitFile, hashes[name as TransitFile]).slice("/transit/".length)]),
);
for (const old of readdirSync(join(out, "transit")))
  if (!Object.values(names).includes(old)) rmSync(join(out, "transit", old));
for (const [name, text] of Object.entries(files)) writeFileSync(join(out, "transit", names[name]), text);
writeFileSync(
  join(process.cwd(), "app/lib/transit-version.ts"),
  `/** Written by scripts/transit.ts: the files of the build public/transit holds, each named by its content. */\nexport const transitHashes = ${JSON.stringify(hashes, null, 2)};\n`,
);
const size = (name: string) => `${names[name]} (${Math.round(files[name as TransitFile].length / 1024)} kB)`;
console.log(`Wrote ${Object.keys(files).map(size).join(", ")}.`);
