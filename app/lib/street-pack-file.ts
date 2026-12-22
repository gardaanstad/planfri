/**
 * All of Norway's street tiles in one file (scripts/streets.ts makes it,
 * server/street-packs.ts serves from it): what it holds, then each tile's
 * number and where it ends, then the tiles one after another, each
 * Brotli-compressed as it's sent. The numbers are little-endian:
 *
 *   "PFSTREET", version (u32), tiles (u32), when it was read (f64, ms)
 *   the tiles' numbers (u32 each, rising: `tileNumber`)
 *   where each ends, counted from the first's start (u32 each)
 *   the tiles
 */
import { type FileHandle, open } from "node:fs/promises";
import { packVersion } from "./street-pack";

const mark = "PFSTREET";
const headBytes = 24;

/** The file's bytes, in pieces, for tiles in the order of their numbers. */
export function packFile(tiles: readonly { number: number; bytes: Uint8Array }[], read: Date): Uint8Array[] {
  const head = new DataView(new ArrayBuffer(headBytes));
  for (const [i, letter] of [...mark].entries()) head.setUint8(i, letter.charCodeAt(0));
  head.setUint32(8, packVersion, true);
  head.setUint32(12, tiles.length, true);
  head.setFloat64(16, read.getTime(), true);
  const index = new Uint32Array(tiles.length * 2);
  let end = 0;
  for (const [i, { number, bytes }] of tiles.entries()) {
    if (i && number <= tiles[i - 1].number) throw new Error("The tiles aren't in order");
    index[i] = number;
    index[tiles.length + i] = end += bytes.length;
  }
  if (end >= 2 ** 32) throw new Error("More than the file can hold");
  return [new Uint8Array(head.buffer), new Uint8Array(index.buffer), ...tiles.map(({ bytes }) => bytes)];
}

/** One that's open: its index in memory (3 MB for Norway), its tiles read as they're asked for. */
export class StreetPackFile {
  private constructor(
    private file: FileHandle,
    private numbers: Uint32Array,
    private ends: Uint32Array,
    readonly read: Date,
  ) {}

  /** Throws where it isn't one, or is cut short. */
  static async open(path: string) {
    const file = await open(path, "r");
    try {
      const head = new DataView((await bytesOf(file, 0, headBytes)).buffer);
      if ([...mark].some((letter, i) => head.getUint8(i) !== letter.charCodeAt(0))) throw new Error(`${path} isn't a file of streets`);
      if (head.getUint32(8, true) !== packVersion) throw new Error(`${path} is of version ${head.getUint32(8, true)}, not ${packVersion}`);
      const count = head.getUint32(12, true);
      const index = new Uint32Array((await bytesOf(file, headBytes, count * 8)).buffer);
      const pack = new StreetPackFile(file, index.subarray(0, count), index.subarray(count), new Date(head.getFloat64(16, true)));
      const { size } = await file.stat();
      if (size !== pack.start + (pack.ends[count - 1] ?? 0)) throw new Error(`${path} is cut short`);
      return pack;
    } catch (error) {
      await file.close();
      throw error;
    }
  }
  private get start() {
    return headBytes + this.numbers.length * 8;
  }
  get tiles() {
    return this.numbers.length;
  }

  /** A tile, Brotli-compressed; none where nothing lies in it. */
  async tile(number: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
    let [low, high] = [0, this.numbers.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.numbers[middle] < number) low = middle + 1;
      else high = middle;
    }
    if (this.numbers[low] !== number) return undefined;
    const from = low ? this.ends[low - 1] : 0;
    return bytesOf(this.file, this.start + from, this.ends[low] - from);
  }
  close() {
    return this.file.close();
  }
}

async function bytesOf(file: FileHandle, at: number, length: number) {
  const bytes = new Uint8Array(length);
  for (let done = 0; done < length; ) {
    const { bytesRead } = await file.read(bytes, done, length - done, at + done);
    if (!bytesRead) throw new Error("The file of streets is cut short");
    done += bytesRead;
  }
  return bytes;
}
