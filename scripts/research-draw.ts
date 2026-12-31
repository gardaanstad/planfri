/**
 * Map drawings for the research skill (`scripts/research.ts`): a recipe
 * (app/lib/map-drawing/recipe.ts) worked out over today's streets, what looks
 * wrong in it, and a picture of it from above for the agent to look at,
 * without a browser. It's drawn by the code that draws the page's pictures
 * from above (street-picture-maker.ts, street-picture.ts), the map's own, so
 * it shows what the map will; and on it, unless `--plain`, a grid in metres,
 * each element's id, the project's line with its distances and the streets'
 * names. Beside it, to hold it to: the plan drawing it's placed by
 * (`--plan`), an aerial photo (`--air`, to look at, never a source) or
 * Kartverket's map (`--map`), the drawing's edges over them.
 *
 * Today's streets are read from this machine's file of them
 * (`scripts/streets.ts`) where there's one, else from Planfri.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import sharp, { type OverlayOptions } from "sharp";
import { todayRgba } from "../app/components/street-palette";
import { palettes } from "../app/components/map-palette";
import { type Point, type Status } from "../app/lib/data";
import { adviceOn } from "../app/lib/map-drawing/advice";
import { edgesOf } from "../app/lib/map-drawing/lines";
import { type MapDrawing, busiest, elementLists, levelName, placeOf, placesIn, roadLength, roadTitle } from "../app/lib/map-drawing/model";
import { cutDrawing, roadForCut, sectionOf } from "../app/lib/map-drawing/section-cut";
import { type RecipeContext, type Resolved, drawRecipe, placesOf } from "../app/lib/map-drawing/recipe";
import { osloDay } from "../app/lib/consultations";
import { isObject } from "../app/lib/research-drawing";
import { writeSections } from "../app/lib/research-sections";
import type { CrossSection } from "../app/lib/street";
import { isBuiltAsRoad, laneSummary, sectionId } from "../app/lib/street";
import { type StreetLine, streetLine } from "../app/lib/street-geometry";
import { type GroundLine, type W, bearingOf, distinct, groundLine, lengthOf, metresPerWorld, nearest, normals, placeAt, pointOf, rightOf, worldOf } from "../app/lib/street-line";
import { streetPaints } from "../app/lib/street-look";
import type { StreetMesh } from "../app/lib/street-mesh";
import { readStreets } from "../app/lib/street-pack";
import { StreetPackFile } from "../app/lib/street-pack-file";
import { type PictureFrame, paintStreets } from "../app/lib/street-picture";
import { laid, layings, replacedOn } from "../app/lib/street-replaced";
import { StreetStore, readTile } from "../app/lib/street-store";
import { type StreetContent, type StreetWay, groundZoom, streetTilesIn, tileKey, tileNumber } from "../app/lib/street-tiles";
import { SvgContext } from "../app/lib/svg-context";
import { applyTransform, thin } from "../app/lib/georef";
import { type Beside, comingRoads } from "../app/lib/map-drawing/from-osm";
import { partsOf, readVectorTile } from "../app/components/gl-map/vector/mvt";
import { closer, laidOver } from "../app/components/street-picture-maker";
import { baseMap, cacheDir, overpass, planfriProjects, svgPng, text } from "./research-map";
import { fitPlan, tracePixels } from "./research-plan";
import { streetTileAt } from "./research-street";

type Raw = Record<string, unknown>;
/** What a drawing is drawn on: its project as it stands, and as the file changes it. */
export type DrawFacts = { id?: string; title: string; city: string; status: Status; /** Its line; its corners or dot for one that has none. */ geometry: Point[]; geometryType: "line" | "area"; sections: CrossSection[]; had?: MapDrawing };
const lineOf = ({ geometry, geometryType }: DrawFacts) => (geometryType === "line" ? geometry : []);

// ------------------------------------------------------------- the streets

const packPath = join(homedir(), ".cache", "planfri", "streets", "norway.pack");
let pack: Promise<StreetPackFile | undefined> | undefined;
const contents = new Map<string, Promise<StreetContent>>();
/** A tile's streets, from the file of them, or from Planfri. */
function contentOf(site: string, x: number, y: number): Promise<StreetContent> {
  const key = tileKey(x, y);
  const known = contents.get(key);
  if (known) return known;
  const read = (async (): Promise<StreetContent> => {
    pack ??= existsSync(packPath) ? StreetPackFile.open(packPath).catch(() => undefined) : Promise.resolve(undefined);
    const file = await pack;
    if (file) {
      const bytes = await file.tile(tileNumber(x, y));
      return bytes?.length ? readStreets(new Uint8Array(brotliDecompressSync(bytes))) : { ways: [], trees: [] };
    }
    const tile = await streetTileAt(site, x, y);
    if ("error" in tile) throw new Error(tile.error);
    return tile;
  })();
  contents.set(key, read);
  return read;
}
const tilesRound = (points: readonly Point[], reach: number) => {
  const wanted = new Map<string, { x: number; y: number }>();
  for (const point of points) {
    const [x, y] = worldOf(point).map((value) => value / 256);
    const pad = reach / metresPerWorld(point[0]) / 256;
    for (const tile of streetTilesIn({ west: x - pad, east: x + pad, north: y - pad, south: y + pad })) wanted.set(tileKey(tile.x, tile.y), tile);
  }
  return [...wanted.values()];
};
/** Today's streets round some places, each once. */
async function streetsRound(site: string, points: readonly Point[], reach: number): Promise<StreetLine[]> {
  const lines = new Map<number, StreetLine>();
  for (const { ways } of await Promise.all(tilesRound(points, reach).map(({ x, y }) => contentOf(site, x, y))))
    for (const way of ways) {
      if (lines.has(way.id)) continue;
      const line = streetLine(way.id, way.tags, way.line);
      if (line) lines.set(way.id, line);
    }
  return [...lines.values()];
}
/** Places along a line this many metres apart. */
function along(points: readonly Point[], apart: number): Point[] {
  const clean = distinct(points);
  if (clean.length < 2) return [...clean];
  const line = groundLine(clean);
  const count = Math.max(1, Math.ceil(lengthOf(line) / apart));
  return Array.from({ length: count + 1 }, (_, i) => pointOf(placeAt(line, (lengthOf(line) * i) / count).at));
}
/** A line longer than this has its streets read only where the recipe has places. */
const longLine = 30_000;

/** The roads OpenStreetMap has under construction or proposed round a line. */
async function comingRound(line: readonly Point[]): Promise<StreetWay[]> {
  const [lats, lngs] = [line.map(([lat]) => lat), line.map(([, lng]) => lng)];
  const box = [Math.min(...lats) - 0.006, Math.min(...lngs) - 0.012, Math.max(...lats) + 0.006, Math.max(...lngs) + 0.012].map((value) => value.toFixed(4)).join(",");
  const elements = (await overpass(`[out:json][timeout:60][bbox:${box}];way["highway"~"^(construction|proposed)$"];out tags geom;`)) as unknown as { type: string; id: number; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[] }[];
  return elements.flatMap(({ type, id, tags, geometry }) => (type === "way" && tags && geometry && geometry.length > 1 ? [{ id, tags, line: geometry.flatMap(({ lat, lon }) => placeOf([lat, lon])) }] : []));
}

/** The other projects' lines, whose roads aren't this one's. */
const besides = async (site: string, id: string | undefined): Promise<Beside[]> =>
  (await planfriProjects(site)).filter((project) => project.id !== id && isBuiltAsRoad(project)).map(({ title, geometry }) => ({ title, line: geometry }));

// ---------------------------------------------------------------- the plans

/** A plan drawing put on the map: where its page's corners lie, and how well it fits. */
type PlanOn = { png: string; width: number; height: number; corner: Point; right: Point; down: Point; report: string[]; /** Fitted before now. */ known?: boolean };
const plansKept = join(cacheDir, "plans", "fits");
async function plansOf(raw: Raw, facts: DrawFacts, folder: string): Promise<{ plans: Record<string, PlanOn>; problems: string[] }> {
  const plans: Record<string, PlanOn> = {};
  const problems: string[] = [];
  for (const [name, piece] of Object.entries(isObject(raw.plans) ? raw.plans : {})) {
    if (!isObject(piece) || typeof piece.plan !== "string") {
      problems.push(`Plan «${name}»: { "plan": "<url or file>", "page": 1, "control": [...] }, as in plan-drawing.md`);
      continue;
    }
    const kept = join(plansKept, `${createHash("sha1").update(JSON.stringify([piece, facts.city])).digest("hex").slice(0, 16)}.json`);
    if (existsSync(kept)) {
      plans[name] = { ...(JSON.parse(readFileSync(kept, "utf8")) as PlanOn), known: true };
      if (existsSync(plans[name].png)) continue;
    }
    const fit = await fitPlan(piece as unknown as Parameters<typeof fitPlan>[0], { city: facts.city, kind: "road" }, folder);
    if ("error" in fit) {
      problems.push(`Plan «${name}»: ${fit.error}`);
      continue;
    }
    const at = (px: [number, number]) => fit.plane.from(applyTransform(fit.transform, px));
    const { png, width, height } = fit.plan;
    plans[name] = { png, width, height, corner: at([0, 0]), right: at([width, 0]), down: at([0, height]), report: fit.report };
    mkdirSync(plansKept, { recursive: true });
    writeFileSync(kept, JSON.stringify(plans[name]));
  }
  return { plans, problems };
}
/** Where a spot on it lies on the map. */
function onPlan({ width, height, corner, right, down }: PlanOn) {
  const [o, r, d] = [corner, right, down].map(worldOf);
  return ([x, y]: [number, number]): Point => pointOf([0, 1].map((axis) => o[axis] + ((r[axis] - o[axis]) * x) / width + ((d[axis] - o[axis]) * y) / height) as W);
}

// --------------------------------------------------------------- the recipe

export type Drawn = Resolved & { streets: StreetLine[]; plans: Record<string, PlanOn>; /** What looks wrong. */ advice: string[]; problems: string[] };
/** The areas said as a patch of colour on a plan (`"ring": { "plan": "N", "fill": [[x, y]], "ink": "#8ec07c" }`) as the spots round it. */
async function withFills(raw: Raw, plans: Record<string, PlanOn>, problems: string[]): Promise<Raw> {
  if (!Array.isArray(raw.areas)) return raw;
  const areas = await Promise.all(
    (raw.areas as unknown[]).map(async (area) => {
      const ring = isObject(area) ? area.ring : undefined;
      if (!isObject(ring) || ring.fill === undefined) return area;
      const [plan, called] = [plans[String(ring.plan)], `Area «${String((area as Raw).as ?? (area as Raw).id)}»`];
      if (!plan || typeof ring.ink !== "string") {
        problems.push(`${called}: "ring": { "plan": <one of "plans">, "fill": [[x, y]], "ink": "#rrggbb" }, the colour as \`inks\` tells it`);
        return area;
      }
      const spots = (Array.isArray(ring.fill) && typeof ring.fill[0] === "number" ? [ring.fill] : ring.fill) as [number, number][];
      const traced = await tracePixels({ plan: "", fill: spots, ink: ring.ink, ...(typeof ring.tolerance === "number" && { tolerance: ring.tolerance }) } as Parameters<typeof tracePixels>[0], plan.png);
      if ("error" in traced) {
        problems.push(`${called}: ${traced.error}`);
        return area;
      }
      // As few corners as show it, to a decimetre or two on the ground.
      const [o, r] = [plan.corner, plan.right].map(worldOf);
      const perPixel = (Math.hypot(r[0] - o[0], r[1] - o[1]) * metresPerWorld(plan.corner[0])) / plan.width;
      const corners = thin([...traced.pixels, traced.pixels[0]], Math.max(0.8, 0.25 / perPixel)).slice(0, -1);
      return { ...(area as Raw), ring: corners.slice(0, 290).map((px) => ({ plan: ring.plan, px })) };
    }),
  );
  return { ...raw, areas };
}

/** How many roads OpenStreetMap has coming that run along a line. */
export async function comingAlong({ id, geometry }: Pick<DrawFacts, "id" | "geometry">, site: string): Promise<number> {
  return comingRoads(await comingRound(geometry), geometry, "proposed", "", await besides(site, id)).drawing?.roads.length ?? 0;
}

/** A recipe worked out for its project. */
export async function resolveRecipe(value: unknown, facts: DrawFacts, { site, folder }: { site: string; folder: string }): Promise<Drawn> {
  const raw = isObject(value) ? value : {};
  const { plans, problems } = await plansOf(raw, facts, folder);
  const line = lineOf(facts);
  const long = line.length > 1 && lengthOf(groundLine(distinct(line))) > longLine;
  const round = [...(long ? [] : along(facts.geometry, 250)), ...placesOf({ ...raw, plans: undefined }), ...(facts.had ? placesIn(facts.had).filter((_, i) => i % 5 === 0) : [])];
  let streets: StreetLine[] = [];
  try {
    streets = await streetsRound(site, round, 220);
  } catch (error) {
    problems.push(`Today's streets couldn't be read: ${(error as Error).message}`);
  }
  let coming: StreetWay[] | undefined;
  let beside: Beside[] = [];
  if (raw.start === "osm" || raw.start === "osm-all")
    try {
      coming = await comingRound(facts.geometry);
      if (raw.start === "osm") beside = await besides(site, facts.id);
    } catch (error) {
      problems.push((error as Error).message);
    }
  const context: RecipeContext = {
    line: line.length ? line : facts.geometry.slice(0, 1),
    status: facts.status,
    sections: facts.sections,
    had: facts.had,
    streets,
    plans: Object.fromEntries(Object.entries(plans).map(([name, plan]) => [name, onPlan(plan)])),
    coming,
    beside,
    day: osloDay(Date.now()),
  };
  const made = drawRecipe(value === null ? null : await withFills(raw, plans, problems), context);
  // Held to those of today's streets that stay.
  const laidOut = made.drawing ? laid(layings({ title: facts.title, status: facts.status, drawing: made.drawing, line, sections: facts.sections })) : [];
  const replaced = new Map(laidOut.length ? streets.map((one) => [one.id, replacedOn(one, laidOut)] as const).filter(([, stretches]) => stretches.length) : []);
  const advice = made.drawing ? adviceOn(made.drawing, { line, sections: facts.sections, streets, replaced, made: made.made }) : [];
  return { ...made, streets, plans, advice, problems };
}
/** A cross-section cut across what's drawn, where a road's nearest `at`: as `crossSections` takes it. */
export function sectionAt(facts: DrawFacts, { drawing, streets }: Pick<Drawn, "drawing" | "streets">, at: Point): Record<string, unknown> | string {
  const line = lineOf(facts);
  if (!drawing || line.length < 2) return "a cross-section is of a project drawn as a line, with a map drawing";
  const run = groundLine(distinct(line));
  const foot = nearest(run, worldOf(at));
  const place = placeOf(pointOf(foot.foot));
  const bearing = Math.round(bearingOf(foot.dir) * 10) / 10;
  const road = roadForCut(drawing, at, bearing);
  const cut = road && cutDrawing(drawing, road.id, at, { title: facts.title, bearing, today: streets });
  if (!cut) return "no drawn road runs along the project's line there";
  return writeSections([sectionOf(cut, { id: sectionId(), at: place, bearing })])[0];
}
/** A project's drawing as it's kept, looked over as a recipe's is. */
export async function storedDrawing(facts: DrawFacts, site: string): Promise<Drawn> {
  return { ...(await resolveRecipe({}, facts, { site, folder: process.cwd() })), advice: facts.had ? adviceOn(facts.had, { line: lineOf(facts), sections: facts.sections, streets: [] }) : [] };
}

/** What a drawing holds, an element a line, for the agent to name them by. */
export function drawingListed(drawing: MapDrawing, made?: ReadonlySet<string>, most = 60): string[] {
  const roads = drawing.roads.map((road) => ({ id: road.id, said: [roadTitle(road), `${Math.round(roadLength(road))} m`, levelName(road), road.section && `section ${road.section}`, laneSummary(road.lanes)].filter(Boolean).join(" · ") }));
  const rest = elementLists.slice(1).flatMap((list) => {
    const all = (drawing[list] ?? []) as { id: string; kind?: string; surface?: string; name?: string }[];
    const kinds = new Map<string, string[]>();
    for (const { id, kind, surface, name } of all) kinds.set(kind ?? surface!, [...(kinds.get(kind ?? surface!) ?? []), name ? `${id} «${name}»` : id]);
    return [...kinds].map(([kind, ids]) => `  ${ids.length} ${kind}: ${ids.slice(0, 8).join(", ")}${ids.length > 8 ? " …" : ""}`);
  });
  const shown = made ? roads.filter(({ id }) => made.has(id)) : roads;
  return [...shown.slice(0, most).map(({ id, said }) => `  ${id}: ${said}`), ...(shown.length > most ? [`  … ${shown.length - most} more roads`] : []), ...(shown.length < roads.length ? [`  ${roads.length - shown.length} roads as they were`] : []), ...rest];
}

// -------------------------------------------------------------- the picture

/** A window on the ground: its middle and corner in world pixels, and the picture's pixels to one. */
type View = { width: number; height: number; scale: number; west: number; north: number; metre: number };
function viewOf(at: Point, reach: number, width: number, height: number): View {
  const [x, y] = worldOf(at);
  // As much each way from the middle, whichever way the picture's broader.
  const scale = Math.min(width, height) / ((2 * reach) / metresPerWorld(at[0]));
  return { width, height, scale, west: x - width / 2 / scale, north: y - height / 2 / scale, metre: scale / metresPerWorld(at[0]) };
}
const pixel = ({ west, north, scale }: View, [x, y]: W): W => [(x - west) * scale, (y - north) * scale];

/** The ground in a view as the map draws it, with a project's plan and drawing on it. */
async function groundPicture(view: View, facts: DrawFacts, drawing: MapDrawing | undefined, site: string, dark: boolean): Promise<Buffer> {
  const tone = dark ? "dark" : "light";
  const large: View = { ...view, width: view.width * 2, height: view.height * 2, scale: view.scale * 2 };
  const [west, north, east, south] = [view.west, view.north, view.west + view.width / view.scale, view.north + view.height / view.scale];
  // The map's own zoom for as many pixels to a metre.
  const zoom = Math.log2(view.scale);
  const frame: PictureFrame = { box: [west, north, east, south], scale: large.scale, ratio: 2, width: large.width, height: large.height, zoom };
  const plan = { title: facts.title, status: facts.status, drawing, line: lineOf(facts), sections: facts.sections };
  const plans = laid(layings(plan));
  const store = new StreetStore(plans);
  const today: StreetMesh[] = [];
  for (const { x, y } of streetTilesIn({ west: west / 256, north: north / 256, east: east / 256, south: south / 256 })) {
    const content = await contentOf(site, x, y);
    store.take(tileKey(x, y), content);
    const mesh = readTile({ x, y }, content, plans).mesh();
    if (mesh) today.push(mesh);
  }
  const rgba = todayRgba(tone, Math.max(zoom, 17), new Float32Array(streetPaints.length * 4));
  const sheet = new SvgContext();
  paintStreets(sheet, today, frame, rgba, { zoom: zoom + closer });
  paintStreets(sheet, laidOver(plan, frame, store), frame, rgba, { zoom: zoom + closer });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${large.width}" height="${large.height}"><rect width="100%" height="100%" fill="${palettes[tone].land}"/>${await housesSvg(large, tone)}${sheet.content}</svg>`;
  return sharp(await sharp(Buffer.from(svg), { unlimited: true, limitInputPixels: false }).png().toBuffer()).resize(view.width, view.height, { kernel: "lanczos3" }).png().toBuffer();
}

/** The base map's houses in a view, for where there's room: quiet, under the streets. None where they can't be had. */
async function housesSvg(view: View, tone: "light" | "dark"): Promise<string> {
  const kept = join(cacheDir, "ground");
  const template = join(kept, "tiles.txt");
  try {
    mkdirSync(kept, { recursive: true });
    if (!existsSync(template) || Date.now() - statSync(template).mtimeMs > 7 * 86_400_000) {
      const { tiles } = (await (await fetch("https://tiles.openfreemap.org/planet", { signal: AbortSignal.timeout(6_000) })).json()) as { tiles: string[] };
      writeFileSync(template, tiles[0]);
    }
    const url = readFileSync(template, "utf8");
    const span = 256 / 2 ** groundZoom;
    const [east, south] = [view.west + view.width / view.scale, view.north + view.height / view.scale];
    const jobs: Promise<string>[] = [];
    for (let x = Math.floor(view.west / span); x * span < east; x++)
      for (let y = Math.floor(view.north / span); y * span < south; y++)
        jobs.push(
          (async () => {
            const file = join(kept, `${groundZoom}-${x}-${y}.pbf`);
            if (!existsSync(file)) {
              const response = await fetch(url.replace("{z}", String(groundZoom)).replace("{x}", String(x)).replace("{y}", String(y)), { signal: AbortSignal.timeout(8_000) });
              if (!response.ok) return "";
              writeFileSync(file, new Uint8Array(await response.arrayBuffer()));
            }
            const layer = readVectorTile(new Uint8Array(readFileSync(file)), new Set(["building"])).get("building");
            if (!layer) return "";
            const drawn = (part: readonly number[]) => {
              const points: W[] = [];
              for (let i = 0; i + 1 < part.length; i += 2) points.push(pixel(view, [(x + part[i] / layer.extent) * span, (y + part[i + 1] / layer.extent) * span]));
              return points.some((at) => inside(view, at)) ? `M${points.map(([px, py]) => `${px.toFixed(1)} ${py.toFixed(1)}`).join("L")}Z` : "";
            };
            // Each by itself: one over another leaves no hole in it.
            return layer.features.map((feature) => partsOf(layer, feature).map(drawn).join("")).filter(Boolean).map((d) => `<path d="${d}"/>`).join("");
          })(),
        );
    return `<g fill="${palettes[tone].building[0]}" stroke="${palettes[tone].buildingEdge}" stroke-width="1" fill-rule="evenodd">${(await Promise.all(jobs)).join("")}</g>`;
  } catch {
    return "";
  }
}

const path = (view: View, points: readonly W[], close = false) => points.map((at, i) => `${i ? "L" : "M"}${pixel(view, at).map((value) => value.toFixed(1)).join(" ")}`).join("") + (close ? "Z" : "");
const inside = ({ width, height }: View, [x, y]: W, pad = 0) => x >= pad && y >= pad && x <= width - pad && y <= height - pad;
const besideOf = (line: GroundLine, by: number): W[] => {
  const out = normals(line.points);
  return line.points.map(([x, y], i): W => [x + out[i].n[0] * by * line.perMetre * out[i].scale, y + out[i].n[1] * by * line.perMetre * out[i].scale]);
};
/** The drawing's edges alone, to see over a photo or a plan. */
function edgesSvg(view: View, drawing: MapDrawing | undefined, line: readonly Point[]): string {
  const colours = { roads: "#e8175d", areas: "#0b8f4d", lines: "#0b6bcb", things: "#7a3fd1" };
  const stroke = (d: string, colour: string, width = 1.6) => `<path d="${d}" fill="none" stroke="#fff" stroke-opacity="0.7" stroke-width="${width + 1.6}"/><path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}"/>`;
  return [
    ...(line.length > 1 ? [`<path d="${path(view, line.map(worldOf))}" fill="none" stroke="#e8175d" stroke-opacity="0.6" stroke-width="1.5" stroke-dasharray="10 6"/>`] : []),
    ...(drawing?.areas ?? []).map(({ ring }) => stroke(path(view, ring.map(worldOf), true), colours.areas)),
    ...(drawing?.roads ?? []).flatMap((road) => {
      const run = groundLine(distinct(road.line));
      return run.points.length < 2 ? [] : edgesOf(road.lanes).map((edge) => stroke(path(view, besideOf(run, edge)), colours.roads));
    }),
    ...(drawing?.lines ?? []).map(({ line }) => stroke(path(view, line.map(worldOf)), colours.lines, 2)),
    ...(drawing?.things ?? []).map(({ at }) => {
      const [x, y] = pixel(view, worldOf(at));
      return `<circle cx="${x}" cy="${y}" r="3" fill="${colours.things}" stroke="#fff"/>`;
    }),
  ].join("");
}

/** A grid in metres east and north of the picture's middle. */
function gridSvg(view: View, dark: boolean): { svg: string; step: number } {
  const step = [5, 10, 20, 50, 100, 200, 500, 1000, 2000].find((one) => one * view.metre >= 90) ?? 5000;
  const ink = dark ? "#9fb8d8" : "#0b3d91";
  const parts: string[] = [];
  const label = (x: number, y: number, value: string) => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="IBM Plex Sans" font-size="11" font-weight="600" fill="${ink}" stroke="${dark ? "#111" : "#fff"}" stroke-width="3" paint-order="stroke">${value}</text>`;
  for (const [axis, size] of [[0, view.width], [1, view.height]] as const) {
    const most = Math.floor(size / 2 / view.metre / step);
    for (let k = -most; k <= most; k++) {
      const at = size / 2 + k * step * view.metre;
      parts.push(axis ? `<path d="M0 ${at}H${view.width}" stroke="${ink}" stroke-opacity="${k ? 0.16 : 0.4}"/>` : `<path d="M${at} 0V${view.height}" stroke="${ink}" stroke-opacity="${k ? 0.16 : 0.4}"/>`);
      const value = axis ? -k * step : k * step;
      parts.push(axis ? label(3, at - 3, `N ${value}`) : label(at + 3, 12, `Ø ${value}`));
    }
  }
  return { svg: parts.join(""), step };
}
/** Words set where none covers another, those first kept. */
class Labels {
  private taken: [number, number, number, number][] = [];
  readonly out: string[] = [];
  constructor(private view: View) {}
  put([x, y]: W, value: string, colour: string, size = 11, must = false) {
    const wide = value.length * size * 0.56 + 6;
    for (const [dx, dy] of [[-wide / 2, 4], [8, 4], [-wide - 8, 4], [-wide / 2, -10], [-wide / 2, 18], [-wide / 2, 32], [-wide / 2, -24], [10, 32], [10, -24]]) {
      const box: [number, number, number, number] = [x + dx, y + dy - size, x + dx + wide, y + dy + 4];
      if (box[0] < 0 || box[1] < 0 || box[2] > this.view.width || box[3] > this.view.height || this.taken.some((one) => one[0] < box[2] && one[2] > box[0] && one[1] < box[3] && one[3] > box[1])) continue;
      this.taken.push(box);
      if (Math.abs(dy) > 12) this.out.push(`<path d="M${x} ${y}L${x} ${y + dy - 4}" stroke="${colour}" stroke-width="0.8"/>`);
      this.out.push(text(box[0] + 3, y + dy, value, size, colour));
      return true;
    }
    if (must) this.out.push(text(x - wide / 2, y + 4, value, size, colour));
    return must;
  }
}
/** Each element by its id, the project's line with its distances, today's streets by their names, and where the recipe's places came out. */
function labelsSvg(view: View, facts: DrawFacts, drawing: MapDrawing | undefined, streets: readonly StreetLine[], places: Resolved["places"], ways = false): string {
  const labels = new Labels(view);
  const parts: string[] = [];
  const line = lineOf(facts);
  if (line.length > 1) {
    const run = groundLine(distinct(line));
    parts.push(`<path d="${path(view, run.points)}" fill="none" stroke="#e8175d" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="10 6"/>`);
    const step = [10, 20, 50, 100, 200, 500, 1000].find((one) => one * view.metre >= 80) ?? 2000;
    for (let at = 0; at <= lengthOf(run); at += step) {
      const spot = placeAt(run, at);
      const here = pixel(view, spot.at);
      if (!inside(view, here)) continue;
      const [rx, ry] = rightOf(spot.dir);
      parts.push(`<path d="M${here[0] - rx * 6} ${here[1] - ry * 6}L${here[0] + rx * 6} ${here[1] + ry * 6}" stroke="#e8175d" stroke-width="2"/>`);
      labels.put([here[0] + rx * 12, here[1] + ry * 12], `${at} m`, "#e8175d", 10);
    }
  }
  /** Along a line, where the view has it. */
  const middleOf = (points: readonly Point[]): W | undefined => {
    const run = groundLine(distinct(points));
    const seen = Array.from({ length: 41 }, (_, i) => pixel(view, placeAt(run, (lengthOf(run) * i) / 40).at)).filter((at) => inside(view, at, 20));
    return seen[Math.floor(seen.length / 2)];
  };
  for (const { name, at } of places) {
    const here = pixel(view, worldOf(at));
    if (!inside(view, here)) continue;
    parts.push(`<path d="M${here[0] - 5} ${here[1]}h10M${here[0]} ${here[1] - 5}v10" stroke="#111" stroke-width="1.6"/>`);
    labels.put(here, `«${name}»`, "#111");
  }
  for (const { id, line } of drawing?.roads ?? []) {
    const at = middleOf(line);
    if (!at) continue;
    const ends = [line[0], line[line.length - 1]].map((point) => pixel(view, worldOf(point)));
    for (const end of ends) if (inside(view, end)) parts.push(`<circle cx="${end[0]}" cy="${end[1]}" r="2.6" fill="#fff" stroke="#8a1c43"/>`);
    labels.put(at, id, "#8a1c43");
  }
  for (const { id, ring, name } of drawing?.areas ?? []) {
    const own = ring.map((point) => pixel(view, worldOf(point)));
    const at: W = [own.reduce((sum, [x]) => sum + x, 0) / own.length, own.reduce((sum, [, y]) => sum + y, 0) / own.length];
    if (inside(view, at)) labels.put(at, name ? `${id} «${name}»` : id, "#0a6b3a");
  }
  // Several of a row by the name they share.
  const rows = (all: { id: string; at: W }[], colour: string, size: number) => {
    const stems = new Map<string, { id: string; at: W }[]>();
    for (const one of all) stems.set(one.id.replace(/-\d+$/, ""), [...(stems.get(one.id.replace(/-\d+$/, "")) ?? []), one]);
    for (const [stem, own] of stems)
      if (own.length < 4) for (const { id, at } of own) labels.put(at, id, colour, size);
      else labels.put(own[Math.floor(own.length / 2)].at, `${stem} ×${own.length}`, colour, size);
  };
  rows((drawing?.lines ?? []).flatMap(({ id, line }) => {
    const at = middleOf(line);
    return at ? [{ id, at }] : [];
  }), "#0b4f98", 10);
  if (view.metre > 5) rows((drawing?.things ?? []).map(({ id, at }) => ({ id, at: pixel(view, worldOf(at)) })).filter(({ at }) => inside(view, at)), "#5b2ca3", 9);
  if (ways)
    for (const { id, latlng } of streets) {
      const at = middleOf(latlng);
      if (at) labels.put(at, `w${id}`, "#111", 9);
    }
  const named = new Set<string>();
  for (const { tags, latlng, road } of [...streets].sort((a, b) => lengthOf(b) - lengthOf(a))) {
    if (!road || !tags.name || named.has(tags.name)) continue;
    const at = middleOf(latlng);
    if (at && labels.put(at, tags.name, "#5a6460", 11)) named.add(tags.name);
  }
  return parts.join("") + labels.out.join("");
}

/** An aerial photo of a view (Esri World Imagery): to look at, not to use; from further off where there's none as close. */
async function airPicture(view: View): Promise<{ picture: Buffer; coarser: number } | undefined> {
  const closest = Math.min(19, Math.ceil(Math.log2(view.scale)));
  for (let zoom = closest; zoom > closest - 5; zoom--) {
    const picture = await airAt(view, zoom);
    if (picture) return { picture, coarser: closest - zoom };
  }
  return undefined;
}
/** None where a part of it isn't to be had at a zoom. */
async function airAt(view: View, zoom: number): Promise<Buffer | undefined> {
  const size = 2 ** zoom;
  const [x0, y0, x1, y1] = [view.west, view.north, view.west + view.width / view.scale, view.north + view.height / view.scale].map((edge) => edge * size);
  const [tx, ty] = [Math.floor(x0 / 256), Math.floor(y0 / 256)];
  const jobs: Promise<OverlayOptions | undefined>[] = [];
  for (let x = tx; x * 256 < x1; x++)
    for (let y = ty; y * 256 < y1; y++)
      jobs.push(
        (async () => {
          const file = join(cacheDir, "aerial", `${zoom}-${x}-${y}.jpg`);
          if (!existsSync(file)) {
            const response = await fetch(`https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${x}?blankTile=false`, { signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
            if (!response?.ok) return undefined;
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, new Uint8Array(await response.arrayBuffer()));
          }
          return { input: file, left: (x - tx) * 256, top: (y - ty) * 256 };
        })(),
      );
  const got = (await Promise.all(jobs)).filter((one): one is OverlayOptions => Boolean(one));
  if (!got.length || got.length < jobs.length) return undefined;
  const [width, height] = [Math.ceil(x1 / 256) - tx, Math.ceil(y1 / 256) - ty].map((count) => count * 256);
  const whole = await sharp({ create: { width, height, channels: 3, background: "#888" } }).composite(got).png().toBuffer();
  return sharp(whole).extract({ left: Math.round(x0 - tx * 256), top: Math.round(y0 - ty * 256), width: Math.floor(x1 - x0), height: Math.floor(y1 - y0) }).resize(view.width, view.height, { fit: "fill" }).png().toBuffer();
}
/** What of a plan's page a view shows, in its pixels. */
function planCrop(view: View, plan: PlanOn, corners: readonly W[]): string {
  const [o, r, d] = [plan.corner, plan.right, plan.down].map((at) => pixel(view, worldOf(at)));
  const [a, b, c, e] = [(r[0] - o[0]) / plan.width, (d[0] - o[0]) / plan.height, (r[1] - o[1]) / plan.width, (d[1] - o[1]) / plan.height];
  const spots = corners.map(([x, y]) => [(e * (x - o[0]) - b * (y - o[1])) / (a * e - b * c), (a * (y - o[1]) - c * (x - o[0])) / (a * e - b * c)]);
  const [xs, ys] = [spots.map(([x]) => x), spots.map(([, y]) => y)];
  return [Math.max(0, Math.min(...xs)), Math.max(0, Math.min(...ys)), Math.min(plan.width, Math.max(...xs)), Math.min(plan.height, Math.max(...ys))].map(Math.round).join(",");
}
/** The part of a plan drawing a view shows, as it lies on the map. */
async function planPicture(view: View, plan: PlanOn): Promise<Buffer> {
  const [o, r, d] = [plan.corner, plan.right, plan.down].map((at) => pixel(view, worldOf(at)));
  // Its pixels to the picture's, and back for the part that's seen.
  const [a, b, c, e] = [(r[0] - o[0]) / plan.width, (d[0] - o[0]) / plan.height, (r[1] - o[1]) / plan.width, (d[1] - o[1]) / plan.height];
  const by = a * e - b * c;
  const corners = [[0, 0], [view.width, 0], [0, view.height], [view.width, view.height]].map(([x, y]): W => [(e * (x - o[0]) - b * (y - o[1])) / by, (a * (y - o[1]) - c * (x - o[0])) / by]);
  const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
  const [left, top] = [Math.max(0, Math.floor(Math.min(...xs))), Math.max(0, Math.floor(Math.min(...ys)))];
  const [width, height] = [Math.min(plan.width, Math.ceil(Math.max(...xs))) - left, Math.min(plan.height, Math.ceil(Math.max(...ys))) - top];
  const blank = sharp({ create: { width: view.width, height: view.height, channels: 3, background: "#ffffff" } });
  if (width < 2 || height < 2) return blank.png().toBuffer();
  // Shrunk or blown up first, so what's turned is about as large as it's shown.
  const zoom = Math.min(3, Math.sqrt(Math.abs(by)) * 1.4);
  const [w, h] = [Math.max(1, Math.round(width * zoom)), Math.max(1, Math.round(height * zoom))];
  const piece = await sharp(plan.png, { limitInputPixels: false }).extract({ left, top, width, height }).resize(w, h, { fit: "fill" }).removeAlpha().png().toBuffer();
  const [kx, ky] = [width / w, height / h];
  const turned = await sharp(piece).affine([[a * kx, b * ky], [c * kx, e * ky]], { background: "#ffffff" }).png().toBuffer({ resolveWithObject: true });
  const at = [[left, top], [left + width, top], [left, top + height], [left + width, top + height]].map(([x, y]): W => [o[0] + a * x + b * y, o[1] + c * x + e * y]);
  const [px, py] = [Math.round(Math.min(...at.map(([x]) => x))), Math.round(Math.min(...at.map(([, y]) => y)))];
  const [cutLeft, cutTop] = [Math.max(0, -px), Math.max(0, -py)];
  const [cw, ch] = [Math.min(turned.info.width - cutLeft, view.width - Math.max(0, px)), Math.min(turned.info.height - cutTop, view.height - Math.max(0, py))];
  if (cw < 1 || ch < 1) return blank.png().toBuffer();
  const shown = await sharp(turned.data).extract({ left: cutLeft, top: cutTop, width: cw, height: ch }).png().toBuffer();
  return blank.composite([{ input: shown, left: Math.max(0, px), top: Math.max(0, py) }]).png().toBuffer();
}

/** Today's ways in a view, for `gone` and for lines with no name. */
function waysListed(view: View, streets: readonly StreetLine[]): string {
  const middle: W = [view.width / 2, view.height / 2];
  const near = streets.flatMap((street) => {
    const seen = street.points.length > 1 ? Array.from({ length: 21 }, (_, i) => pixel(view, placeAt(street, (lengthOf(street) * i) / 20).at)).filter((at) => inside(view, at)) : [];
    return seen.length ? [{ street, off: Math.min(...seen.map(([x, y]) => Math.hypot(x - middle[0], y - middle[1]))) }] : [];
  }).sort((a, b) => a.off - b.off);
  const said = near.slice(0, 50).map(({ street: { id, tags, layer, tunnel, ...run }, off }) => `  w${id}: ${[tags.name ?? tags.ref, tags.highway ?? tags.railway, tags.footway ?? tags.service, `${Math.round(lengthOf(run))} m`, tunnel ? "in a tunnel" : layer > 0 ? "on a bridge" : "", `${Math.round(off / view.metre)} m from the middle`].filter(Boolean).join(" · ")}`);
  return [`Today's ways in the picture, nearest its middle first:`, ...said, ...(near.length > 50 ? [`  … ${near.length - 50} more: come closer (--reach)`] : [])].join("\n");
}

export type PictureOptions = { at?: Point; reach?: number; out?: string; dark?: boolean; /** Nothing but the ground. */ plain?: boolean; /** The grid, but no names. */ bare?: boolean; /** Today's ways by their ids, on it and in a list. */ ways?: boolean; beside?: ("air" | "map" | "plan")[]; /** Which of the recipe's plans, where there are more. */ plan?: string };
/** The picture: where it was put, and what it shows. */
export async function drawPicture(facts: DrawFacts, drawn: Pick<Drawn, "drawing" | "streets" | "plans" | "places" | "made">, site: string, { at, reach, out, dark = false, plain = false, bare = false, ways = false, beside = [], plan }: PictureOptions = {}): Promise<string> {
  const { drawing } = drawn;
  // All that was drawn just now, else all there is; where that's too much to see, where most of it is.
  const own = drawing && drawn.made.size ? { roads: drawing.roads.filter(({ id }) => drawn.made.has(id)), areas: drawing.areas?.filter(({ id }) => drawn.made.has(id)), lines: drawing.lines?.filter(({ id }) => drawn.made.has(id)), things: drawing.things?.filter(({ id }) => drawn.made.has(id)) } : drawing;
  let shown = own ? placesIn(own) : [];
  if (!shown.length) shown = facts.geometry;
  const box = (all: readonly Point[]) => [Math.min(...all.map(([lat]) => lat)), Math.min(...all.map(([, lng]) => lng)), Math.max(...all.map(([lat]) => lat)), Math.max(...all.map(([, lng]) => lng))];
  let [south, west, north, east] = box(shown);
  const half = () => Math.max((north - south) * 55_660, (east - west) * 55_660 * Math.cos((south * Math.PI) / 180)) * 1.08 + 12;
  let whole = "";
  if (!at && !reach && own && half() > 900) {
    [south, west, north, east] = box(busiest(own));
    whole = "; it's larger than can be seen at once, so this is where most of it meets: --at and --reach for the rest";
  }
  const middle = at ?? placeOf([(south + north) / 2, (west + east) / 2]);
  const far = reach ?? Math.max(30, Math.min(1500, half()));
  const [width, height] = beside.length ? [1000, 1000] : [1300, 1000];
  const view = viewOf(middle, far, width, height);
  const grid = gridSvg(view, dark);
  const over = (svg: string): OverlayOptions => ({ input: svgPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${svg}</svg>`), left: 0, top: 0 });
  const head = (value: string) => `<rect width="${value.length * 7.4 + 16}" height="22" y="${height - 22}" fill="#fff" fill-opacity="0.9"/>${text(8, height - 7, value, 12, "#111")}`;
  const first = sharp(await groundPicture(view, facts, drawing, site, dark)).composite(plain ? [] : [over(`${grid.svg}${bare ? "" : labelsSvg(view, facts, drawing, drawn.streets, drawn.places, ways)}`)]);
  const panels: Buffer[] = [await first.png().toBuffer()];
  const crops: string[] = [];
  const edges = edgesSvg(view, drawing, lineOf(facts));
  for (const what of beside) {
    let picture: Buffer | undefined;
    let said = "";
    if (what === "air") {
      const photo = await airPicture(view);
      [picture, said] = [photo?.picture, `Aerial photo (Esri): to look at, never a source${photo?.coarser ? `. None this close here: enlarged ${2 ** photo.coarser}×` : ""}`];
    }
    else if (what === "map") {
      const zoom = Math.min(18, Math.ceil(Math.log2(view.scale)));
      const scale = view.scale / 2 ** zoom;
      picture = await sharp(await baseMap({ zoom, scale: 1, left: Math.round(view.west * 2 ** zoom), top: Math.round(view.north * 2 ** zoom), width: Math.round(width / scale), height: Math.round(height / scale) })).resize(width, height, { fit: "fill" }).png().toBuffer();
      said = "Kartverket's map";
    } else {
      const name = plan ?? Object.keys(drawn.plans)[0];
      if (!name || !drawn.plans[name]) throw new Error(`--plan: the recipe has no plan drawing${name ? ` «${name}»` : ""} in "plans"`);
      [picture, said] = [await planPicture(view, drawn.plans[name]), `Plan drawing «${name}»`];
    }
    if (what === "plan") {
      const [corner, across, down] = [[0, 0], [width, 0], [0, height]];
      crops.push(planCrop(view, drawn.plans[plan ?? Object.keys(drawn.plans)[0]], [corner, across, down, [width, height]] as W[]));
    }
    if (!picture) throw new Error("The aerial photo couldn't be fetched");
    panels.push(await sharp(picture).composite([over(`${plain ? "" : grid.svg}${edges}${head(said)}`)]).png().toBuffer());
  }
  const file = out ?? join(cacheDir, "previews", `karttegning-${facts.id ?? "ny"}-${createHash("sha1").update(JSON.stringify([drawing, middle, far, dark, plain, bare, ways, beside, plan])).digest("hex").slice(0, 6)}.png`);
  mkdirSync(dirname(file), { recursive: true });
  await sharp({ create: { width: width * panels.length + 8 * (panels.length - 1), height, channels: 3, background: "#111" } })
    .composite(panels.map((input, i) => ({ input, left: i * (width + 8), top: 0 })))
    .png()
    .toFile(file);
  return `${file}  (round ${middle[0]}, ${middle[1]}, ${Math.round(far)} m each way, north up; the grid is metres east (Ø) and north (N) of there, a line each ${grid.step} m${whole})${ways ? `\n${waysListed(view, drawn.streets)}` : ""}${crops.length ? `\nThe same ground on the plan drawing, for spots in its own pixels: plan … --crop ${crops[0]}` : ""}`;
}
