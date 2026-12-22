/**
 * Images placed on the map by the page (the transit layer's stations,
 * names and badges, gl-transit-marks.ts): each at its place on the world,
 * sized by a ladder (its factor by zoom, worked out each frame), moved from
 * it and turned with the map, at an opacity. Drawn in the order given, as
 * one draw.
 */
import type { Camera } from "./camera";
import { ImageAtlas, type PageImage, pushQuad } from "./atlas";
import { type Program, type Px, Quads, setPlaces, worldParts } from "./gl";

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
  private atlas: ImageAtlas;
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
    this.atlas = new ImageAtlas(gl, { width: 2048, height: 2048 });
    this.quads = new Quads(gl, program, {
      stride: 52,
      attributes: { a_world: [4, "FLOAT", 0], a_corner: [2, "FLOAT", 16], a_tex: [2, "FLOAT", 24], a_params: [3, "FLOAT", 32], a_shift: [2, "FLOAT", 44] },
    });
  }

  addImages(images: PageImage[]) {
    this.stale = true;
    if (this.atlas.add(images)) this.onLost();
  }

  place(placement: ImagePlacement) {
    this.placement = placement;
    this.stale = true;
  }

  private build() {
    const data: number[] = [];
    for (const { image: id, x, y, rotate, ladder, opacity, offset } of this.placement.instances) {
      const image = this.atlas.get(id);
      if (image) pushQuad(data, worldParts(x, y), image, [(rotate * Math.PI) / 180, ladder, opacity, ...offset]);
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
    this.atlas.use(this.program);
    for (const [i, ladder] of this.placement.ladders.slice(0, mostLadders).entries()) this.factors[i] = factorAt(ladder, camera.zoom);
    gl.uniform1fv(u.u_factors, this.factors);
    this.quads.draw();
  }
}
