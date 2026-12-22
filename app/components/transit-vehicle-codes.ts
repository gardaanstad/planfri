/**
 * Line codes beside the live vehicles, shown only close in where few fit,
 * on a 2D canvas over the map: the topmost vehicles' first, leaving out any
 * that would overlap another.
 */
import { type Drawn, endOf, positionOf } from "./transit-vehicle-glide";

/** Line codes show beside vehicles from this zoom, beside buses from the next. */
const codeZoom = 15;
const busCodeZoom = 16;
/** How far right of a vehicle its code starts. */
const gapOf = ({ bus }: Drawn) => (bus ? 7 : 14);
/** Room round a code's sprite for its halo, in CSS pixels. */
const pad = 2;

/** The view drawn: its zoom (the world 256 wide at 0), and the world pixels at its top-left corner. */
export type VehicleView = { zoom: number; x: number; y: number; width: number; height: number; ratio: number };

export function vehicleCodes(box: HTMLElement, family: string) {
  const font = `600 10.5px ${family}`;
  let canvas: HTMLCanvasElement | null = null;
  let placed: { item: Drawn; width: number }[] = [];
  const widths = new Map<string, number>();
  const sprites = new Map<string, HTMLCanvasElement>();

  // Each code is drawn once, halo and all, onto a sprite of its own, and the
  // sprite set where it goes: an image lands smoothly between pixels, which
  // type doesn't (it steps a pixel at a time, one way and then the other).
  const spriteOf = (code: string, width: number, fill: string, ink: string, halo: string, ratio: number) => {
    const key = `${code} ${fill} ${ink} ${halo} ${ratio}`;
    let sprite = sprites.get(key);
    if (sprite) return sprite;
    if (sprites.size > 400) sprites.clear();
    sprite = document.createElement("canvas");
    sprite.width = Math.ceil((width + 2 * pad) * ratio);
    sprite.height = Math.ceil((16 + 2 * pad) * ratio);
    const context = sprite.getContext("2d");
    if (context) {
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.translate(pad, pad + 8);
      context.font = font;
      context.textBaseline = "middle";
      context.fillStyle = halo;
      context.fillRect(-1.5, -9.5, width + 3, 19);
      context.fillStyle = fill;
      context.fillRect(0, -8, width, 16);
      context.fillStyle = ink;
      context.fillText(code, 5, 0.5);
    }
    sprites.set(key, sprite);
    return sprite;
  };

  return {
    /** Lays out the codes to show in a view. */
    place(items: readonly Drawn[], view: VehicleView) {
      placed = [];
      if (view.zoom < codeZoom) {
        if (canvas?.width) canvas.width = canvas.height = 0;
        return;
      }
      if (!canvas) box.append((canvas = document.createElement("canvas")));
      const [width, height] = [Math.round(view.width * view.ratio), Math.round(view.height * view.ratio)];
      if (canvas.width !== width || canvas.height !== height) {
        Object.assign(canvas, { width, height });
        Object.assign(canvas.style, { width: `${view.width}px`, height: `${view.height}px` });
      }
      const context = canvas.getContext("2d");
      if (!context) return;
      context.font = font;
      const scale = 2 ** view.zoom;
      const taken: number[][] = [];
      for (const item of items.toReversed()) {
        if (!item.code || item.faded || (item.bus && view.zoom < busCodeZoom)) continue;
        const [toX, toY] = endOf(item, view.zoom);
        const x = toX * scale - view.x;
        const y = toY * scale - view.y;
        if (x < -80 || y < -20 || x > view.width + 20 || y > view.height + 20) continue;
        let width = widths.get(item.code);
        if (width === undefined) widths.set(item.code, (width = context.measureText(item.code).width + 10));
        const left = x + gapOf(item) - 2;
        const rect = [left, y - 10, left + width + 4, y + 10];
        if (taken.some((r) => r[0] < rect[2] && rect[0] < r[2] && r[1] < rect[3] && rect[1] < r[3])) continue;
        taken.push(rect);
        placed.push({ item, width });
      }
      placed.reverse();
    },
    /** Draws them where their vehicles are now, in the colours `look` gives each, on halos in the map's tone. */
    draw(now: number, view: VehicleView, halo: string, look: (item: Drawn) => { fill: string; ink: string }) {
      const context = canvas?.width ? canvas.getContext("2d") : null;
      if (!canvas || !context) return;
      const { ratio } = view;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (!placed.length) return;
      context.imageSmoothingEnabled = true;
      const scale = 2 ** view.zoom;
      for (const { item, width } of placed) {
        const [wx, wy] = positionOf(item, now, view.zoom);
        const { fill, ink } = look(item);
        // In device pixels: between them while it glides, on whole ones once
        // it stands, for crisp type.
        const x = (wx * scale - view.x + gapOf(item) - pad) * ratio;
        const y = (wy * scale - view.y - 8 - pad) * ratio;
        const stands = now >= item.start + item.glide;
        context.drawImage(spriteOf(item.code, width, fill, ink, halo, ratio), stands ? Math.round(x) : x, stands ? Math.round(y) : y);
      }
    },
    /** The vehicle whose code is at a point of the view. */
    at([px, py]: [number, number], now: number, view: VehicleView) {
      const scale = 2 ** view.zoom;
      return (
        placed.find(({ item, width }) => {
          const [wx, wy] = positionOf(item, now, view.zoom);
          const left = wx * scale - view.x + gapOf(item);
          return px >= left && px <= left + width && Math.abs(py - (wy * scale - view.y)) <= 8;
        })?.item ?? null
      );
    },
    /** The page's fonts are in: measured and drawn anew. */
    fontsIn() {
      widths.clear();
      sprites.clear();
    },
  };
}
