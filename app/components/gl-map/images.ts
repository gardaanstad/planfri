/**
 * Images placed on the map by the page (the transit layer's stations,
 * names and badges, gl-transit.ts): the images packed into an atlas of
 * their own as they come, each placed as an instance at its place on the
 * world, sized by a ladder (its factor by zoom, worked out each frame),
 * moved from it and turned with the map, at an opacity. Drawn in
 * the order given, as one draw.
 */
import type { Camera } from "./camera";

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

type Program = { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null>; attributes: Record<string, number> };

const atlasSize = { width: 2048, height: 2048 };
const floats = 11;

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
  private mesh: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer; count: number } | null = null;
  /** The instances' places are from this one (the first's), so they hold close in. */
  private origin: [number, number] = [0, 0];
  private stale = true;
  /** Images let go when the atlas filled: the page sends them again. */
  onLost: () => void = () => {};

  constructor(
    private gl: WebGL2RenderingContext,
    private program: Program,
  ) {
    this.atlas = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, atlasSize.width, atlasSize.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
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

  /** Whether the atlas has an image. */
  has(id: string) {
    return this.placed.has(id);
  }

  place(placement: ImagePlacement) {
    this.placement = placement;
    this.stale = true;
  }

  private build() {
    const gl = this.gl;
    const data: number[] = [];
    const corners = [-1, -1, 1, -1, -1, 1, 1, -1, 1, 1, -1, 1];
    const first = this.placement.instances[0];
    this.origin = first ? [first.x, first.y] : [0, 0];
    for (const instance of this.placement.instances) {
      const image = this.placed.get(instance.image);
      if (!image) continue;
      const rotate = (instance.rotate * Math.PI) / 180;
      for (let c = 0; c < 6; c++) {
        const cx = corners[c * 2];
        const cy = corners[c * 2 + 1];
        data.push(
          instance.x - this.origin[0],
          instance.y - this.origin[1],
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
    if (!this.mesh) {
      const vao = gl.createVertexArray()!;
      const buffer = gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const a = this.program.attributes;
      const stride = floats * 4;
      gl.enableVertexAttribArray(a.a_world);
      gl.vertexAttribPointer(a.a_world, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(a.a_corner);
      gl.vertexAttribPointer(a.a_corner, 2, gl.FLOAT, false, stride, 8);
      gl.enableVertexAttribArray(a.a_tex);
      gl.vertexAttribPointer(a.a_tex, 2, gl.FLOAT, false, stride, 16);
      gl.enableVertexAttribArray(a.a_params);
      gl.vertexAttribPointer(a.a_params, 3, gl.FLOAT, false, stride, 24);
      gl.enableVertexAttribArray(a.a_shift);
      gl.vertexAttribPointer(a.a_shift, 2, gl.FLOAT, false, stride, 36);
      gl.bindVertexArray(null);
      this.mesh = { vao, buffer, count: 0 };
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    this.mesh.count = data.length / floats;
    this.stale = false;
  }

  draw(camera: Camera, px: [number, number]) {
    if (!this.placement.instances.length) return;
    if (this.stale) this.build();
    if (!this.mesh?.count) return;
    const gl = this.gl;
    const { program, uniforms: u } = this.program;
    const scale = 2 ** camera.zoom;
    const left = camera.x * scale - camera.width / 2;
    const top = camera.y * scale - camera.height / 2;
    gl.useProgram(program);
    gl.uniform2f(u.u_scale, scale * px[0], scale * px[1]);
    gl.uniform2f(u.u_offset, (this.origin[0] * scale - left) * px[0] - 1, 1 + (this.origin[1] * scale - top) * px[1]);
    gl.uniform2fv(u.u_px, px);
    gl.uniform2f(u.u_atlas_size, atlasSize.width, atlasSize.height);
    const factors = new Float32Array(16);
    this.placement.ladders.slice(0, 16).forEach((ladder, i) => {
      factors[i] = factorAt(ladder, camera.zoom);
    });
    gl.uniform1fv(u["u_factors[0]"] ?? u.u_factors, factors);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.uniform1i(u.u_atlas, 0);
    gl.bindVertexArray(this.mesh.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.mesh.count);
    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = this.gl;
    gl.deleteTexture(this.atlas);
    if (this.mesh) {
      gl.deleteVertexArray(this.mesh.vao);
      gl.deleteBuffer(this.mesh.buffer);
    }
  }
}
