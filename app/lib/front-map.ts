import type { Point, Status } from "./data";

/*
 * The front page's map in sight: a picture of southern and central Norway,
 * the same for everyone, taken of the map itself (`bun scripts/front-map.ts`,
 * light and dark, into `public/kartbilde/`), with the projects laid over it
 * as dots and clusters in the page. Nothing of the live map loads until
 * it's opened.
 */

/** The view the picture is taken at: the map's own `?kart=` (centre, zoom). */
export const frontMapView = { center: [60.85, 9.6] as Point, zoom: 6 };
/** The window it's taken in, in CSS pixels, and at what pixel ratio. */
export const frontMapWindow = { width: 720, height: 540, ratio: 2 };
/** The picture's size, in its pixels. */
export const frontMapSize = {
  width: frontMapWindow.width * frontMapWindow.ratio,
  height: frontMapWindow.height * frontMapWindow.ratio,
};
/** The map's credits, which the page shows over its picture. */
export const frontMapCredits = "OpenFreeMap © OpenMapTiles © OpenStreetMap";
/** Its files, light and dark. */
export const frontMapFiles = { light: "/kartbilde/lys.webp", dark: "/kartbilde/mork.webp" };

const mercatorY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The picture's pixels per mercator radian: the map's 256-pixel tiles at its zoom, at its ratio. */
const scale = ((256 * 2 ** frontMapView.zoom) / (2 * Math.PI)) * frontMapWindow.ratio;
const x0 = radians(frontMapView.center[1]) - frontMapSize.width / 2 / scale;
const y0 = mercatorY(frontMapView.center[0]) + frontMapSize.height / 2 / scale;

/** Where a point lies on the picture, in its pixels. */
export const frontMapPoint = ([lat, lng]: Point): Point => [
  (radians(lng) - x0) * scale,
  (y0 - mercatorY(lat)) * scale,
];

/** A project, or projects too close to tell apart, on the picture. */
export type FrontMapMark = {
  x: number;
  y: number;
  count: number;
  /** A single project's status; a cluster has none. */
  status?: Status;
};

/** How near two marks may stand before they're one, in the picture's pixels. */
const reach = 90;

/**
 * The projects' places on the picture, those within `reach` of one another
 * drawn as one cluster with how many, as the live map's are; what lies
 * outside the picture left out.
 */
export function frontMapMarks(projects: { center: Point; status: Status }[]): FrontMapMark[] {
  const marks: (FrontMapMark & { sx: number; sy: number })[] = [];
  for (const project of projects) {
    const [x, y] = frontMapPoint(project.center);
    if (x < 0 || y < 0 || x > frontMapSize.width || y > frontMapSize.height) continue;
    const near = marks.find((mark) => Math.hypot(mark.x - x, mark.y - y) < reach);
    if (near) {
      near.count++;
      near.sx += x;
      near.sy += y;
      near.x = near.sx / near.count;
      near.y = near.sy / near.count;
      delete near.status;
    } else marks.push({ x, y, sx: x, sy: y, count: 1, status: project.status });
  }
  return marks.map(({ x, y, count, status }) => ({
    x: Math.round(x),
    y: Math.round(y),
    count,
    ...(status && { status }),
  }));
}
