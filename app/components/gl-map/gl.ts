/** The renderer's WebGL2 in small: programs, meshes and textures made the few ways it makes them. */
import type { MeshData } from "../../lib/line-strip";

export type Program = { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null>; attributes: Record<string, number> };

/** Clip units a CSS pixel, y up: what positions and extrusions are multiplied by. */
export type Px = readonly [number, number];

/** A colour, each part from 0 to 1, alpha not multiplied in. */
export type Rgba = [number, number, number, number];

export const premultiply = ([r, g, b, a]: readonly number[], opacity = 1): Rgba => {
  const alpha = a * opacity;
  return [r * alpha, g * alpha, b * alpha, alpha];
};

/** Starts compiling a program; the returned function links it once needed, so the driver works on all of them at once. Its `done` says whether that would wait, by KHR_parallel_shader_compile's status. */
export function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string): (() => Program) & { done: (status: number) => boolean } {
  const program = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  const link = () => {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Link failed");
    const uniforms: Program["uniforms"] = {};
    const attributes: Program["attributes"] = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const name = gl.getActiveUniform(program, i)!.name;
      // An array by its name, not its first element's.
      uniforms[name.replace(/\[0\]$/, "")] = gl.getUniformLocation(program, name);
    }
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_ATTRIBUTES); i++) {
      const name = gl.getActiveAttrib(program, i)!.name;
      attributes[name] = gl.getAttribLocation(program, name);
    }
    return { program, uniforms, attributes };
  };
  return Object.assign(link, { done: (status: number) => Boolean(gl.getProgramParameter(program, status)) });
}

/** How a program's attributes lie in a vertex: each one's numbers, their type and where they start, in bytes. */
export type Layout = { stride: number; attributes: Record<string, [size: number, type: "BYTE" | "SHORT" | "UNSIGNED_BYTE" | "UNSIGNED_SHORT" | "FLOAT", offset: number, normalized?: boolean]> };

/** The bound buffer's vertices as a program's attributes, for the bound vertex array. */
export function describe(gl: WebGL2RenderingContext, program: Program, { stride, attributes }: Layout) {
  for (const [name, [size, type, offset, normalized = false]] of Object.entries(attributes)) {
    const at = program.attributes[name];
    if (at === undefined) continue;
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl[type], normalized, stride, offset);
  }
}

/** Triangles on the GPU: `indexSize` bytes an index. */
export type Mesh = { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; indexType: number; indexSize: number; count: number };

export function makeMesh(gl: WebGL2RenderingContext, program: Program, layout: Layout, { vertices, indices }: MeshData): Mesh | null {
  if (!indices.length) return null;
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  const vertexBuffer = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  describe(gl, program, layout);
  const indexBuffer = gl.createBuffer()!;
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  const wide = indices instanceof Uint32Array;
  return { vao, buffers: [vertexBuffer, indexBuffer], indexType: wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, indexSize: wide ? 4 : 2, count: indices.length };
}

/** Draws a range of a mesh's triangles, its vertex array bound. */
export const drawRange = (gl: WebGL2RenderingContext, mesh: Mesh, first = 0, count = mesh.count) =>
  gl.drawElements(gl.TRIANGLES, count, mesh.indexType, first * mesh.indexSize);

export function dropMesh(gl: WebGL2RenderingContext, mesh: Mesh | null) {
  if (!mesh) return;
  gl.deleteVertexArray(mesh.vao);
  for (const buffer of mesh.buffers) gl.deleteBuffer(buffer);
}

/** Vertices replaced whole as what they draw changes, six a quad, drawn as they come. */
export class Quads {
  private vao: WebGLVertexArrayObject;
  private buffer: WebGLBuffer;
  count = 0;
  constructor(
    private gl: WebGL2RenderingContext,
    program: Program,
    private layout: Layout,
  ) {
    this.vao = gl.createVertexArray()!;
    this.buffer = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    describe(gl, program, layout);
    gl.bindVertexArray(null);
  }
  set(data: Float32Array) {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    this.count = data.byteLength / this.layout.stride;
  }
  draw() {
    const { gl } = this;
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.count);
    gl.bindVertexArray(null);
  }
}

/** A quad's six corners, x and y in turn, from -1 to 1. */
export const quadCorners = [-1, -1, 1, -1, -1, 1, 1, -1, 1, 1, -1, 1] as const;

/** A new texture, bound, for images drawn at any size (`smooth`) or values read one by one. */
export function newTexture(gl: WebGL2RenderingContext, smooth: boolean) {
  const texture = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  const filter = smooth ? gl.LINEAR : gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

/** An empty atlas, its images copied in as they come: letters' distances (one byte a pixel) or colours. */
export function newAtlas(gl: WebGL2RenderingContext, kind: "distances" | "colors", { width, height }: { width: number; height: number }) {
  const texture = newTexture(gl, true);
  if (kind === "distances") gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return texture;
}

export function bindTexture(gl: WebGL2RenderingContext, unit: number, texture: WebGLTexture, uniform: WebGLUniformLocation | null) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.uniform1i(uniform, unit);
}

/**
 * A place on the world (zoom 0's pixels) as a vertex carries it: its whole
 * pixels and what's past them, apart. One number of 32 bits holds it only to
 * 1/65536 of a pixel, which zoomed all the way in is 8 pixels on screen.
 * Read by the shaders' `placed`, against the view's middle (`setPlaces`).
 */
export const worldParts = (x: number, y: number): [number, number, number, number] => [Math.floor(x), Math.floor(y), x - Math.floor(x), y - Math.floor(y)];

export function setPlaces(gl: WebGL2RenderingContext, { uniforms }: Program, camera: { x: number; y: number; zoom: number }, px: Px) {
  const scale = 2 ** camera.zoom;
  gl.uniform4fv(uniforms.u_middle, worldParts(camera.x, camera.y));
  gl.uniform2f(uniforms.u_scale, scale * px[0], scale * px[1]);
  gl.uniform2fv(uniforms.u_px, px);
}
