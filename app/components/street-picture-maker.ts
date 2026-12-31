/**
 * Pictures of planned places from above (street-picture.tsx): today's
 * streets, or those with a project's plan in them, laid out and drawn as
 * the map draws them, from the same tiles by the same code (street-store.ts,
 * street-plan.ts, map-drawing/), on the base map's own ground and houses.
 * In a worker (street-picture-worker.ts), drawing and all: a city's block
 * takes some tenths of a second. Where none's to be had, on the page.
 */
import type { Point, Status } from "../lib/data";
import { statuses } from "../lib/data";
import { drawnLine } from "../lib/map-drawing/lines";
import type { MapDrawing } from "../lib/map-drawing/model";
import { sharedGround } from "../lib/map-drawing/over-sections";
import { elementsMesh } from "../lib/map-drawing/shapes";
import type { CrossSection } from "../lib/street";
import { extentOf } from "../lib/street-geometry";
import { type W, distinct, groundLine, metresPerWorld, nearest, worldOf } from "../lib/street-line";
import { type StreetTone, orderOf, streetPaints } from "../lib/street-look";
import type { StreetMesh } from "../lib/street-mesh";
import { readStreets } from "../lib/street-pack";
import { type PictureFrame, type PictureName, paintStreets, pictureFrame, pictureNames } from "../lib/street-picture";
import { planCrossings, planMesh } from "../lib/street-plan";
import { laid, layings } from "../lib/street-replaced";
import { StreetStore, type StreetTileMesh, readTile } from "../lib/street-store";
import { type StreetContent, groundKeyOf, groundZoom, packedTileUrl, reachOf, streetTilesIn, tileKey, treeReach } from "../lib/street-tiles";
import { NoTile, sourceTile } from "./gl-map/source-tile";
import { type TileGround, tileGround } from "./gl-map/vector/ground";
import { palettes } from "./map-palette";
import { versionRead } from "./street-maker";
import { type PictureGround, paintGround, readPictureGround } from "./street-picture-ground";
import { deepens, todayRgba } from "./street-palette";

/** What of a project lies on the ground. */
export type PicturePlan = { title: string; status?: Status; line: Point[]; sections: CrossSection[]; drawing?: MapDrawing };
export type PictureAsk = {
  view: { at: Point; reach: number };
  /** In CSS pixels, and how many of the picture's own to one. */
  size: { width: number; height: number; ratio: number };
  tone: StreetTone;
  /** As planned; today's streets alone without. */
  plan?: PicturePlan;
  /** Whether there's a base map to lie on. */
  ground: boolean;
};
/** Its pixels, not a bitmap: WebKit now and then has one worker's next picture show in the last one's bitmap, though it's handed over. */
export type Picture = { image: ImageData; names: PictureName[] };

type Canvas = HTMLCanvasElement | OffscreenCanvas;
type Read = { content: StreetContent };
type Ground = { drawn: PictureGround; round: TileGround };

/** How long before a tile that couldn't be had is asked for again, in milliseconds; then there's no picture. */
const again = [1500, 5000];
/** How long the ground is waited for: without it the streets show alone. */
const groundPatience = 8000;
/** Tiles read, and laid out, kept for the next picture: the other side, another place near by. */
const [tilesKept, groundsKept, meshesKept] = [24, 6, 48];

const tiles = new Map<string, Promise<Read>>();
const grounds = new Map<string, Promise<Ground | null>>();
const meshes = new Map<string, StreetTileMesh | undefined>();
/** Something made once for each key, the last few kept; what failed is forgotten. */
function kept<T>(map: Map<string, Promise<T>>, key: string, most: number, make: () => Promise<T>) {
  const made = map.get(key) ?? make();
  map.delete(key);
  map.set(key, made);
  made.catch(() => map.delete(key));
  if (map.size > most) map.delete(map.keys().next().value!);
  return made;
}

async function readStreetsAt(x: number, y: number): Promise<Read> {
  for (const wait of [...again, null]) {
    const response = await fetch(packedTileUrl(x, y)).catch(() => null);
    if (response?.ok) return { content: readStreets(new Uint8Array(await response.arrayBuffer())) };
    // Outside Norway: nothing there.
    if (response?.status === 400) return { content: { ways: [], trees: [] } };
    if (wait !== null) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  throw new Error(`Street tile ${x}/${y}`);
}
async function readGroundAt(x: number, y: number): Promise<Ground | null> {
  await versionRead();
  try {
    const bytes = await sourceTile(groundZoom, x, y, AbortSignal.timeout(groundPatience));
    return { drawn: readPictureGround(x, y, bytes), round: tileGround(x, y, bytes) };
  } catch (error) {
    if (error instanceof NoTile) return null;
    throw error;
  }
}

/** How much finer than the map at its zoom a picture is drawn: it stands still, to be looked at. */
export const closer = 0.75;

/** The plans asked about, by a short name each: their meshes are kept by it. */
const plansKnown = new Map<string, string>();
const planKey = (plan: PicturePlan) => {
  const key = JSON.stringify(plan);
  if (!plansKnown.has(key)) plansKnown.set(key, `plan ${plansKnown.size}`);
  return plansKnown.get(key)!;
};

/** Whether something lies in a picture, or so far off it at most (world pixels). */
const meets = ({ box }: PictureFrame, [west, north, east, south]: readonly number[], by = 0) => west - by < box[2] && east + by > box[0] && north - by < box[3] && south + by > box[1];
/** How far off what's seen houses and lawns still matter to its streets, in metres. */
const roundReach = 60;
/** What of a tile bears on what's seen: each way as far off as a tile knows of it past its own edge (`reachOf`), whole, and the trees that stand there. */
export function near({ ways, trees }: StreetContent, frame: PictureFrame, lat: number): StreetContent {
  const perMetre = 1 / metresPerWorld(lat);
  const placesIn = (line: readonly number[]) => line.flatMap((degrees, i): W[] => (i % 2 ? [] : [worldOf([degrees, line[i + 1]])]));
  return {
    ways: ways.filter(({ tags, line }) => meets(frame, extentOf(placesIn(line)), reachOf(tags) * perMetre)),
    trees: trees.filter((_, i) => {
      const [x, y] = worldOf([trees[i - (i % 2)], trees[i - (i % 2) + 1]]);
      return meets(frame, [x, y, x, y], treeReach * perMetre);
    }),
  };
}

/** Where a project's plan lies over the tiles: its sections laid along its line, but where something's drawn, and what's drawn on them. */
export function laidOver({ status, line, sections, drawing }: PicturePlan, frame: PictureFrame, store: StreetStore): StreetMesh[] {
  const { stretches, roads, onTop, paved } = sharedGround(line, sections, drawing);
  const near = stretches.filter(({ line }) => meets(frame, extentOf(line.map(worldOf)), 60 / metresPerWorld(line[0][0])));
  if (near.length) for (const [i, road] of roads.entries()) {
    const drawn = road.kind === "path" ? undefined : drawnLine(road, -1 - i, status);
    if (drawn) store.net.add(drawn);
  }
  const outline = status && statuses[status].color;
  const laid = near.flatMap(({ layout, line, before, after, heads, taken }, i) => planMesh(`stretch ${i}`, { layout, line, before, after, heads }, { crossed: planCrossings(line, layout, store.net), taken }) ?? []);
  const top = onTop.filter(({ box }) => meets(frame, box));
  return [...laid.map((mesh) => (outline ? { ...mesh, outline } : mesh)), ...(top.length ? [elementsMesh("on top", top, paved)] : []).flatMap((mesh) => mesh ?? [])];
}

/** A picture drawn, on a canvas lent for it, and the names that go on it. Fails where the streets can't be had. */
export async function drawPicture({ view, size, tone, plan, ground }: PictureAsk, canvas: Canvas): Promise<Picture> {
  const frame = pictureFrame(view, size);
  const [west, north, east, south] = frame.box.map((edge) => edge / 256);
  const places = streetTilesIn({ west, north, east, south });
  const [read, round] = await Promise.all([
    Promise.all(places.map(({ x, y }) => kept(tiles, tileKey(x, y), tilesKept, () => readStreetsAt(x, y)))),
    Promise.all(
      [...new Set(ground ? places.map(groundKeyOf) : [])].map((key) => {
        const [, x, y] = key.split("/").map(Number);
        return kept(grounds, key, groundsKept, () => readGroundAt(x, y)).then((ground) => [key, ground] as const, () => [key, null] as const);
      }),
    ),
  ]);

  const plans = plan ? laid(layings(plan)) : [];
  const store = new StreetStore(plans);
  const grounded = new Map(round);
  const own = plan ? planKey(plan) : "today";
  // A tile holds several blocks: what's far enough off what's seen to make no difference there isn't laid out.
  const seen = frame.box.map((edge) => edge.toPrecision(12)).join();
  const osm = places.flatMap(({ x, y }, i) => {
    const key = tileKey(x, y);
    const content = near(read[i].content, frame, view.at[0]);
    if (plan?.sections.length) store.take(key, content);
    const under = grounded.get(groundKeyOf({ x, y }))?.round;
    const round = under && { walls: under.walls.filter(({ box }) => meets(frame, box, roundReach / metresPerWorld(view.at[0]))), lawns: under.lawns.filter(({ box }) => meets(frame, box, roundReach / metresPerWorld(view.at[0]))) };
    const tile = plan && readTile({ x, y }, content, plans);
    // Most tiles a plan does nothing to: as they are today.
    const name = `${tile?.planned ? own : "today"} ${under ? "" : "bare "}${key} ${seen}`;
    if (!meshes.has(name)) meshes.set(name, (tile ?? readTile({ x, y }, content)).mesh(round));
    if (meshes.size > meshesKept) meshes.delete(meshes.keys().next().value!);
    return meshes.get(name) ?? [];
  });
  const over = plan ? laidOver(plan, frame, store) : [];

  if (canvas.width !== frame.width) canvas.width = frame.width;
  if (canvas.height !== frame.height) canvas.height = frame.height;
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) throw new Error("No canvas");
  paintPicture(context, frame, tone, { osm, over, grounds: [...grounded.values()].flatMap((ground) => ground?.drawn ?? []) });

  return { image: context.getImageData(0, 0, frame.width, frame.height), names: pictureNames(named(read, osm), plan?.drawing ? drawnNames(plan.drawing) : [], frame) };
}
/** What a picture's drawn on: a canvas, or what writes the same as SVG (svg-context.ts). */
type Context = Parameters<typeof paintGround>[0] & Pick<CanvasRenderingContext2D, "fillRect">;
/** All of it from the ground up: the base map's land, today's streets and the plan's as they lie over each other, and its houses between. */
export function paintPicture(context: Context, frame: PictureFrame, tone: StreetTone, { osm, over, grounds: grass }: { osm: readonly StreetTileMesh[]; over: readonly StreetMesh[]; grounds: readonly PictureGround[] }) {
  context.fillStyle = palettes[tone].land;
  context.fillRect(0, 0, frame.width, frame.height);
  // As deep as the map's asphalt gets, however far off: the lanes are what it's for.
  const rgba = todayRgba(tone, Math.max(frame.zoom, deepens.to), new Float32Array(streetPaints.length * 4));
  const zoom = frame.zoom + closer;
  const houses = orderOf(0, "kerb");
  paintGround(context, grass, frame, tone, "land");
  paintStreets(context, osm, frame, rgba, { zoom, drawn: (order) => order < 0 });
  paintStreets(context, over, frame, rgba, { zoom, drawn: (order) => order < 0 });
  paintGround(context, grass, frame, tone, "water");
  paintStreets(context, osm, frame, rgba, { zoom, drawn: (order) => order >= 0 && order < houses });
  paintGround(context, grass, frame, tone, "built", new Set(osm.flatMap(({ razed }) => razed?.houses.flatMap((rings) => rings.map(([at]) => String(at))) ?? [])));
  paintStreets(context, osm, frame, rgba, { zoom, drawn: (order) => order >= houses });
  paintStreets(context, over, frame, rgba, { zoom, drawn: (order) => order >= 0 });
}
/** The streets' names with where they run, but for those a plan has done away with there. */
function named(read: readonly Read[], meshes: readonly StreetTileMesh[]) {
  const gone = meshes.flatMap(({ unnamed = [] }) => unnamed.map(({ name, line }) => ({ name, line: { points: line, at: line.map((_, i) => i), perMetre: 1 } })));
  const seen = new Set<number>();
  return read.flatMap(({ content }) =>
    content.ways.flatMap(({ id, tags, line }) => {
      if (seen.has(id) || !tags.name || !tags.highway || /^(footway|cycleway|path|steps|service)$/.test(tags.highway) || tags.tunnel) return [];
      seen.add(id);
      const points = groundLine(distinct(line.flatMap((degrees, i): Point[] => (i % 2 ? [] : [[degrees, line[i + 1]]])))).points;
      const near = 6 / metresPerWorld(line[0]);
      const away = gone.some((one) => one.name === tags.name && points.every((point) => nearest(one.line, point).distance < near));
      return away ? [] : [{ name: tags.name, points }];
    }),
  );
}
/** What's drawn with a name of its own: squares and lawns, in their middle. */
const drawnNames = ({ areas = [] }: MapDrawing) =>
  areas.flatMap(({ name, ring }) => {
    if (!name) return [];
    const [west, north, east, south] = extentOf(ring.map(worldOf));
    return [{ name, at: [(west + east) / 2, (north + south) / 2] as W }];
  });
