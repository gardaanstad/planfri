/**
 * Images placed on the map by the page (the transit layer's stations,
 * names and badges, gl-transit.ts): the images packed into an atlas of
 * their own as they come, each placed as an instance at its place on the
 * world, sized by a ladder (its factor by zoom, worked out each frame),
 * moved from it and turned with the map, at an opacity. Drawn in
 * the order given, as one draw.
 */
import type { Camera } from "./camera";
import { newAtlas, type Program, type Px, quadCorners, Quads, setPlaces, bindTexture, worldParts } from "./gl";

/** An image the page drew, at its pixel ratio. */
export type MapImage = { id: string; bitmap: ImageBitmap; ratio: number };

/** A ladder: a factor by zoom (the app's), straight between its steps. */
export type ImageLadder = [zoom: number, factor: number][];

export type ImageInstance = {
  image: string;
  /** Its place on the world (zoom 0's pixels). */
  x: number;
  y: number;
  /** Turned with the map, degrees clockwise. */
  rotate: number;
  /** Its middle moved from its place (turned with it), in pixels at a factor of one. */
  offset: [number, number];
  /** Its ladder, by place in the layer's. */
  ladder: number;
  opacity: number;
};

export type ImagePlacement = { ladders: ImageLadder[]; instances: ImageInstance[] };

const atlasSize = { width: 2048, height: 2048 };
/** Ladders a placement may have (shaders.ts's `u_factors`). */
const mostLadders = 16;

export const factorAt = (ladder: ImageLadder, zoom: number) => {
  if (!ladder.length) return 1;
  if (zoom <= ladder[0][0]) return ladder[0][1];
  for (let i = 1; i < ladder.length; i++) {
    const [z1, v1] = ladder[i - 1];
    const [z2, v2] = ladder[i];
    if (zoom <= z2) return v1 + ((v2 - v1) * (zoom - z1)) / (z2 - z1);
  }
  return ladder[ladder.length - 1][1];
};

export class ImageLayer {
  private atlas: WebGLTexture;
  private shelf = { x: 0, y: 0, h: 0 };
  private placed = new Map<string, { x: number; y: number; w: number; h: number; pw: number; ph: number }>();
  private placement: ImagePlacement = { ladders: [], instances: [] };
  private quads: Quads;
  private factors = new Float32Array(mostLadders);
  private stale = true;
  /** Images let go when the atlas filled: the page sends them again. */
  onLost: () => void = () => {};

  constructor(
    private gl: WebGL2RenderingContext,
    private program: Program,
  ) {
    this.atlas = newAtlas(gl, "colors", atlasSize);
    this.quads = new Quads(gl, program, {
      stride: 52,
      attributes: { a_world: [4, "FLOAT", 0], a_corner: [2, "FLOAT", 16], a_tex: [2, "FLOAT", 24], a_params: [3, "FLOAT", 32], a_shift: [2, "FLOAT", 44] },
    });
  }

  /** Images packed on shelves as tall as their first; a full atlas starts again, and the page is told. */
  addImages(images: MapImage[]) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    let lost = false;
    for (const { id, bitmap, ratio } of images) {
      if (this.placed.has(id)) {
        bitmap.close();
        continue;
      }
      const shelf = this.shelf;
      if (shelf.x + bitmap.width + 1 > atlasSize.width) {
        shelf.x = 0;
        shelf.y += shelf.h + 1;
        shelf.h = 0;
      }
      if (shelf.y + bitmap.height > atlasSize.height) {
        this.placed.clear();
        this.shelf = { x: 0, y: 0, h: 0 };
        lost = true;
        bitmap.close();
        continue;
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, shelf.x, shelf.y, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      this.placed.set(id, { x: shelf.x, y: shelf.y, w: bitmap.width / ratio, h: bitmap.height / ratio, pw: bitmap.width, ph: bitmap.height });
      shelf.x += bitmap.width + 1;
      shelf.h = Math.max(shelf.h, bitmap.height);
      bitmap.close();
    }
    this.stale = true;
    if (lost) this.onLost();
  }

  place(placement: ImagePlacement) {
    this.placement = placement;
    this.stale = true;
  }

  private build() {
    const data: number[] = [];
    for (const instance of this.placement.instances) {
      const image = this.placed.get(instance.image);
      if (!image) continue;
      const at = worldParts(instance.x, instance.y);
      const rotate = (instance.rotate * Math.PI) / 180;
      for (let c = 0; c < 12; c += 2) {
        const cx = quadCorners[c];
        const cy = quadCorners[c + 1];
        data.push(
          ...at,
          (cx * image.w) / 2,
          (cy * image.h) / 2,
          image.x + ((cx + 1) / 2) * image.pw,
          image.y + ((cy + 1) / 2) * image.ph,
          rotate,
          instance.ladder,
          instance.opacity,
          instance.offset[0],
          instance.offset[1],
        );
      }
    }
    this.quads.set(new Float32Array(data));
    this.stale = false;
  }

  draw(camera: Camera, px: Px) {
    if (!this.placement.instances.length) return;
    if (this.stale) this.build();
    if (!this.quads.count) return;
    const { gl } = this;
    const { program, uniforms: u } = this.program;
    gl.useProgram(program);
    setPlaces(gl, this.program, camera, px);
    gl.uniform2f(u.u_atlas_size, atlasSize.width, atlasSize.height);
    for (const [i, ladder] of this.placement.ladders.slice(0, mostLadders).entries()) this.factors[i] = factorAt(ladder, camera.zoom);
    gl.uniform1fv(u.u_factors, this.factors);
    bindTexture(gl, 0, this.atlas, u.u_atlas);
    this.quads.draw();
  }
}
