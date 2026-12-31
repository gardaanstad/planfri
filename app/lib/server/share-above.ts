/**
 * The place as it'll be, from above, for a drawn project's share image: the
 * page's own picture of it (components/street-picture-maker.ts) made here,
 * from the same streets and the same base map, as SVG and then pixels. It's
 * drawn once for each version of the project (`shareVersion`), and loaded
 * only for one with a map drawing.
 */
import "server-only";
import { promisify } from "node:util";
import { brotliDecompress } from "node:zlib";
import sharp from "sharp";
import { sourceTile } from "../../components/gl-map/source-tile";
import { tileGround } from "../../components/gl-map/vector/ground";
import { type PicturePlan, laidOver, near, paintPicture } from "../../components/street-picture-maker";
import { readPictureGround } from "../../components/street-picture-ground";
import type { Point, Project } from "../data";
import { type MapDrawing, busiest, hasElements, isRing, samePlace } from "../map-drawing/model";
import type { Box } from "../street-mesh";
import { extentOf } from "../street-geometry";
import { metresPerWorld, pointOf, worldOf } from "../street-line";
import { readStreets } from "../street-pack";
import { type PictureFrame, pictureFrame } from "../street-picture";
import { laid, layings } from "../street-replaced";
import { StreetStore, type StreetTileMesh, readTile } from "../street-store";
import { type StreetContent, groundKeyOf, streetTilesIn, tileKey } from "../street-tiles";
import { SvgContext } from "../svg-context";
import { readStreetTile } from "./streets";

const unzip = promisify(brotliDecompress);
/** Whoever else is waiting for the server is answered first. */
const others = () => new Promise<void>((resolve) => setImmediate(resolve));
/** How long the base map is waited for, in milliseconds: without it the streets show alone. */
const groundPatience = 4000;
/** As far as a place is shown each way where no view says, at most and at least, in metres. */
const [farthest, closest] = [140, 45];

/** What to show of a drawing: its first view, else where most of it is. */
function placeOf(drawing: MapDrawing): { at: Point; reach: number } {
  const view = drawing.views?.[0];
  if (view) return { at: view.at, reach: Math.min(view.reach, farthest * 1.5) };
  const [[south, west], [north, east]] = busiest(drawing);
  const at: Point = [(south + north) / 2, (west + east) / 2];
  const half = ((north - south) / 2) * 111_320;
  return { at, reach: Math.max(closest, Math.min(half, farthest)) };
}

/**
 * The picture, `width` by `height`, with the place's middle at `centre` and
 * `room` pixels each way from there for as far as it's shown; none where
 * the streets can't be had, or nothing's drawn.
 */
export function pictureAbove(project: Drawn, card: Card): Promise<Buffer | undefined> {
  // One at a time: each is some tenths of a second's work.
  const picture = turn.then(() => drawn(project, card));
  turn = picture.catch(() => {});
  return picture;
}
let turn: Promise<unknown> = Promise.resolve();
type Drawn = Pick<Project, "title" | "status" | "geometry" | "geometryType" | "crossSections" | "mapDrawing">;
type Card = { width: number; height: number; centre: readonly [x: number, y: number]; room: number };
async function drawn(project: Drawn, { width, height, centre, room }: Card): Promise<Buffer | undefined> {
  const { mapDrawing: drawing } = project;
  if (!hasElements(drawing)) return undefined;
  const { at, reach } = placeOf(drawing!);
  // Its middle's elsewhere than the picture's.
  const perPixel = reach / room / metresPerWorld(at[0]);
  const [x, y] = worldOf(at);
  const middle = pointOf([x + (width / 2 - centre[0]) * perPixel, y + (height / 2 - centre[1]) * perPixel]);
  const frame = pictureFrame({ at: middle, reach: (reach / room) * (Math.min(width, height) / 2) }, { width, height, ratio: 3 });
  const [west, north, east, south] = frame.box.map((edge) => edge / 256);
  const places = streetTilesIn({ west, north, east, south });
  const [contents, grounds] = await Promise.all([Promise.all(places.map(streetsOf)), Promise.all([...new Set(places.map(groundKeyOf))].map(groundOf))]);
  if (contents.some((content) => !content)) return undefined;

  const seen = grown(frame.box, margin / metresPerWorld(at[0]));
  const line = project.geometryType === "line" && project.geometry.length > 1 ? project.geometry : [];
  const plan: PicturePlan = { title: project.title, status: project.status, line, sections: project.crossSections ?? [], drawing: nearby(drawing!, seen) };
  const plans = laid(layings(plan));
  const store = new StreetStore(plans);
  const ground = new Map(grounds.flatMap((one) => (one ? [[one.key, one] as const] : [])));
  const osm: StreetTileMesh[] = [];
  for (const [i, place] of places.entries()) {
    const content = trimmed(near(contents[i]!, frame, middle[0]), seen);
    await others();
    store.take(tileKey(place.x, place.y), content);
    const tile = readTile(place, content, plans);
    await others();
    const mesh = tile.mesh(ground.get(groundKeyOf(place))?.round);
    if (mesh) osm.push(mesh);
  }
  await others();
  const over = laidOver(plan, frame, store);
  await others();
  const sheet = new SvgContext();
  paintPicture(sheet, frame, "light", { osm, over, grounds: [...ground.values()].map(({ drawn }) => drawn) });
  return rendered(sheet, frame, width, height);
}
/**
 * Only what's near the picture is laid out: a tile is over a kilometre
 * across, and an interchange's took the server a second in which it
 * answered no one else. A line keeps all between where it first comes near
 * and last leaves, so one street is still one.
 */
const margin = 90;
const grown = ([west, north, east, south]: Box, by: number): Box => [west - by, north - by, east + by, south + by];
function partNear(points: readonly Point[], [west, north, east, south]: Box): [from: number, to: number] | undefined {
  const places = points.map(worldOf);
  const touches = (i: number) => {
    const [[ax, ay], [bx, by]] = [places[i], places[i + 1]];
    return Math.min(ax, bx) < east && Math.max(ax, bx) > west && Math.min(ay, by) < south && Math.max(ay, by) > north;
  };
  let [first, last] = [-1, -1];
  for (let i = 0; i + 1 < places.length; i++)
    if (touches(i)) {
      if (first < 0) first = i;
      last = i + 1;
    }
  return first < 0 ? undefined : [first, last];
}
function trimmed({ ways, trees }: StreetContent, box: Box): StreetContent {
  return {
    ways: ways.flatMap((way) => {
      const points = way.line.flatMap((lat, i, all): Point[] => (i % 2 ? [] : [[lat, all[i + 1]]]));
      // A square, or an island in the street, is no line to cut short.
      const [first, last] = [points[0], points[points.length - 1]];
      const part = first && samePlace(first, last) ? undefined : partNear(points, box);
      return part ? [{ ...way, line: way.line.slice(part[0] * 2, part[1] * 2 + 2) }] : first && samePlace(first, last) ? [way] : [];
    }),
    trees,
  };
}
function nearby({ roads, areas, lines, things, ...drawing }: MapDrawing, box: Box): MapDrawing {
  const near = (points: readonly Point[]) => {
    const [west, north, east, south] = extentOf(points.map(worldOf));
    return west < box[2] && east > box[0] && north < box[3] && south > box[1];
  };
  return {
    ...drawing,
    roads: roads.flatMap((road) => {
      const part = isRing(road) ? (near(road.line) ? [0, road.line.length] : undefined) : partNear(road.line, box);
      return part ? [{ ...road, line: road.line.slice(part[0], part[1] + 1) }] : [];
    }),
    areas: areas?.filter(({ ring }) => near(ring)),
    lines: lines?.filter(({ line }) => near(line)),
    things: things?.filter(({ at }) => near([at])),
  };
}

/** Drawn at three times the size: the edges between its shapes are crisp, and smooth once it's made smaller. */
async function rendered(sheet: SvgContext, frame: PictureFrame, width: number, height: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}">${sheet.content}</svg>`;
  return sharp(Buffer.from(svg), { unlimited: true }).resize(width, height, { kernel: "lanczos3" }).jpeg({ quality: 90 }).toBuffer();
}

async function streetsOf({ x, y }: { x: number; y: number }): Promise<StreetContent | undefined> {
  const tile = await readStreetTile(x, y).catch(() => undefined);
  return tile && "packed" in tile ? readStreets(new Uint8Array(await unzip(tile.packed))) : tile;
}
async function groundOf(key: string) {
  const [z, x, y] = key.split("/").map(Number);
  try {
    const bytes = await sourceTile(z, x, y, AbortSignal.timeout(groundPatience));
    return { key, drawn: readPictureGround(x, y, bytes), round: tileGround(x, y, bytes) };
  } catch {
    return undefined;
  }
}
