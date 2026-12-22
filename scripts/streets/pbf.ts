/**
 * OpenStreetMap's extract of Norway (Geofabrik's .osm.pbf, some 1.4 GB),
 * read for its streets alone, without a tool to install: a file of zipped
 * blocks, nodes first and then ways, each kind by its id. Two readings: the
 * ways wanted with the numbers of their nodes, then where those nodes are.
 */

/** Protocol Buffers' fields of a stretch of bytes, one after another. */
class Fields {
  field = 0;
  /** A number's value. */
  value = 0;
  /** Where bytes start and end. */
  from = 0;
  to = 0;
  private wire = 0;
  constructor(
    readonly bytes: Uint8Array,
    private at = 0,
    private end = bytes.length,
  ) {}
  next(): boolean {
    if (this.at >= this.end) return false;
    const key = this.varint();
    this.field = key >>> 3;
    this.wire = key & 7;
    if (this.wire === 0) this.value = this.varint();
    else if (this.wire === 2) {
      const length = this.varint();
      this.from = this.at;
      this.to = this.at += length;
    } else this.at += this.wire === 5 ? 4 : 8;
    return true;
  }
  within() {
    return new Fields(this.bytes, this.from, this.to);
  }
  private varint() {
    const [value, at] = varintAt(this.bytes, this.at);
    this.at = at;
    return value;
  }
}
const read: [value: number, at: number] = [0, 0];
/** A number and where the next starts: the same pair each time. Past 2^53, a negative one, it isn't exact. */
function varintAt(bytes: Uint8Array, at: number) {
  let byte = bytes[at++];
  let value = byte & 127;
  for (let scale = 128; byte > 127; scale *= 128) {
    byte = bytes[at++];
    value += (byte & 127) * scale;
  }
  read[0] = value;
  read[1] = at;
  return read;
}
/** A stretch of packed numbers, `signed` ones zigzagged, handed on in turn. */
function numbers(bytes: Uint8Array, from: number, to: number, signed: boolean, visit: (value: number) => void) {
  for (let at = from; at < to; ) {
    let byte = bytes[at++];
    let value = byte & 127;
    for (let scale = 128; byte > 127; scale *= 128) {
      byte = bytes[at++];
      value += (byte & 127) * scale;
    }
    visit(signed ? (value % 2 ? -(value + 1) / 2 : value / 2) : value);
  }
}

type Block = { at: number; size: number };
export type Extract = { bytes: Uint8Array; blocks: Block[]; /** When what it holds was so. */ read: Date };

export function openExtract(file: string): Extract {
  const bytes = Bun.mmap(file);
  const lengths = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const blocks: Block[] = [];
  let read = new Date(Number.NaN);
  for (let at = 0; at < bytes.length; ) {
    const head = lengths.getUint32(at);
    at += 4;
    let type = "";
    let size = 0;
    for (const fields = new Fields(bytes, at, at + head); fields.next(); ) {
      if (fields.field === 1) type = new TextDecoder().decode(bytes.subarray(fields.from, fields.to));
      else if (fields.field === 3) size = fields.value;
    }
    at += head;
    if (type === "OSMData") blocks.push({ at, size });
    // osmosis_replication_timestamp, in seconds.
    else for (const fields = new Fields(unzipped(bytes, { at, size })); fields.next(); ) if (fields.field === 32) read = new Date(fields.value * 1000);
    at += size;
  }
  return { bytes, blocks, read };
}
function unzipped(bytes: Uint8Array, { at, size }: Block): Uint8Array {
  for (const fields = new Fields(bytes, at, at + size); fields.next(); ) {
    if (fields.field === 1) return bytes.subarray(fields.from, fields.to);
    // Deflate inside zlib's two bytes of header.
    if (fields.field === 3) return Bun.inflateSync(bytes.subarray(fields.from + 2, fields.to) as Uint8Array<ArrayBuffer>);
  }
  throw new Error("A block of the extract isn't zipped as this reads");
}

/** Ways by their ids, rising: each one's tags (the same object for all with the same) and its nodes, from where the one before's end. */
export type RawWays = { ids: number[]; tags: Record<string, string>[]; ends: number[]; nodes: Float64Array };
/** What a block's own numbers for strings stand for, read as they're asked for. */
function stringsOf(block: Uint8Array) {
  const places: number[] = [];
  const groups: number[] = [];
  for (const fields = new Fields(block); fields.next(); ) {
    if (fields.field === 1) for (const table = fields.within(); table.next(); ) places.push(table.from, table.to);
    else if (fields.field === 2) groups.push(fields.from, fields.to);
  }
  const known: string[] = [];
  const decoder = new TextDecoder();
  return { groups, text: (index: number) => (known[index] ??= decoder.decode(block.subarray(places[index * 2], places[index * 2 + 1]))) };
}

/** The ways whose tags `wanted` takes, with the tags `kept` keeps, by their key and value. */
export function readWays({ bytes, blocks }: Extract, wanted: (tags: Record<string, string>) => boolean, kept: (key: string, value: string) => boolean): RawWays {
  const out: Omit<RawWays, "nodes"> = { ids: [], tags: [], ends: [] };
  let nodes = new Float64Array(2 ** 20);
  let count = 0;
  const alike = new Map<string, Record<string, string>>();
  const keeps = new Map<string, boolean>();
  // Past the blocks of nodes, which come first: found by halves.
  let [first, last] = [0, blocks.length];
  while (first < last) {
    const middle = (first + last) >> 1;
    if (holdsNodes(unzipped(bytes, blocks[middle]))) first = middle + 1;
    else last = middle;
  }
  // The last of those may hold the first ways.
  for (const place of blocks.slice(Math.max(0, first - 1))) {
    const block = unzipped(bytes, place);
    const { groups, text } = stringsOf(block);
    for (let g = 0; g < groups.length; g += 2)
      for (const group = new Fields(block, groups[g], groups[g + 1]); group.next(); ) {
        if (group.field !== 3) continue;
        let id = 0;
        const keys: string[] = [];
        const values: string[] = [];
        let refs: [number, number] = [0, 0];
        for (const way = group.within(); way.next(); ) {
          if (way.field === 1) id = way.value;
          else if (way.field === 2) numbers(block, way.from, way.to, false, (index) => keys.push(text(index)));
          else if (way.field === 3) numbers(block, way.from, way.to, false, (index) => values.push(text(index)));
          else if (way.field === 8) refs = [way.from, way.to];
        }
        const all: Record<string, string> = Object.fromEntries(keys.map((key, k) => [key, values[k]]));
        if (!wanted(all)) continue;
        const from = count;
        let node = 0;
        numbers(block, ...refs, true, (step) => {
          if (count === nodes.length) {
            const more = new Float64Array(count * 2);
            more.set(nodes);
            nodes = more;
          }
          nodes[count++] = node += step;
        });
        if (count - from < 2) {
          count = from;
          continue;
        }
        if (id <= (out.ids.at(-1) ?? 0)) throw new Error("The extract's ways aren't in the order of their ids");
        const pairs = Object.entries(all).filter(([key, value]) => {
          const pair = `${key}=${value}`;
          let keep = keeps.get(pair);
          if (keep === undefined) keeps.set(pair, (keep = kept(key, value)));
          return keep;
        });
        const same = pairs.map((pair) => pair.join("=")).join("\n");
        let tags = alike.get(same);
        if (!tags) alike.set(same, (tags = Object.fromEntries(pairs)));
        out.ids.push(id);
        out.tags.push(tags);
        out.ends.push(count);
      }
  }
  return { ...out, nodes: nodes.subarray(0, count) };
}
function holdsNodes(block: Uint8Array) {
  for (const fields = new Fields(block); fields.next(); ) if (fields.field === 2) for (const group = fields.within(); group.next(); ) return group.field < 3;
  return false;
}

/** Where in a sorted list a number is, or would be. */
export function placeOf(sorted: Float64Array, value: number) {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** A node's latitude where the extract hasn't got it. */
export const missingPlace = 0x7fffffff;

/**
 * Where nodes are, in ten-millionths of a degree, in the order of `ids`
 * (sorted, each once); and every node `standing` takes by its one tag.
 */
export function readNodes({ bytes, blocks }: Extract, ids: Float64Array, standing: { key: string; value: string }) {
  const lat = new Int32Array(ids.length).fill(missingPlace);
  const lng = new Int32Array(ids.length);
  const stands: [lat: number, lng: number][] = [];
  const decoder = new TextEncoder();
  const [key, value] = [decoder.encode(standing.key), decoder.encode(standing.value)];
  const same = (block: Uint8Array, from: number, to: number, text: Uint8Array) => to - from === text.length && text.every((byte, i) => block[from + i] === byte);
  // One block's numbers at a time: at most 8000 nodes.
  let nodes = new Float64Array(16_384);
  for (const place of blocks) {
    const block = unzipped(bytes, place);
    let [granularity, offsetLat, offsetLng] = [100, 0, 0];
    const dense: number[] = [];
    let [keyAt, valueAt, index] = [-1, -1, 0];
    let other = false;
    for (const fields = new Fields(block); fields.next(); ) {
      if (fields.field === 17) granularity = fields.value;
      else if (fields.field === 19) offsetLat = fields.value;
      else if (fields.field === 20) offsetLng = fields.value;
      else if (fields.field === 1)
        for (const table = fields.within(); table.next(); index++) {
          if (same(block, table.from, table.to, key)) keyAt = index;
          if (same(block, table.from, table.to, value)) valueAt = index;
        }
      else if (fields.field === 2)
        for (const group = fields.within(); group.next(); ) {
          if (group.field === 2) dense.push(group.from, group.to);
          else other = true;
        }
    }
    if (other && !dense.length) break;
    if (offsetLat || offsetLng) throw new Error("The extract's places are written another way than this reads");
    const units = granularity / 100;
    for (let d = 0; d < dense.length; d += 2) {
      const parts: Record<number, [number, number]> = {};
      for (const group = new Fields(block, dense[d], dense[d + 1]); group.next(); ) parts[group.field] = [group.from, group.to];
      let count = 0;
      let sum = 0;
      numbers(block, ...parts[1], true, (step) => {
        if (count === nodes.length) {
          const more = new Float64Array(count * 2);
          more.set(nodes);
          nodes = more;
        }
        nodes[count++] = sum += step;
      });
      const start = placeOf(ids, nodes[0]);
      /** One axis of the nodes wanted, and of those standing. */
      const axis = ([from, to]: [number, number], out: Int32Array, stood: (at: number, place: number) => void) => {
        let next = start;
        let [i, at] = [0, 0];
        numbers(block, from, to, true, (step) => {
          at += step;
          const id = nodes[i];
          while (next < ids.length && ids[next] < id) next++;
          if (ids[next] === id) out[next] = Math.round(at * units);
          stood(i++, Math.round(at * units));
        });
      };
      const standing = new Map<number, [number, number]>();
      if (keyAt >= 0 && valueAt >= 0 && parts[10]) {
        // Each node's pairs of key and value, a 0 after the last.
        let [node, before] = [0, -1];
        numbers(block, ...parts[10], false, (index) => {
          if (before < 0) {
            if (index === 0) node++;
            else before = index;
            return;
          }
          if (before === keyAt && index === valueAt) standing.set(node, [0, 0]);
          before = -1;
        });
      }
      const stood = (which: 0 | 1) => (at: number, place: number) => {
        const one = standing.size ? standing.get(at) : undefined;
        if (one) one[which] = place;
      };
      axis(parts[8], lat, stood(0));
      axis(parts[9], lng, stood(1));
      stands.push(...standing.values());
    }
  }
  return { lat, lng, missing: lat.reduce((sum, place) => sum + (place === missingPlace ? 1 : 0), 0), stands };
}
