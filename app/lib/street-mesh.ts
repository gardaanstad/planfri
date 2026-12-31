/**
 * A mesh of streets (street-draw.ts's `MeshBuilder`) as it goes to the GPU,
 * in as few bytes as it can: a dense tile is some 60,000 corners, made off
 * the page, copied to the map's renderer and kept there, a dozen at a time.
 * Triangles take eight bytes a corner and mostly two an index; what's round,
 * a tree's crown, is a place and how far it reaches, twelve bytes, and gets
 * its shape as it's drawn, as fine as the zoom shows. Pure.
 */
import type { W } from "./street-line";

export type StreetMesh = {
  key: string;
  /** Where its places are measured from, in world pixels: its middle. */
  origin: W;
  /** Mesh units to a world pixel. */
  unit: number;
  /** Each corner's place and paint, as `packPlaces` writes them. */
  vertices: Uint8Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
  /** The indices each layer and phase draws, by `orderOf`, lowest first. */
  ranges: { order: number; first: number; count: number }[];
  /** What's round in it, by order as `ranges` are: `roundBytes` each. */
  rounds?: { bytes: Uint8Array<ArrayBuffer>; ranges: StreetMesh["ranges"] };
  /** What its outline is drawn in, where it isn't the accent: "#rrggbb". */
  outline?: string;
  /** Where it has an outline: the way each corner moves to draw that as broad on screen at every zoom, `spreadBytes` each: x and y in 127ths, then two to spare. None for the rest. */
  spread?: Int8Array<ArrayBuffer>;
  /** The mesh's extent in world pixels: west, north, east, south. */
  box: Box;
};
export type Box = [west: number, north: number, east: number, south: number];

/**
 * A corner: x and y from the mesh's origin in whole units (i16), its paint
 * (u8), then what's past the whole of x and of y in 256ths (u8 each), and a
 * byte to spare. With 64,000 units across it, a tile's corners lie where
 * they were to a twentieth of a millimetre.
 */
export const cornerBytes = 8;
/** A round: a corner's bytes, the spare one how it's turned in 256ths of a circle, then how far it reaches in units (f32), less than 0 for a crown, not quite round. */
export const roundBytes = 12;
/** An outline's corner's way out. */
export const spreadBytes = 4;
const halfUnits = 32_000;

/** Places from an origin, in a unit of their own, x and y in turn. */
export type Places = { at: ArrayLike<number>; count: number; origin: W; unit: number };
const extents = ({ at, count }: Places, box: Box) => {
  for (let i = 0; i < count * 2; i += 2) {
    if (at[i] < box[0]) box[0] = at[i];
    if (at[i] > box[2]) box[2] = at[i];
    if (at[i + 1] < box[1]) box[1] = at[i + 1];
    if (at[i + 1] > box[3]) box[3] = at[i + 1];
  }
};

/** Places written `stride` bytes apart, each with its paint, from the middle of them all. */
function written({ at, count }: Places, paints: ArrayLike<number>, stride: number, [x0, y0]: W, scale: number) {
  const bytes = new Uint8Array(count * stride);
  const shorts = new Int16Array(bytes.buffer);
  for (let i = 0; i < count; i++) {
    const x = (at[i * 2] - x0) * scale;
    const y = (at[i * 2 + 1] - y0) * scale;
    const left = Math.floor(x);
    const top = Math.floor(y);
    const byte = i * stride;
    shorts[byte / 2] = left;
    shorts[byte / 2 + 1] = top;
    bytes[byte + 4] = paints[i];
    bytes[byte + 5] = (x - left) * 256;
    bytes[byte + 6] = (y - top) * 256;
  }
  return bytes;
}

/** What's round, beside its places: how far each reaches, in the places' unit (less than 0 for a crown), and how it's turned, in radians. */
export type Rounds = Places & { paints: ArrayLike<number>; reaches: ArrayLike<number>; turns: ArrayLike<number> };

/** Corners, and rounds measured from the same origin in the same unit, packed: where the mesh lies, and their bytes. */
export function packPlaces(corners: Places & { paints: ArrayLike<number> }, rounds?: Rounds) {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  extents(corners, box);
  if (rounds?.count) extents(rounds, box);
  const { origin, unit } = corners;
  const [middleX, middleY] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const scale = halfUnits / Math.max((box[2] - box[0]) / 2, (box[3] - box[1]) / 2, 1e-9);
  const bytes = rounds?.count ? written(rounds, rounds.paints, roundBytes, [middleX, middleY], scale) : undefined;
  let most = 0;
  if (bytes) {
    const floats = new Float32Array(bytes.buffer);
    for (let i = 0; i < rounds!.count; i++) {
      const reach = rounds!.reaches[i];
      most = Math.max(most, Math.abs(reach));
      floats[(i * roundBytes) / 4 + 2] = reach * scale;
      bytes[i * roundBytes + 7] = Math.round((rounds!.turns[i] / (2 * Math.PI)) * 256) & 255;
    }
  }
  const places = {
    origin: [origin[0] + middleX / unit, origin[1] + middleY / unit] as W,
    unit: unit * scale,
    vertices: written(corners, corners.paints, cornerBytes, [middleX, middleY], scale),
    box: [origin[0] + (box[0] - most) / unit, origin[1] + (box[1] - most) / unit, origin[0] + (box[2] + most) / unit, origin[1] + (box[3] + most) / unit] as Box,
  };
  return { places, rounds: bytes };
}

/** A corner's place in world pixels and its paint, as packed. */
export function cornerOf({ origin, unit, vertices }: Pick<StreetMesh, "origin" | "unit" | "vertices">, index: number): { at: W; paint: number } {
  const byte = index * cornerBytes;
  const view = new DataView(vertices.buffer, vertices.byteOffset + byte, cornerBytes);
  const along = (axis: 0 | 1) => origin[axis] + (view.getInt16(axis * 2, true) + view.getUint8(5 + axis) / 256) / unit;
  return { at: [along(0), along(1)], paint: view.getUint8(4) };
}

/** The buffers a mesh is made of, to be handed over with it. */
export const buffersOf = ({ vertices, indices, rounds, spread }: StreetMesh): ArrayBuffer[] => [vertices.buffer, indices.buffer, ...(rounds ? [rounds.bytes.buffer] : []), ...(spread ? [spread.buffer] : [])];
