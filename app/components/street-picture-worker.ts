/** Pictures of places from above made off the page's thread: street-picture-maker.ts, in a worker of its own. */
import { type Picture, type PictureAsk, drawPicture } from "./street-picture-maker";

export type ToPictures = { id: number; ask: PictureAsk };
/** `here`: this browser's workers can't draw, so the page is to. */
export type FromPictures = { id: number; picture?: Picture; here?: true };

type WorkerScope = { postMessage: (message: FromPictures, transfer: Transferable[]) => void; onmessage: ((event: MessageEvent<ToPictures>) => void) | null };
const scope = self as unknown as WorkerScope;
const canvas = typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1);
const draws = Boolean(canvas?.getContext("2d", { alpha: false, willReadFrequently: true }));
/** One at a time: they share a canvas, and the tiles read. */
let last = Promise.resolve();

scope.onmessage = ({ data: { id, ask } }) => {
  last = last.then(async () => {
    if (!draws) return scope.postMessage({ id, here: true }, []);
    try {
      const picture = await drawPicture(ask, canvas!);
      scope.postMessage({ id, picture }, [picture.image.data.buffer]);
    } catch (error) {
      console.warn("Street picture", error);
      scope.postMessage({ id }, []);
    }
  });
};
