/**
 * The map's camera: where it looks and how close, in the app's measures
 * (map-view.ts): world pixels at zoom 0, the world 256 wide, and the app's
 * zoom (MapLibre's plus one). North up, flat: no rotation, no pitch.
 */
export type Camera = {
  /** The middle of the view, in world pixels at zoom 0. */
  x: number;
  y: number;
  zoom: number;
  /** The view's size in CSS pixels. */
  width: number;
  height: number;
};

/** The view's top-left corner in world pixels at its zoom. */
export const cornerOf = (camera: Camera) => {
  const scale = 2 ** camera.zoom;
  return { left: camera.x * scale - camera.width / 2, top: camera.y * scale - camera.height / 2, scale };
};

/** Where a world point lies in the view, in CSS pixels from its top-left corner. */
export function screenOf(camera: Camera, x: number, y: number) {
  const { left, top, scale } = cornerOf(camera);
  return { x: x * scale - left, y: y * scale - top };
}

/** The world point under a point of the view. */
export function worldAt(camera: Camera, sx: number, sy: number) {
  const { left, top, scale } = cornerOf(camera);
  return { x: (sx + left) / scale, y: (sy + top) / scale };
}

/** A tile: MapLibre's zoom, column and row (512-pixel tiles, so a tile at z spans 256 / 2^z world pixels). */
export type TileKey = { z: number; x: number; y: number };
export const keyOf = ({ z, x, y }: TileKey) => `${z}/${x}/${y}`;

/**
 * The tiles a view needs at a tile zoom: those under it, and a margin
 * around it in CSS pixels (for labels anchored just out of sight).
 */
export function tilesFor(camera: Camera, z: number, margin = 0): TileKey[] {
  const { left, top, scale } = cornerOf(camera);
  const tileWorld = 256 / 2 ** z;
  const n = 2 ** z;
  const x0 = Math.max(0, Math.floor((left - margin) / scale / tileWorld));
  const x1 = Math.min(n - 1, Math.floor((left + camera.width + margin) / scale / tileWorld));
  const y0 = Math.max(0, Math.floor((top - margin) / scale / tileWorld));
  const y1 = Math.min(n - 1, Math.floor((top + camera.height + margin) / scale / tileWorld));
  const tiles: TileKey[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tiles.push({ z, x, y });
  // Nearest the middle first.
  const mx = (left + camera.width / 2) / scale / tileWorld;
  const my = (top + camera.height / 2) / scale / tileWorld;
  return tiles.sort((a, b) => Math.hypot(a.x + 0.5 - mx, a.y + 0.5 - my) - Math.hypot(b.x + 0.5 - mx, b.y + 0.5 - my));
}

/**
 * How a tile's own units map onto the view: CSS pixels per unit, and
 * where its corner lies.
 */
export function tileTransform(camera: Camera, tile: TileKey, extent: number) {
  const { left, top, scale } = cornerOf(camera);
  const tileWorld = 256 / 2 ** tile.z;
  const perUnit = (tileWorld * scale) / extent;
  return { perUnit, x: tile.x * tileWorld * scale - left, y: tile.y * tileWorld * scale - top, size: tileWorld * scale };
}

const maxLatitude = 85.0511287798;

/** A place in world pixels at zoom 0 (the world 256 wide), spherical Mercator. */
export function worldOfPoint(lat: number, lng: number): [x: number, y: number] {
  const s = Math.sin((Math.max(-maxLatitude, Math.min(maxLatitude, lat)) * Math.PI) / 180);
  return [((lng + 180) / 360) * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256];
}

/** The place at a point in world pixels at zoom 0. */
export function pointOfWorld(x: number, y: number): [lat: number, lng: number] {
  const n = Math.PI - (2 * Math.PI * y) / 256;
  return [(180 / Math.PI) * Math.atan(Math.sinh(n)), (x / 256) * 360 - 180];
}
