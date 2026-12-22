/**
 * Streets drawn to scale (lib/street-geometry.ts) on either map:
 * the ground round them (`ground`: vector/ground.ts), its lawns under the
 * base map's shapes (`drawLand`) and its houses among the streets, over
 * their sidewalks and under their asphalt; Gatebilde's tiles of
 * OpenStreetMap's streets (`osm`), projects' planned layouts over them (`plan`) and the picked way's outline over all
 * (`pick`). Each mesh is kept on the GPU by its key, uploaded once; a frame
 * draws, group by group, each draw order across every mesh in view in
 * turn (orders outer, meshes inner), so one tile's markings never lie
 * under the next one's asphalt. Finer marks fade in as the map zooms in to
 * them (`phaseMinZoom`), and each group fades in as the map comes in to
 * the streets (`streetZoom`); while it does, it's drawn whole into a layer of its own
 * and laid over the map at its strength, so where its strips overlap
 * (a junction, a sidewalk by its road) they don't show through each other.
 *
 * No DOM: it draws in the map's own renderer, in its worker too
 * (renderer.ts), and in MapLibre's context as a custom layer
 * (map-streets.ts), which always draws through the layer, multisampled,
 * MapLibre's own canvas having none.
 */
import type { StreetMesh } from "../../lib/street-draw";
import type { StreetTileMesh } from "../../lib/street-store";
import { groundPaints, groundRgba, underBase } from "../../lib/ground-look";
import type { GoneRoad } from "../../lib/street-replaced";
import type { GroundMesh } from "./vector/ground";
import { paletteRgba, phaseMinZoom, phaseOfOrder, streetPaints, type StreetTone, streetZoom } from "../../lib/street-look";

export type StreetGroup = "ground" | "osm" | "plan" | "pick";
/** Drawn in this order, the last on top; those of a layer together, order by order. */
const layers: StreetGroup[][] = [["ground", "osm"], ["plan"], ["pick"]];

/** How a finer mark fades in past the zoom it's drawn from. */
const phaseFade = 0.5;

/** How broad the line along a house's walls is, in CSS pixels, from the zoom streets are whole at to three further in. */
const wallWidth = [0.6, 1.3];

/**
 * How the base map's roads show under the lanes: stepped back once the
 * lanes cover them; gone where plans take the place of some, with the
 * plates of the roads those are. `ground`: the ground round the streets
 * shows, in place of the base map's own.
 */
export type StreetLook = { roadsBack: boolean; gone?: readonly GoneRoad[]; ground?: boolean };

/** Where a frame looks: the app's zoom, its extent on the world (world pixels) and each mesh's matrix to clip space. */
export type StreetFrame = {
  zoom: number;
  box: [west: number, north: number, east: number, south: number];
  /** Writes the mesh's matrix (its units to clip space), column by column. */
  place: (mesh: StreetMesh, out: Float32Array) => void;
  /** Whether the ground round the streets shows. */
  ground?: boolean;
  /** The framebuffer drawn into: the canvas's (null) for both maps. */
  target?: WebGLFramebuffer | null;
};

const vertex = `#version 300 es
layout(location = 0) in vec2 a_pos;
layout(location = 1) in float a_paint;
// How far out past its place a house's wall's line reaches, in shares of u_reach (vector/ground.ts).
layout(location = 2) in vec2 a_out;
uniform mat4 u_matrix;
uniform float u_reach;
flat out int v_paint;
void main() {
  v_paint = int(a_paint + 0.5);
  gl_Position = u_matrix * vec4(a_pos + a_out / 63.0 * u_reach, 0.0, 1.0);
}`;

const fragment = `#version 300 es
precision mediump float;
uniform vec4 u_palette[${streetPaints.length + groundPaints.length}];
uniform float u_opacity;
flat in int v_paint;
out vec4 color;
void main() {
  color = u_palette[v_paint] * u_opacity;
}`;

/** A layer drawn whole, laid over the map at a strength: a full-screen triangle. */
const layerVertex = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 at = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = at;
  gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0);
}`;

const layerFragment = `#version 300 es
precision mediump float;
uniform sampler2D u_layer;
uniform float u_opacity;
in vec2 v_uv;
out vec4 color;
void main() {
  color = texture(u_layer, v_uv) * u_opacity;
}`;

type Uploaded = {
  mesh: StreetMesh;
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  /** Its ranges by draw order. */
  byOrder: Map<number, { first: number; count: number }>;
};

/** A layer to draw a group into: multisampled, resolved into a texture. */
type Layer = {
  width: number;
  height: number;
  samples: number;
  msaa: WebGLFramebuffer;
  color: WebGLRenderbuffer;
  resolve: WebGLFramebuffer;
  texture: WebGLTexture;
};

/** The texture unit the layer is read from: one the maps leave alone. */
const layerUnit = 5;

export class StreetPainter {
  private meshes = new Map<StreetGroup, Map<string, Uploaded>>();
  private program: WebGLProgram;
  private u: { matrix: WebGLUniformLocation | null; reach: WebGLUniformLocation | null; palette: WebGLUniformLocation | null; opacity: WebGLUniformLocation | null };
  private layerProgram: WebGLProgram;
  private lu: { layer: WebGLUniformLocation | null; opacity: WebGLUniformLocation | null };
  private emptyVao: WebGLVertexArrayObject;
  private tone: StreetTone = "light";
  private palette: Float32Array;
  private paletteDirty = true;
  /** Each mesh in view's matrix this frame, kept from frame to frame. */
  private matrices: Float32Array[] = [];
  private layer: Layer | null = null;
  private layerUsed = -Infinity;

  constructor(
    private gl: WebGL2RenderingContext,
    /** Always draw through the multisampled layer (MapLibre's canvas isn't). */
    private alwaysLayer = false,
  ) {
    this.program = link(gl, vertex, fragment);
    this.u = {
      matrix: gl.getUniformLocation(this.program, "u_matrix"),
      reach: gl.getUniformLocation(this.program, "u_reach"),
      palette: gl.getUniformLocation(this.program, "u_palette"),
      opacity: gl.getUniformLocation(this.program, "u_opacity"),
    };
    this.layerProgram = link(gl, layerVertex, layerFragment);
    this.lu = { layer: gl.getUniformLocation(this.layerProgram, "u_layer"), opacity: gl.getUniformLocation(this.layerProgram, "u_opacity") };
    this.emptyVao = gl.createVertexArray()!;
    this.palette = this.paletteOf("light");
  }

  /** Whether it has anything to draw. */
  get empty() {
    for (const group of this.meshes.values()) if (group.size) return false;
    return true;
  }

  setTone(tone: StreetTone) {
    if (tone === this.tone) return;
    this.tone = tone;
    this.palette = this.paletteOf(tone);
    this.paletteDirty = true;
  }

  private paletteOf(tone: StreetTone) {
    return new Float32Array([...paletteRgba(tone, streetPaints), ...groundRgba(tone)].flat());
  }

  /** A group's meshes: those not given go, those new or changed (another object) are uploaded. */
  set(group: StreetGroup, meshes: readonly StreetMesh[]) {
    const now = this.meshes.get(group);
    this.update(
      group,
      meshes.map((mesh) => mesh.key),
      meshes.filter((mesh) => now?.get(mesh.key)?.mesh !== mesh),
    );
  }

  /** A group's meshes by key: those not listed go, and `fresh` are uploaded in place of any they replace. */
  update(group: StreetGroup, keys: readonly string[], fresh: readonly StreetMesh[]) {
    const gl = this.gl;
    this.version++;
    let kept = this.meshes.get(group);
    if (!kept) this.meshes.set(group, (kept = new Map()));
    const wanted = new Set(keys);
    for (const [key, uploaded] of kept)
      if (!wanted.has(key)) {
        this.drop(uploaded);
        kept.delete(key);
      }
    for (const mesh of fresh) {
      const before = kept.get(mesh.key);
      if (before) this.drop(before);
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const vertices = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 12, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 12, 8);
      const buffers = [vertices];
      if ("out" in mesh) {
        const out = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, out);
        gl.bufferData(gl.ARRAY_BUFFER, (mesh as GroundMesh).out, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 2, gl.BYTE, false, 4, 0);
        buffers.push(out);
      }
      const indices = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      kept.set(mesh.key, { mesh, vao, buffers: [...buffers, indices], byOrder: new Map(mesh.ranges.map(({ order, first, count }) => [order, { first, count }])) });
    }
  }

  private drop(uploaded: Uploaded) {
    this.gl.deleteVertexArray(uploaded.vao);
    for (const buffer of uploaded.buffers) this.gl.deleteBuffer(buffer);
  }

  /** Bumped as a group's meshes come or go. */
  version = 0;
  /** The painted crossings of the streets kept, by their lines on the world, at a zoom that shows them. */
  zebras(zoom: number) {
    if (zoom <= phaseMinZoom.detail) return [];
    return [...(this.meshes.get("osm")?.values() ?? [])].flatMap(({ mesh }) => (mesh as StreetTileMesh).zebras ?? []);
  }

  /** How strongly a group shows at a zoom. */
  static strength(zoom: number) {
    return Math.max(0, Math.min(1, (zoom - streetZoom.from) / (streetZoom.whole - streetZoom.from)));
  }

  /**
   * Draws the groups in view, over what's drawn and under what's drawn
   * after (the labels). Leaves blending on (premultiplied), the scissor
   * test off, and no vertex array or framebuffer of its own bound.
   */
  draw(frame: StreetFrame) {
    const strength = StreetPainter.strength(frame.zoom);
    if (strength <= 0 || this.empty) return this.dropLayer();
    const gl = this.gl;
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const target = frame.target ?? null;
    const now = performance.now();
    for (const groups of layers) {
      const shown = groups.flatMap((group) => (group === "ground" && !frame.ground ? [] : this.inView(group, frame)));
      if (!shown.length) continue;
      const layered = this.alwaysLayer || strength < 1;
      const layer = layered ? this.layerFor(gl.drawingBufferWidth, gl.drawingBufferHeight) : null;
      if (layer) {
        this.layerUsed = now;
        gl.bindFramebuffer(gl.FRAMEBUFFER, layer.msaa);
        gl.viewport(0, 0, layer.width, layer.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      this.drawGroup(shown, frame, layer ? 1 : strength, (order) => !underBase(order));
      if (layer) this.lay(layer, target, strength);
    }
    // A layer no longer drawn through for a while goes.
    if (this.layer && !this.alwaysLayer && now - this.layerUsed > 3000) this.dropLayer();
    gl.bindVertexArray(null);
  }

  private inView(group: StreetGroup, { box: view }: StreetFrame) {
    return [...(this.meshes.get(group)?.values() ?? [])].filter(({ mesh: { box } }) => box[2] >= view[0] && box[0] <= view[2] && box[3] >= view[1] && box[1] <= view[3]);
  }

  /** The land's own colour while its ground shows, for a map to clear to: how far it's to go from the base map's (0–1), and to what. */
  landAt(zoom: number): { share: number; color: ArrayLike<number> } | null {
    const share = this.meshes.get("ground")?.size ? StreetPainter.strength(zoom) : 0;
    return share > 0 ? { share, color: this.palette.subarray(streetPaints.length * 4, streetPaints.length * 4 + 4) } : null;
  }

  /**
   * What grows, over the bare land and under all of the base map's shapes.
   * Always layered (MapLibre's), the land's own colour goes under it.
   */
  drawLand(frame: StreetFrame) {
    const land = this.landAt(frame.zoom);
    if (!land) return;
    const gl = this.gl;
    const shown = this.inView("ground", frame);
    const layer = this.alwaysLayer ? this.layerFor(gl.drawingBufferWidth, gl.drawingBufferHeight) : null;
    gl.disable(gl.SCISSOR_TEST);
    if (layer) {
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.layerUsed = performance.now();
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.msaa);
      gl.viewport(0, 0, layer.width, layer.height);
      gl.clearColor(land.color[0], land.color[1], land.color[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    this.drawGroup(shown, frame, layer ? 1 : land.share, underBase);
    if (!layer) return;
    // MapLibre draws its opaque shapes, water among them, ahead of this and
    // tells them apart by depth: those over the land stay over it.
    gl.enable(gl.DEPTH_TEST);
    this.lay(layer, frame.target ?? null, land.share);
    gl.disable(gl.DEPTH_TEST);
  }

  /** Meshes' draws, those of the orders asked for. */
  private drawGroup(shown: Uploaded[], frame: StreetFrame, strength: number, drawn: (order: number) => boolean) {
    const gl = this.gl;
    gl.useProgram(this.program);
    // Uniforms stay with the program: the palette is set again only as the tone changes.
    if (this.paletteDirty) {
      gl.uniform4fv(this.u.palette, this.palette);
      this.paletteDirty = false;
    }
    const matrices = shown.map((uploaded, index) => {
      const matrix = (this.matrices[index] ??= new Float32Array(16));
      frame.place(uploaded.mesh, matrix);
      return matrix;
    });
    const orders = [...new Set(shown.flatMap(({ mesh }) => mesh.ranges.map((range) => range.order)))].filter(drawn).sort((a, b) => a - b);
    // A mesh without it reaches out nowhere.
    gl.vertexAttrib2f(2, 0, 0);
    const reach = (wallWidth[0] + (wallWidth[1] - wallWidth[0]) * Math.max(0, Math.min(1, (frame.zoom - streetZoom.whole) / 3))) / 2 / 2 ** frame.zoom;
    let bound = -1;
    let opacity = -1;
    for (const order of orders) {
      const fade = (underBase(order) ? 1 : Math.max(0, Math.min(1, (frame.zoom - phaseMinZoom[phaseOfOrder(order)]) / phaseFade))) * strength;
      if (fade <= 0) continue;
      if (fade !== opacity) gl.uniform1f(this.u.opacity, (opacity = fade));
      for (const [index, uploaded] of shown.entries()) {
        const range = uploaded.byOrder.get(order);
        if (!range?.count) continue;
        if (bound !== index) {
          gl.bindVertexArray(uploaded.vao);
          gl.uniformMatrix4fv(this.u.matrix, false, matrices[index]);
          gl.uniform1f(this.u.reach, reach * uploaded.mesh.unit);
          bound = index;
        }
        gl.drawElements(gl.TRIANGLES, range.count, gl.UNSIGNED_INT, range.first * 4);
      }
    }
    gl.bindVertexArray(null);
  }

  /** The layer resolved and laid over the target at its strength. */
  private lay(layer: Layer, target: WebGLFramebuffer | null, strength: number) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, layer.msaa);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, layer.resolve);
    gl.blitFramebuffer(0, 0, layer.width, layer.height, 0, 0, layer.width, layer.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, layer.width, layer.height);
    gl.useProgram(this.layerProgram);
    gl.activeTexture(gl.TEXTURE0 + layerUnit);
    gl.bindTexture(gl.TEXTURE_2D, layer.texture);
    gl.uniform1i(this.lu.layer, layerUnit);
    gl.uniform1f(this.lu.opacity, strength);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  private layerFor(width: number, height: number): Layer | null {
    const gl = this.gl;
    const now = this.layer;
    if (now && now.width === width && now.height === height) return now;
    this.dropLayer();
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
    const color = gl.createRenderbuffer();
    const msaa = gl.createFramebuffer();
    const texture = gl.createTexture();
    const resolve = gl.createFramebuffer();
    if (!color || !msaa || !texture || !resolve) return null;
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, msaa);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.activeTexture(gl.TEXTURE0 + layerUnit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolve);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.layer = { width, height, samples, msaa, color, resolve, texture };
    if (ok) return this.layer;
    this.dropLayer();
    return null;
  }

  private dropLayer() {
    const layer = this.layer;
    if (!layer) return;
    const gl = this.gl;
    gl.deleteFramebuffer(layer.msaa);
    gl.deleteFramebuffer(layer.resolve);
    gl.deleteRenderbuffer(layer.color);
    gl.deleteTexture(layer.texture);
    this.layer = null;
  }

  destroy() {
    for (const group of this.meshes.values()) for (const uploaded of group.values()) this.drop(uploaded);
    this.meshes.clear();
    this.dropLayer();
    this.gl.deleteVertexArray(this.emptyVao);
    this.gl.deleteProgram(this.program);
    this.gl.deleteProgram(this.layerProgram);
  }
}

function link(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string) {
  const program = gl.createProgram()!;
  const shaders = [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const;
  for (const [type, source] of shaders) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "The streets' program didn't link");
  return program;
}

/** The own renderer's matrix for a mesh: its units to clip space, as the transit layer places its regions. */
export function ownPlace(camera: { x: number; y: number; zoom: number; width: number; height: number }) {
  const scale = 2 ** camera.zoom;
  const left = camera.x * scale - camera.width / 2;
  const top = camera.y * scale - camera.height / 2;
  const px = [2 / camera.width, -2 / camera.height];
  return {
    box: [left / scale, top / scale, (left + camera.width) / scale, (top + camera.height) / scale] as StreetFrame["box"],
    place(mesh: StreetMesh, out: Float32Array) {
      const perUnit = scale / mesh.unit;
      out.fill(0);
      out[0] = perUnit * px[0];
      out[5] = perUnit * px[1];
      out[10] = 1;
      out[12] = (mesh.origin[0] * scale - left) * px[0] - 1;
      out[13] = 1 + (mesh.origin[1] * scale - top) * px[1];
      out[15] = 1;
    },
  };
}

/**
 * MapLibre's matrix for a mesh: its matrix for Mercator's 0–1 (the custom
 * layer's `defaultProjectionData.mainMatrix`, in 64 bits) after the mesh's
 * own units to those, worked out in 64 bits and handed over in 32.
 */
export function mercatorPlace(main: ArrayLike<number>, mesh: StreetMesh, out: Float32Array) {
  const k = 1 / (mesh.unit * 256);
  const tx = mesh.origin[0] / 256;
  const ty = mesh.origin[1] / 256;
  for (let row = 0; row < 4; row++) {
    out[row] = main[row] * k;
    out[4 + row] = main[4 + row] * k;
    out[8 + row] = main[8 + row];
    out[12 + row] = main[row] * tx + main[4 + row] * ty + main[12 + row];
  }
}
