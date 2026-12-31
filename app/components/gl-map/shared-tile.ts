/**
 * The base map's deepest tiles, read once for all who need one at the same
 * time: the street map's tile worker, which draws it, and those that make
 * the streets (street-maker.ts), for the houses and lawns in it. Each reads
 * it for itself, by the browser's cache; but Safari fetches a file still on
 * its way anew for everyone who asks, a few hundred kilobytes each. So
 * there (`fetchesTwice`) the tile worker reads them, and the others ask it,
 * down a port the page has strung between them (street-source.ts).
 */
import { NoTile, sourceTile } from "./source-tile";

/** Whether this browser fetches a file again while it's on its way: every one on an iPhone. */
export const fetchesTwice = () => navigator.vendor.startsWith("Apple");

type Asked = { id: number; tile?: readonly [z: number, x: number, y: number] };
type Answer = { id: number; bytes?: Uint8Array; none?: boolean };

// ---------------------------------------------------------------------------
// Where they're read.

/** Tiles kept once they're in: the view's. */
const kept = 6;
type Read = { bytes: Promise<Uint8Array>; stop: AbortController; waiting: number; here: boolean };
const reads = new Map<string, Read>();

/** A tile, read if no one has lately; given up on only as no one waits for it any more. */
export function sharedTile(z: number, x: number, y: number, signal: AbortSignal): Promise<Uint8Array> {
  const key = `${z}/${x}/${y}`;
  let read = reads.get(key);
  if (!read) {
    const stop = new AbortController();
    const made: Read = { bytes: sourceTile(z, x, y, stop.signal), stop, waiting: 0, here: false };
    made.bytes.then(
      () => (made.here = true),
      () => reads.get(key) === made && reads.delete(key),
    );
    read = made;
  }
  // The last asked for, last.
  reads.delete(key);
  reads.set(key, read);
  for (const [old, { here }] of reads) if (reads.size > kept && here) reads.delete(old);
  const own = read;
  own.waiting++;
  return new Promise((resolve, reject) => {
    const abort = () => {
      reject(signal.reason);
      if (--own.waiting || own.here) return;
      own.stop.abort(signal.reason);
      if (reads.get(key) === own) reads.delete(key);
    };
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    own.bytes.then(resolve, reject).finally(() => {
      if (!signal.aborted) own.waiting--;
      signal.removeEventListener("abort", abort);
    });
  });
}

let serving = false;
/** Lets whoever has asked have their answer before a long piece of work: a tile takes some tenths of a second to make on a phone. */
export const answerFirst = () => (serving ? new Promise<void>((resolve) => setTimeout(resolve)) : undefined);
/** Answers those at a port's other end. */
export function serveTiles(port: MessagePort) {
  serving = true;
  const asked = new Map<number, AbortController>();
  port.onmessage = ({ data: { id, tile } }: MessageEvent<Asked>) => {
    // No longer wanted.
    if (!tile) return asked.get(id)?.abort();
    const stop = new AbortController();
    asked.set(id, stop);
    const answer = (told: Omit<Answer, "id">) => {
      asked.delete(id);
      if (!stop.signal.aborted) port.postMessage({ id, ...told } satisfies Answer);
    };
    sharedTile(...tile, stop.signal).then(
      (bytes) => answer({ bytes }),
      (error: unknown) => answer({ none: error instanceof NoTile }),
    );
  };
}

// ---------------------------------------------------------------------------
// Where they're asked for.

/** How long an answer is waited for before the tile is read here instead, in milliseconds: whoever should have may be gone. */
const answerWithin = 6000;

/** Tiles asked for down a port. */
export class TilePort {
  private last = 0;
  private waiting = new Map<number, (answer: Answer | null) => void>();
  /** No answer came the last time: not asked again. */
  silent = false;
  constructor(private port: MessagePort) {
    port.onmessage = ({ data }: MessageEvent<Answer>) => this.waiting.get(data.id)?.(data);
  }

  /** A tile's bytes, as `sourceTile` has them. */
  async tile(z: number, x: number, y: number, signal: AbortSignal): Promise<Uint8Array> {
    signal.throwIfAborted();
    const id = ++this.last;
    const answer = await new Promise<Answer | null>((resolve) => {
      this.waiting.set(id, resolve);
      signal.addEventListener("abort", () => resolve(null), { once: true });
      setTimeout(() => resolve(null), answerWithin);
      this.port.postMessage({ id, tile: [z, x, y] } satisfies Asked);
    });
    this.waiting.delete(id);
    if (!answer) this.port.postMessage({ id } satisfies Asked);
    signal.throwIfAborted();
    if (answer?.none) throw new NoTile();
    if (answer?.bytes) return answer.bytes;
    this.silent = !answer;
    return sourceTile(z, x, y, signal);
  }
  close() {
    this.port.close();
    for (const resolve of this.waiting.values()) resolve(null);
  }
}
