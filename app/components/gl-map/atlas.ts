/**
 * Images the page draws (it has the fonts) and hands over, the road plates'
 * (plates.ts) and those placed on the map (images.ts): packed into a
 * texture as they come, on shelves as tall as their first.
 */
import { bindTexture, newAtlas, type Program, quadCorners } from "./gl";

/** An image at `ratio` pixels a CSS pixel. */
export type PageImage = { id: string; bitmap: ImageBitmap; ratio: number };

/** Where an image lies in the atlas, and its size in CSS pixels. */
export type Packed = { x: number; y: number; pw: number; ph: number; w: number; h: number };

export class ImageAtlas {
  private texture: WebGLTexture;
  private packed = new Map<string, Packed>();
  private shelf = { x: 0, y: 0, h: 0 };

  constructor(
    private gl: WebGL2RenderingContext,
    private size: { width: number; height: number },
  ) {
    this.texture = newAtlas(gl, "colors", size);
  }

  get(id: string) {
    return this.packed.get(id);
  }

  /** Packs those it hasn't yet. One there's no room for has it let go of them all and start again with those after it: says whether it did. */
  add(images: PageImage[]) {
    const { gl, size, shelf, packed } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    let full = false;
    for (const { id, bitmap, ratio } of images) {
      const { width, height } = bitmap;
      if (!packed.has(id)) {
        if (shelf.x + width + 1 > size.width) Object.assign(shelf, { x: 0, y: shelf.y + shelf.h + 1, h: 0 });
        if (shelf.y + height > size.height) {
          packed.clear();
          Object.assign(shelf, { x: 0, y: 0, h: 0 });
          full = true;
        } else {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, shelf.x, shelf.y, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
          packed.set(id, { x: shelf.x, y: shelf.y, pw: width, ph: height, w: width / ratio, h: height / ratio });
          shelf.x += width + 1;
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

/** An image's six vertices, added to `data`: its place on the world (gl.ts's `worldParts`), the corner from its middle (CSS pixels), where that lies in the atlas, then `rest`, the same for all six. */
export function pushQuad(data: number[], at: readonly number[], { x, y, pw, ph, w, h }: Packed, rest: readonly number[]) {
  for (let c = 0; c < 12; c += 2) {
    const cx = quadCorners[c];
    const cy = quadCorners[c + 1];
    data.push(...at, (cx * w) / 2, (cy * h) / 2, x + (cx > 0 ? pw : 0), y + (cy > 0 ? ph : 0), ...rest);
  }
}
