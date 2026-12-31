/**
 * Pictures of places from above, asked for by the page (street-picture.tsx):
 * made in a worker started with the first and let go of once none has been
 * asked for in a while, or on the page where workers can't draw.
 */
import type { Picture, PictureAsk } from "./street-picture-maker";
import type { FromPictures, ToPictures } from "./street-picture-worker";

export type { Picture, PictureAsk, PicturePlan } from "./street-picture-maker";

/** How long the worker waits for another to make, in milliseconds. */
const idle = 20_000;
let worker: Worker | null = null;
/** No worker's to be had: the page makes them. */
let here = false;
let last = 0;
let resting: ReturnType<typeof setTimeout> | undefined;
const waiting = new Map<number, { ask: PictureAsk; done: (picture: Picture | undefined) => void }>();

/** A picture; none where the streets there can't be had. */
export function pictureOf(ask: PictureAsk): Promise<Picture | undefined> {
  return new Promise((done) => {
    const id = ++last;
    waiting.set(id, { ask, done });
    clearTimeout(resting);
    if (here) return void makeHere(id);
    try {
      worker ??= started();
      worker.postMessage({ id, ask } satisfies ToPictures);
    } catch {
      allHere();
    }
  });
}

function started() {
  const made = new Worker(new URL("./street-picture-worker.ts", import.meta.url), { type: "module" });
  made.onmessage = ({ data }: MessageEvent<FromPictures>) => (data.here ? allHere() : answer(data.id, data.picture));
  // Its code gone (a deploy since the page was loaded), or failing.
  made.onerror = allHere;
  return made;
}
function answer(id: number, picture: Picture | undefined) {
  waiting.get(id)?.done(picture);
  waiting.delete(id);
  if (waiting.size) return;
  clearTimeout(resting);
  resting = setTimeout(() => {
    worker?.terminate();
    worker = null;
  }, idle);
}

function allHere() {
  worker?.terminate();
  worker = null;
  here = true;
  for (const id of waiting.keys()) void makeHere(id);
}
let turn = Promise.resolve();
function makeHere(id: number) {
  turn = turn.then(async () => {
    const asked = waiting.get(id);
    if (!asked) return;
    try {
      const { drawPicture } = await import("./street-picture-maker");
      answer(id, await drawPicture(asked.ask, document.createElement("canvas")));
    } catch (error) {
      console.warn("Street picture", error);
      answer(id, undefined);
    }
  });
  return turn;
}
