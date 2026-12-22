/** A raster base map (OpenStreetMap's own), its 256-pixel tiles drawn as images in place of the vector one while it's chosen. */
import { type Camera, cornerOf, keyOf, type TileKey, tilesFor } from "./camera";
import { describe, newTexture, type Program } from "./gl";

/** Its deepest tiles. */
const deepest = 19;
/** Tiles kept: past the first number, the oldest go until the second's left. */
const keptAtMost = 160;
const keptAtLeast = 120;
/** Loads under way at most. */
const atOnce = 8;

export class RasterLayer {
  private template: string | null = null;
  private tiles = new Map<string, { texture: WebGLTexture; used: number }>();
  /** Tiles being fetched, each with what stops it once the view no longer needs it. */
  private loading = new Map<string, AbortController>();
  /** Those that failed, and when to ask for them again. */
  private retryAt = new Map<string, number>();
  private quad: WebGLVertexArrayObject;
  private frame = 0;
  /** Called when something new can be drawn (a tile in). */
  onChange: () => void = () => {};

  constructor(
    private gl: WebGL2RenderingContext,
    private program: Program,
  ) {
    this.quad = gl.createVertexArray()!;
    gl.bindVertexArray(this.quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]), gl.STATIC_DRAW);
    describe(gl, program, { stride: 8, attributes: { a_unit: [2, "FLOAT", 0] } });
    gl.bindVertexArray(null);
  }

  /** Whether it's chosen. */
  get on() {
    return this.template !== null;
  }

  /** The tiles' address (`{z}/{x}/{y}`), or null for the vector map; another's tiles go. */
  set(template: string | null) {
    if (template === this.template) return;
    this.template = template;
    for (const { texture } of this.tiles.values()) this.gl.deleteTexture(texture);
    this.tiles.clear();
    this.retryAt.clear();
    this.keepLoading(new Set());
  }

  /** Stops the loads of any other tiles: an earlier view's would hold up this one's. */
  private keepLoading(needed: ReadonlySet<string>) {
    for (const [name, controller] of this.loading)
      if (!needed.has(name)) {
        this.loading.delete(name);
        controller.abort();
      }
  }

  private load(template: string, key: TileKey) {
    const name = keyOf(key);
    if (this.loading.has(name) || this.loading.size >= atOnce || (this.retryAt.get(name) ?? 0) > performance.now()) return;
    const controller = new AbortController();
    const { signal } = controller;
    this.loading.set(name, controller);
    const url = template.replace("{z}", `${key.z}`).replace("{x}", `${key.x}`).replace("{y}", `${key.y}`);
    void fetch(url, { signal })
      .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(`${url}: ${response.status}`))))
      .then((blob) => createImageBitmap(blob))
      .then(
        (bitmap) => {
          if (!signal.aborted) {
            const { gl } = this;
            const texture = newTexture(gl, true);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
            this.tiles.set(name, { texture, used: this.frame });
            this.retryAt.delete(name);
          }
          bitmap.close();
        },
        () => {
          if (signal.aborted) return;
          // Asked for again in a while, the map drawn again then.
          this.retryAt.set(name, performance.now() + 5000);
          setTimeout(() => this.onChange(), 5100);
        },
      )
      .finally(() => {
        if (signal.aborted) return;
        this.loading.delete(name);
        this.onChange();
      });
  }

  /** Draws each tile the view needs, or while it loads the nearest above it, the part of it standing for it, and over that those under it: the view zoomed out from. */
  draw(camera: Camera) {
    const { gl, template } = this;
    let complete = true;
    let drawn = 0;
    if (!template) return { complete, drawn };
    this.frame++;
    const { program, uniforms } = this.program;
    gl.useProgram(program);
    gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(uniforms.u_image, 0);
    const { left, top, scale } = cornerOf(camera);
    const z = Math.max(0, Math.min(deepest, Math.round(camera.zoom)));
    /** Draws a tile at its place, or the one `up` zooms above it, its part; says whether it's there. */
    const put = (key: TileKey, up = 0) => {
      const tile = this.tiles.get(`${key.z - up}/${key.x >> up}/${key.y >> up}`);
      if (!tile) return false;
      tile.used = this.frame;
      const size = (256 / 2 ** key.z) * scale;
      const parts = 2 ** up;
      gl.bindTexture(gl.TEXTURE_2D, tile.texture);
      gl.uniform4f(
        uniforms.u_rect,
        ((key.x * size - left) / camera.width) * 2 - 1,
        1 - ((key.y * size - top) / camera.height) * 2,
        (size / camera.width) * 2,
        (-size / camera.height) * 2,
      );
      gl.uniform4f(uniforms.u_uv, (key.x % parts) / parts, (key.y % parts) / parts, 1 / parts, 1 / parts);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      return true;
    };
    const keys = tilesFor(camera, z);
    this.keepLoading(new Set(keys.map(keyOf)));
    for (const key of keys) {
      if (put(key)) {
        drawn++;
        continue;
      }
      if (!this.retryAt.has(keyOf(key))) complete = false;
      this.load(template, key);
      for (let up = 1; up <= key.z; up++) if (put(key, up)) break;
      for (let down = 1; down <= 2; down++)
        for (let y = 0; y < 2 ** down; y++) for (let x = 0; x < 2 ** down; x++) put({ z: key.z + down, x: key.x * 2 ** down + x, y: key.y * 2 ** down + y });
    }
    gl.bindVertexArray(null);
    if (this.tiles.size > keptAtMost)
      for (const [name, { texture }] of [...this.tiles].sort((a, b) => a[1].used - b[1].used).slice(0, this.tiles.size - keptAtLeast)) {
        gl.deleteTexture(texture);
        this.tiles.delete(name);
      }
    return { complete: complete && this.loading.size === 0, drawn };
  }
}
