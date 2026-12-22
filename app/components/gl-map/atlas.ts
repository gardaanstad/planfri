/**
 * Images the page draws (it has the fonts) and hands over, the road plates'
 * (plates.ts) and those placed on the map (images.ts): packed into a
 * texture as they come, on shelves as tall as their first.
 *
 * Each has clear pixels round it and is drawn with one of them, so its edge
 * is as smooth between two pixels as what's in it, and moves with it. Cut
 * off at the image, the edge was the canvas's antialiasing's, which has four
 * places to a pixel: as the map glided, a road's plate went in small steps.
 */
import { bindTexture, newAtlas, type Program, quadCorners } from "./gl";

/** An image at `ratio` pixels a CSS pixel. */
export type PageImage = { id: string; bitmap: ImageBitmap; ratio: number };

/** Where an image lies in the atlas, and its size in CSS pixels. */
export type Packed = { x: number; y: number; pw: number; ph: number; w: number; h: number };

/** Clear pixels between images: the one an image is drawn with, and as far past it as a pixel half off the quad reads. */
const gap = 3;

export class ImageAtlas {
  private texture: WebGLTexture;
  private packed = new Map<string, Packed>();
  private shelf = { x: gap, y: gap, h: 0 };

  constructor(
    private gl: WebGL2RenderingContext,
    private size: { width: number; height: number },
  ) {
    this.texture = newAtlas(gl, "colors", size);
  }

  get(id: string) {
    return this.packed.get(id);
  }

  /** Lets go of them all, their pixels too, which would lie round those packed next. */
  clear() {
    this.gl.deleteTexture(this.texture);
    this.texture = newAtlas(this.gl, "colors", this.size);
    this.packed.clear();
    Object.assign(this.shelf, { x: gap, y: gap, h: 0 });
  }

  /** Packs those it hasn't yet. One there's no room for has it let go of them all and start again with those after it: says whether it did. */
  add(images: PageImage[]) {
    const { gl, size, shelf, packed } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    let full = false;
    for (const { id, bitmap, ratio } of images) {
      const { width, height } = bitmap;
      if (!packed.has(id)) {
        if (shelf.x + width + gap > size.width) Object.assign(shelf, { x: gap, y: shelf.y + shelf.h + gap, h: 0 });
        if (shelf.y + height + gap > size.height) {
          this.clear();
          full = true;
        } else {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, shelf.x, shelf.y, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
          packed.set(id, { x: shelf.x, y: shelf.y, pw: width, ph: height, w: width / ratio, h: height / ratio });
          shelf.x += width + gap;
          shelf.h = Math.max(shelf.h, height);
        }
      }
      bitmap.close();
    }
    return full;
  }

  /** The atlas for a program's draws. */
  use({ uniforms }: Program) {
    bindTexture(this.gl, 0, this.texture, uniforms.u_atlas);
    this.gl.uniform2f(uniforms.u_atlas_size, this.size.width, this.size.height);
  }
}

/** An image's six vertices, added to `data`: its place on the world (gl.ts's `worldParts`), the corner from its middle (CSS pixels), where that lies in the atlas, then `rest`, the same for all six. A pixel of the clear ones round it is drawn too. */
export function pushQuad(data: number[], at: readonly number[], { x, y, pw, ph, w, h }: Packed, rest: readonly number[]) {
  for (let c = 0; c < 12; c += 2) {
    const cx = quadCorners[c];
    const cy = quadCorners[c + 1];
    data.push(...at, cx * (w / 2 + w / pw), cy * (h / 2 + h / ph), x + (cx > 0 ? pw + 1 : -1), y + (cy > 0 ? ph + 1 : -1), ...rest);
  }
}
