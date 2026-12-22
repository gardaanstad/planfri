/**
 * A tile of streets (street-tiles.ts) in few bytes, as the file of all of
 * Norway's holds them (street-pack-file.ts) and `/api/gater` serves them:
 * half of what the same takes as JSON, both compressed. Ways with the same
 * tags share them, points are steps from the one before, and what's alike
 * lies together, so Brotli finds it.
 *
 * Varints throughout: the strings; each set of tags as pairs of them; then
 * the ways, a list at a time (ids, tags, how many points, how far each is
 * from the last), and the trees. Places are whole millionths of a degree.
 * Bump `packVersion` when any of it changes.
 */
import type { StreetContent, StreetWay } from "./street-tiles";

export const packVersion = 1;

const million = 1e6;

class Writer {
  private bytes = new Uint8Array(4096);
  private length = 0;
  private room(count: number) {
    if (this.length + count <= this.bytes.length) return;
    const next = new Uint8Array(Math.max(this.bytes.length * 2, this.length + count));
    next.set(this.bytes);
    this.bytes = next;
  }
  /** A whole number from 0, up to 2^53. */
  count(value: number) {
    this.room(8);
    while (value >= 128) {
      this.bytes[this.length++] = (value % 128) | 128;
      value = Math.floor(value / 128);
    }
    this.bytes[this.length++] = value;
  }
  /** A whole number either side of 0. */
  step(value: number) {
    this.count(value < 0 ? -value * 2 - 1 : value * 2);
  }
  text(value: string) {
    const bytes = new TextEncoder().encode(value);
    this.count(bytes.length);
    this.room(bytes.length);
    this.bytes.set(bytes, this.length);
    this.length += bytes.length;
  }
  done() {
    return this.bytes.slice(0, this.length);
  }
}

/** A tile's streets, packed. Ways are kept in the order of their ids. */
export function packStreets({ ways, trees }: StreetContent): Uint8Array {
  const out = new Writer();
  out.count(packVersion);
  const sorted = [...ways].sort((a, b) => a.id - b.id);

  const strings = new Map<string, number>();
  const numberOf = (text: string) => {
    let number = strings.get(text);
    if (number === undefined) strings.set(text, (number = strings.size));
    return number;
  };
  const sets = new Map<string, { number: number; pairs: number[] }>();
  const setOf = sorted.map(({ tags }) => {
    const pairs = Object.entries(tags).sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([key, value]) => [numberOf(key), numberOf(value)]);
    const key = pairs.join();
    let known = sets.get(key);
    if (!known) sets.set(key, (known = { number: sets.size, pairs }));
    return known.number;
  });
  out.count(strings.size);
  for (const text of strings.keys()) out.text(text);
  out.count(sets.size);
  for (const { pairs } of sets.values()) {
    out.count(pairs.length / 2);
    for (const number of pairs) out.count(number);
  }

  out.count(sorted.length);
  let id = 0;
  for (const way of sorted) {
    out.count(way.id - id);
    id = way.id;
  }
  for (const number of setOf) out.count(number);
  for (const { line } of sorted) out.count(line.length / 2);
  const whole = sorted.map(({ line }) => line.map((degrees) => Math.round(degrees * million)));
  for (const axis of [0, 1]) {
    let before = 0;
    for (const line of whole)
      for (let i = axis; i < line.length; i += 2) {
        out.step(line[i] - before);
        before = line[i];
      }
  }

  // Trees by where they stand, one near the last.
  const stands = Array.from({ length: trees.length / 2 }, (_, i) => [Math.round(trees[i * 2] * million), Math.round(trees[i * 2 + 1] * million)]);
  out.count(stands.length);
  for (const axis of [0, 1]) {
    let before = 0;
    for (const stand of stands) {
      out.step(stand[axis] - before);
      before = stand[axis];
    }
  }
  return out.done();
}

/** A tile as it came: packed, or as JSON where the server reads OpenStreetMap itself. */
export const readStreets = (bytes: Uint8Array): StreetContent => (bytes[0] === openBrace ? (JSON.parse(new TextDecoder().decode(bytes)) as StreetContent) : unpackStreets(bytes));
const openBrace = 0x7b;

/** A tile unpacked. Ways with the same tags hold the same object: don't write to one. */
export function unpackStreets(bytes: Uint8Array): StreetContent {
  let at = 0;
  const count = () => {
    let value = bytes[at++];
    if (value < 128) return value;
    value &= 127;
    for (let scale = 128; ; scale *= 128) {
      const byte = bytes[at++];
      value += (byte & 127) * scale;
      if (byte < 128) return value;
      if (at > bytes.length) throw new Error("A street tile cut short");
    }
  };
  const step = () => {
    const value = count();
    return value % 2 ? -(value + 1) / 2 : value / 2;
  };
  if (count() !== packVersion) throw new Error("A street tile of another version");
  const decoder = new TextDecoder();
  const strings = Array.from({ length: count() }, () => {
    const length = count();
    return decoder.decode(bytes.subarray(at, (at += length)));
  });
  const sets = Array.from({ length: count() }, () => {
    const tags: Record<string, string> = {};
    for (let pairs = count(); pairs > 0; pairs--) {
      const key = strings[count()];
      tags[key] = strings[count()];
    }
    return tags;
  });
  const ways: StreetWay[] = Array.from({ length: count() }, () => ({ id: 0, tags: {}, line: [] }));
  let id = 0;
  for (const way of ways) way.id = id += count();
  for (const way of ways) way.tags = sets[count()];
  for (const way of ways) way.line = new Array<number>(count() * 2);
  for (const axis of [0, 1]) {
    let place = 0;
    for (const { line } of ways) for (let i = axis; i < line.length; i += 2) line[i] = (place += step()) / million;
  }
  const trees = new Array<number>(count() * 2);
  for (const axis of [0, 1]) {
    let place = 0;
    for (let i = axis; i < trees.length; i += 2) trees[i] = (place += step()) / million;
  }
  return { ways, trees };
}
