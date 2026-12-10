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
 * what it writes. Downloads are kept in the system's temp folder.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
import { transitPaths } from "../app/lib/transit";
import { buildConstruction } from "../app/lib/transit-construction";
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
    quays { latitude longitude stopPlace { id name latitude longitude parent { id name } } }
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

/** The build public/transit holds: its network whole (as written before it was split) or in two. */
function written(): Omit<TransitBuild, "report"> {
  const read = <T>(path: string) => JSON.parse(readFileSync(join(out, path), "utf8")) as T;
  type Network = TransitBuild["network"];
  const whole = join(out, "transit/network.json");
  const network: Network = existsSync(whole)
    ? (JSON.parse(readFileSync(whole, "utf8")) as Network)
    : {
        type: "FeatureCollection",
        features: [transitPaths.edges, transitPaths.marks]
          .flatMap((path) => read<Network>(path).features)
          .sort((a, b) => (a.id ?? 0) - (b.id ?? 0)),
      };
  return { network, index: read(transitPaths.lines), sections: read(transitPaths.sections) };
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
const { network, index, sections } = build;
const served = splitNetwork(network);
// The speed limits, read onto the corridors as served, and the railways
// being built; kept as they were where nothing is downloaded.
let speeds: string;
let construction: string;
if (split) {
  speeds = readFileSync(join(out, transitPaths.speeds), "utf8");
  construction = readFileSync(join(out, transitPaths.construction), "utf8");
} else {
  const read = buildSpeeds(served.edges.features, build.tracks ?? (await osmTracks()));
  console.log(read.report);
  speeds = JSON.stringify(read.speeds);
  const built = buildConstruction(await cached("osm-construction.json", () => overpass<OsmTrack>(constructionQuery)));
  console.log(built.report);
  construction = JSON.stringify(built.construction);
}
mkdirSync(join(out, "transit"), { recursive: true });
const files = {
  [transitPaths.edges]: JSON.stringify(served.edges),
  [transitPaths.marks]: JSON.stringify(served.marks),
  [transitPaths.networkIndex]: JSON.stringify(served.index),
  [transitPaths.lines]: JSON.stringify(index),
  [transitPaths.sections]: JSON.stringify(sections),
  [transitPaths.speeds]: speeds,
  [transitPaths.construction]: construction,
};
for (const [path, text] of Object.entries(files)) writeFileSync(join(out, path), text);
// The network as one file, as builds before the split wrote it.
rmSync(join(out, "transit/network.json"), { force: true });
// The map reads them at an address naming this build (see transitFiles).
const version = createHash("sha256").update(Object.values(files).join("\n")).digest("hex").slice(0, 12);
writeFileSync(
  join(process.cwd(), "app/lib/transit-version.ts"),
  `/** Written by scripts/transit.ts: the build public/transit holds. */\nexport const transitVersion = "${version}";\n`,
);
const size = (path: string) => `${path} (${Math.round(files[path].length / 1024)} kB)`;
console.log(`Wrote ${Object.keys(files).map(size).join(", ")}, version ${version}.`);
