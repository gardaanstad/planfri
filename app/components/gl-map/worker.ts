/**
 * The renderer in a worker, drawing on the page's canvas handed over as an
 * OffscreenCanvas: the tiles fetched, unzipped, decoded and drawn here, off
 * the page's thread. The page sends the camera and what's on the map; this
 * draws on its own frames whenever something changed, and says what each
 * frame drew (gl-map.ts).
 */
import type { Camera } from "./camera";
import type { Command } from "./commands";
import type { Drawn } from "./renderer";
import { type Opening, Started } from "./start";
import type { TransitHeard } from "./transit/layer";

/** The page's canvas, first of all, and what's drawn on it as it opens; then what the page tells it. */
export type ToWorker = ({ type: "init" } & Opening & { canvas: OffscreenCanvas }) | Command;

export type FromWorker =
  | { type: "ready"; streets: boolean }
  | ({ type: "drawn"; camera: Camera } & Drawn)
  /** Road plates' images to draw: the page has the fonts. */
  | { type: "plates"; ids: string[] }
  | { type: "transit"; heard: TransitHeard }
  | { type: "error"; message: string };

/** A worker's own scope, as far as this uses it (the project's types are the page's). */
type WorkerScope = {
  postMessage: (message: FromWorker) => void;
  requestAnimationFrame: (callback: () => void) => number;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};
const scope = self as unknown as WorkerScope;
let started: Started | null = null;
let camera: Camera | null = null;
const post = (message: FromWorker) => scope.postMessage(message);

/**
 * When frames are drawn. A move of the camera is drawn as it comes, as the
 * page sends it once in each of its frames (gl-map.ts), so the map shows
 * the view the page moved its markers for, in the same frame: drawn on the
 * worker's next frame instead, it lagged them a frame, and two moves fell
 * in one frame and none in the next as the page's frames and the worker's
 * drifted apart. Anything else is drawn on the next frame, as is a second
 * move within one.
 */
let frame = 0;
/** Something to draw. */
let dirty = false;
/** Drawn since the last frame began. */
let drewThisFrame = false;
/** The page is moving the map, and when its last move came. */
let moving = false;
let movedAt = -Infinity;
/** A move came that this frame couldn't draw: drawn as the next begins. */
let moveWaiting = false;
/** The transit layer's vehicles are to be drawn a little further on their way; and what waits for when they next are. */
let gliding = false;
let glideIn: ReturnType<typeof setTimeout> | undefined;

const tick = () => {
  frame = 0;
  drewThisFrame = false;
  if (!dirty && !gliding) return;
  // While the page sends a move every frame, what else changed (labels
  // fading, a tile in) is drawn with the move about to come; drawn now,
  // the move would wait for the next frame. Not if none has come for
  // longer than a frame and a half.
  if (!moveWaiting && moving && performance.now() - movedAt < 24) return schedule();
  if (dirty) return draw();
  // The map stands still: the vehicles alone, if they can be.
  const wait = started?.glide() ?? null;
  if (wait === null) return draw();
  drewThisFrame = true;
  glideAfter(wait);
  schedule();
};
/** Has the vehicles drawn again in so long, on a frame: one about to come, if that's soon. */
const glideAfter = (wait: number | null) => {
  clearTimeout(glideIn);
  gliding = false;
  if (wait === null || wait === Infinity) return;
  const next = () => {
    gliding = true;
    schedule();
  };
  // A frame early: what's asked for is drawn on the next.
  if (wait > 30) glideIn = setTimeout(next, wait - 12);
  else next();
};
const schedule = () => {
  if (!frame) frame = scope.requestAnimationFrame(tick);
};
const draw = () => {
  if (!started?.ready || !camera) return;
  dirty = false;
  drewThisFrame = true;
  moveWaiting = false;
  const drawn = started.draw();
  if (!drawn) return;
  post({ type: "drawn", ...drawn, camera });
  // Labels fading: another frame.
  if (drawn.animating) dirty = true;
  glideAfter(drawn.glide);
  // The next frame's start, to draw what came meanwhile, or the next move at once.
  schedule();
};
/** Drawn on the next frame. */
const request = () => {
  dirty = true;
  if (started?.ready) schedule();
};
/** The camera moved: drawn now, unless this frame has been. */
const moved = () => {
  dirty = true;
  movedAt = performance.now();
  if (!started?.ready) return;
  if (!drewThisFrame) return draw();
  moveWaiting = true;
  schedule();
};

scope.onmessage = ({ data: message }: MessageEvent<ToWorker>) => {
  if (message.type === "init") {
    camera = message.camera;
    started = new Started(message, {
      onReady(streets) {
        post({ type: "ready", streets });
        request();
      },
      onError: (error) => post({ type: "error", message: String(error) }),
      onChange: request,
      onPlates: (ids) => post({ type: "plates", ids }),
      onTransit: (heard) => post({ type: "transit", heard }),
    });
    return;
  }
  started?.tell(message);
  // The map's as it was: they're drawn over it, on the next frame.
  if (message.type === "vehicles" && message.show) return glideAfter(0);
  if (message.type === "camera" || message.type === "size") {
    camera = message.camera;
    return moved();
  }
  if (message.type === "moving") moving = message.moving;
  request();
};
