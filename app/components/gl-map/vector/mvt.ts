/**
 * Vector tiles read (Mapbox's format, version 2): a layer's features, their
 * properties and their geometry as flat lists of numbers. A tile's roads are
 * drawn by a dozen of the style's layers and lines alone are thousands of
 * points, so each feature is read once and its points come without an
 * object each.
 */

/** A part of a feature's geometry (a line, a ring closed on its first point, a point): x and y in turn. */
export type Part = number[];

export type SourceFeature = {
  /** 1 a point, 2 a line, 3 a polygon. */
  type: 1 | 2 | 3;
  id: number | undefined;
  properties: Record<string, unknown>;
  /** Where its geometry lies in the tile's bytes (`partsOf`); below 0, it has none. */
  geometry: number;
  /** Its geometry itself, where it isn't the tile's own (norway.ts). */
  parts?: Part[];
};
export type SourceLayer = { extent: number; bytes: Uint8Array; features: SourceFeature[] };

/** Where reading has come to. */
type Cursor = { bytes: Uint8Array; at: number };

function varint(cursor: Cursor) {
  const { bytes } = cursor;
  let byte = bytes[cursor.at++];
  if (byte < 0x80) return byte;
  let value = byte & 0x7f;
  // By multiplying, not shifting: an id may be past 32 bits.
  let scale = 0x80;
  do {
    byte = bytes[cursor.at++];
    value += (byte & 0x7f) * scale;
    scale *= 0x80;
  } while (byte >= 0x80);
  return value;
}

/** Past a field not read, by its wire type. */
function skip(cursor: Cursor, tag: number) {
  const wire = tag & 7;
  if (wire === 0) varint(cursor);
  else if (wire === 1) cursor.at += 8;
  else if (wire === 2) {
    const length = varint(cursor);
    cursor.at += length;
  } else if (wire === 5) cursor.at += 4;
  else throw new Error(`vector tile: wire type ${wire}`);
}

const utf8 = new TextDecoder();
const text = (bytes: Uint8Array, at: number, end: number) => utf8.decode(bytes.subarray(at, end));

function readValue(cursor: Cursor, end: number): unknown {
  const { bytes } = cursor;
  let value: unknown = null;
  while (cursor.at < end) {
    const tag = varint(cursor);
    if (tag === 10) {
      const length = varint(cursor);
      value = text(bytes, cursor.at, cursor.at + length);
      cursor.at += length;
    } else if (tag === 21 || tag === 25) {
      const view = new DataView(bytes.buffer, bytes.byteOffset);
      value = tag === 21 ? view.getFloat32(cursor.at, true) : view.getFloat64(cursor.at, true);
      cursor.at += tag === 21 ? 4 : 8;
    } else if (tag === 32 || tag === 40) value = varint64(cursor);
    else if (tag === 48) {
      const v = varint(cursor);
      value = v % 2 ? -(v + 1) / 2 : v / 2;
    } else if (tag === 56) value = Boolean(varint(cursor));
    else skip(cursor, tag);
  }
  return value;
}

/** A signed 64-bit varint: a negative one takes all ten bytes, its high bits set. */
function varint64(cursor: Cursor) {
  const value = varint(cursor);
  return value > Number.MAX_SAFE_INTEGER ? value - 2 ** 64 : value;
}

/** An object of properties with nothing inherited, made as a class's so reading one stays quick. */
const Properties = function () {} as unknown as new () => Record<string, unknown>;
Properties.prototype = Object.create(null);

function readLayer(bytes: Uint8Array, at: number, end: number): { name: string; layer: SourceLayer } {
  const cursor: Cursor = { bytes, at };
  let name = "";
  const layer: SourceLayer = { extent: 4096, bytes, features: [] };
  const keys: string[] = [];
  const values: unknown[] = [];
  const found: number[] = [];
  while (cursor.at < end) {
    const tag = varint(cursor);
    if (tag === 10 || tag === 26 || tag === 34 || tag === 18) {
      const length = varint(cursor);
      const from = cursor.at;
      if (tag === 10) name = text(bytes, from, from + length);
      else if (tag === 26) keys.push(text(bytes, from, from + length));
      else if (tag === 34) values.push(readValue(cursor, from + length));
      else found.push(from, from + length);
      cursor.at = from + length;
    } else if (tag === 40) layer.extent = varint(cursor);
    else skip(cursor, tag);
  }
  // The features once every key and value is in: they may come after them.
  for (let i = 0; i < found.length; i += 2) {
    cursor.at = found[i];
    const feature: SourceFeature = { type: 1, id: undefined, properties: new Properties(), geometry: -1 };
    let kind = 0;
    while (cursor.at < found[i + 1]) {
      const tag = varint(cursor);
      if (tag === 8) feature.id = varint(cursor);
      else if (tag === 18) {
        const tagsEnd = varint(cursor) + cursor.at;
        while (cursor.at < tagsEnd) {
          const key = keys[varint(cursor)];
          feature.properties[key] = values[varint(cursor)];
        }
      } else if (tag === 24) kind = varint(cursor);
      else if (tag === 34) {
        feature.geometry = cursor.at;
        skip(cursor, tag);
      } else skip(cursor, tag);
    }
    // One of no known kind, or with no geometry, draws nothing.
    if (kind < 1 || kind > 3 || feature.geometry < 0) continue;
    feature.type = kind as SourceFeature["type"];
    layer.features.push(feature);
  }
  return { name, layer };
}

/** A tile's layers by name, those `wanted`. */
export function readVectorTile(bytes: Uint8Array, wanted: ReadonlySet<string>) {
  const cursor: Cursor = { bytes, at: 0 };
  const layers = new Map<string, SourceLayer>();
  while (cursor.at < bytes.length) {
    const tag = varint(cursor);
    if (tag !== 26) {
      skip(cursor, tag);
      continue;
    }
    const end = varint(cursor) + cursor.at;
    // Its name comes first, as every encoder writes it; read only where it's wanted.
    const from = cursor.at;
    let known = true;
    if (bytes[from] === 10) {
      cursor.at = from + 1;
      const length = varint(cursor);
      known = wanted.has(text(bytes, cursor.at, cursor.at + length));
    }
    if (known) {
      const { name, layer } = readLayer(bytes, from, end);
      if (wanted.has(name)) layers.set(name, layer);
    }
    cursor.at = end;
  }
  return layers;
}

/** A feature's geometry, its points as the tile has them. */
export function partsOf(layer: SourceLayer, feature: SourceFeature): Part[] {
  if (feature.parts) return feature.parts;
  const cursor: Cursor = { bytes: layer.bytes, at: feature.geometry };
  const end = varint(cursor) + cursor.at;
  const parts: Part[] = [];
  let part: Part | null = null;
  let x = 0;
  let y = 0;
  while (cursor.at < end) {
    const command = varint(cursor);
    const kind = command & 7;
    if (kind === 7) {
      if (part) part.push(part[0], part[1]);
      continue;
    }
    for (let left = command >> 3; left > 0; left--) {
      const dx = varint(cursor);
      const dy = varint(cursor);
      x += (dx >>> 1) ^ -(dx & 1);
      y += (dy >>> 1) ^ -(dy & 1);
      if (kind === 1) parts.push((part = [x, y]));
      else if (part) part.push(x, y);
    }
  }
  return parts;
}
