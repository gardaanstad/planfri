/**
 * Streets drawn to scale (lib/street-geometry.ts) on either map: today's,
 * by OpenStreetMap's tiles (`osm`), as the base map close in; projects'
 * planned layouts over them (`plan`) and the picked way's outline over all
 * (`pick`). Today's are drawn in two parts, for the base map's own houses
 * to lie between: what lies on the ground (sidewalks, paths, paving), then
 * the carriageways and all on them. They're in the base map's colours
 * (street-palette.ts), a plan's too: its outline says it's one.
 *
 * Each mesh is kept on the GPU by its key, uploaded once; a frame draws,
 * group by group, each draw order across every mesh in view in turn (orders
 * outer, meshes inner), so one tile's markings never lie under the next
 * one's asphalt. Finer marks fade in as the map zooms in to them
 * (`phaseMinZoom`), and the streets fade in as the map comes in to them
 * (`streetZoom`) and as a tile of them comes (`sets`): drawn whole on a
 * sheet of its own (`aside`), then laid over the map at a strength
 * (`lay`), so what overlaps doesn't show through. The map's own renderer
 * draws a frame's sheets before anything on the canvas: a phone's GPU holds
 * what it draws in memory of its own, and writes it all out, several
 * samples a pixel, and reads it back, each time it's sent elsewhere and
 * returns.
 *
 * No DOM: it draws in the map's own renderer, in its worker too
 * (renderer.ts), and in MapLibre's context as custom layers
 * (map-streets.ts), which always draw on sheets, multisampled, MapLibre's
 * own canvas having none.
 */
import { type Box, cornerBytes, roundBytes, spreadBytes, type StreetMesh } from "../../lib/street-mesh";
import type { StreetTileMesh } from "../../lib/street-store";
import type { GoneRoad } from "../../lib/street-gone";
import { orderOf, phaseMinZoom, phaseOfOrder, streetPaints, streetStrength, type StreetTone } from "../../lib/street-look";
import { todayRgba } from "../street-palette";

export type StreetGroup = "osm" | "plan" | "pick";
/** Drawn over today's streets in this order, the last on top. */
const laidOver: StreetGroup[] = ["plan", "pick"];

/** How a finer mark fades in past the zoom it's drawn from. */
const phaseFade = 0.5;

/** How long a tile of streets takes to fade in as it comes, in milliseconds. */
const arrival = 250;

/** Where an order lies among the base map's own: on its land, under its water (below zero), on the ground, under its houses, or over them. */
type StreetPart = "land" | "under" | "over";
const partOf = (order: number): StreetPart => (order < 0 ? "land" : order < orderOf(0, "kerb") ? "under" : "over");

/** What a map is to know of the streets besides their meshes: the roads a plan takes the place of, whose plates go too, and whether all those in view are in (`whole`). */
export type StreetLook = { gone?: readonly GoneRoad[]; whole?: boolean };
/** Tiles of today's streets that show equally strongly (0–1). */
export type StreetSet = { keys: ReadonlySet<string>; strength: number };

/** Where a frame looks: the app's zoom, its extent on the world (world pixels) and each mesh's matrix to clip space. */
export type StreetFrame = {
  zoom: number;
  box: [west: number, north: number, east: number, south: number];
  /** Writes the mesh's matrix (its units to clip space), column by column. */
  place: (mesh: Pick<StreetMesh, "origin" | "unit">, out: Float32Array) => void;
};

/** How far an outline spreads to each side of what it is on the ground, in CSS pixels: about as broad as the two lines a road project is drawn with further out, which it goes on from. */
const outlineSpread = 1.1;
/** Where in a palette the outline's colour is. */
const outlineAt = streetPaints.indexOf("outline") * 4;

// A corner as lib/street-mesh.ts packs it: whole units, then its paint, and
// the units' 256ths. Read as whole numbers: as floats, such small ones are
// turned into them by the driver on some GPUs, a frame's time doubled.
const vertex = `#version 300 es
layout(location = 0) in ivec2 a_pos;
layout(location = 1) in uvec4 a_rest;
// Where an outline's corner moves for it to be as broad at every zoom, by u_spread in the mesh's units.
layout(location = 2) in vec2 a_spread;
uniform mat4 u_matrix;
uniform float u_spread;
flat out int v_paint;
void main() {
  v_paint = int(a_rest.x);
  gl_Position = u_matrix * vec4(vec2(a_pos) + vec2(a_rest.yz) / 256.0 + a_spread * u_spread, 0.0, 1.0);
}`;

/** A round (`packPlaces`), its middle and as many corners round it as u_sides, by the vertex's number; a crown bulges as `crownShape` (lib/street-draw.ts) has it. */
const roundVertex = `#version 300 es
layout(location = 0) in ivec2 a_pos;
layout(location = 1) in uvec4 a_rest;
layout(location = 3) in float a_reach;
uniform mat4 u_matrix;
uniform float u_sides;
flat out int v_paint;
void main() {
  v_paint = int(a_rest.x);
  vec2 at = vec2(a_pos) + vec2(a_rest.yz) / 256.0;
  float angle = float(gl_VertexID) / u_sides * 6.283185307;
  float turn = float(a_rest.w) / 256.0 * 6.283185307;
  float bulge = a_reach < 0.0 ? 0.016 * sin(angle * 5.0 + turn) + 0.014 * sin(angle * 7.0 + turn * 2.0) : 0.0;
  gl_Position = u_matrix * vec4(at + vec2(cos(angle), sin(angle)) * abs(a_reach) * (1.0 + bulge), 0.0, 1.0);
}`;
/** How many corners a round is drawn with, the fewest that look round: each a fan's indices, one after another in one buffer. */
const roundSides = [12, 16, 24, 32, 48];
/** How far off quite round one's edge may be, in device pixels. */
const roundness = 0.25;

const fragment = `#version 300 es
precision mediump float;
uniform vec4 u_palette[${streetPaints.length}];
uniform float u_opacity;
flat in int v_paint;
out vec4 color;
void main() {
  color = u_palette[v_paint] * u_opacity;
}`;

/** A sheet laid over the map at a strength: a full-screen triangle. */
const sheetVertex = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 at = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = at;
  gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0);
}`;

const sheetFragment = `#version 300 es
precision mediump float;
uniform sampler2D u_sheet;
uniform float u_opacity;
in vec2 v_uv;
out vec4 color;
void main() {
  color = texture(u_sheet, v_uv) * u_opacity;
}`;

/** What's kept of a mesh once it's on the GPU: where it lies, not what it's made of. */
type Kept = Pick<StreetTileMesh, "key" | "origin" | "unit" | "box" | "zebras" | "unnamed">;
type Uploaded = {
  mesh: Kept;
  /** As it was given, where that's compared (`set`). */
  given?: StreetMesh;
  /** What its outline is drawn in, where it isn't the palette's. */
  outline?: Float32Array;
  /** It has an outline, broadened as it's drawn. */
  spreads: boolean;
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  /** What its indices are: 16 or 32 bits. */
  type: number;
  /** Its ranges by draw order, from the byte they start at. */
  byOrder: Map<number, { from: number; count: number }>;
  /** Where today's houses give way to a plan. */
  razed?: Uploaded;
  /** What's round in it, by order, each with its own places set. */
  rounds: Map<number, { vao: WebGLVertexArrayObject; count: number; /** The broadest of them, in the mesh's units: as many corners as that takes. */ reach: number }>;
};

/** What sheets are drawn on, one after another: multisampled, each then resolved into its own. */
type Board = { width: number; height: number; framebuffer: WebGLFramebuffer; color: WebGLRenderbuffer; /** Where houses are left out (`leaveOut`), once some have been. */ stencil?: WebGLRenderbuffer };
/** A sheet as it's kept from frame to frame: a texture, and what resolves into it. */
type Paper = { framebuffer: WebGLFramebuffer; texture: WebGLTexture };
/** Something drawn aside, to be laid over the map at a strength. */
export type StreetSheet = { texture: WebGLTexture; strength: number };

/** The texture unit a sheet is read from: one the maps leave alone. */
const sheetUnit = 5;
/** How long sheets are kept for the next fade, in milliseconds: some megabytes each. */
const sheetsKept = 3000;

export class StreetPainter {
  private meshes = new Map<StreetGroup, Map<string, Uploaded>>();
  private program: WebGLProgram;
  private u: Uniforms & { spread: WebGLUniformLocation | null; outline: WebGLUniformLocation | null };
  private roundProgram: WebGLProgram;
  private ru: Uniforms & { sides: WebGLUniformLocation | null };
  /** The rounds' indices, by how many sides, and where each starts in it. */
  private fans: WebGLBuffer;
  private sheetProgram: WebGLProgram;
  private lu: { sheet: WebGLUniformLocation | null; opacity: WebGLUniformLocation | null };
  private emptyVao: WebGLVertexArrayObject;
  private tone: StreetTone = "light";
  /** The colours, by the zoom they were worked out for. */
  private today = { zoom: Number.NaN, rgba: new Float32Array(streetPaints.length * 4) };
  /** Tiles come but not yet faded in: since when (none until those before them are in). */
  private arriving = new Map<string, number | null>();
  /** Tiles come at once, rather than fade in. */
  reducedMotion = false;
  /** Each mesh in view's matrix this frame, kept from frame to frame. */
  private matrices: Float32Array[] = [];
  private board: Board | null = null;
  private papers: Paper[] = [];
  /** How many are drawn on, since the last frame's were laid; and when one last was. */
  private drawnOn = 0;
  private drawnAt = -Infinity;

  constructor(
    private gl: WebGL2RenderingContext,
    /** Always draw on a sheet, multisampled (MapLibre's canvas isn't). */
    private alwaysAside = false,
  ) {
    this.program = link(gl, vertex, fragment);
    this.u = { ...uniformsOf(gl, this.program), spread: gl.getUniformLocation(this.program, "u_spread"), outline: gl.getUniformLocation(this.program, `u_palette[${outlineAt / 4}]`) };
    this.roundProgram = link(gl, roundVertex, fragment);
    this.ru = { ...uniformsOf(gl, this.roundProgram), sides: gl.getUniformLocation(this.roundProgram, "u_sides") };
    this.fans = gl.createBuffer()!;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.fans);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(roundSides.flatMap((sides) => Array.from({ length: sides - 2 }, (_, i) => [0, i + 1, i + 2]).flat())), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    this.sheetProgram = link(gl, sheetVertex, sheetFragment);
    this.lu = { sheet: gl.getUniformLocation(this.sheetProgram, "u_sheet"), opacity: gl.getUniformLocation(this.sheetProgram, "u_opacity") };
    this.emptyVao = gl.createVertexArray()!;
  }

  /** Whether it has anything to draw. */
  get empty() {
    for (const group of this.meshes.values()) if (group.size) return false;
    return true;
  }

  setTone(tone: StreetTone) {
    if (tone === this.tone) return;
    this.tone = tone;
    this.today.zoom = Number.NaN;
  }

  /** A group's meshes: those not given go, those new or changed (another object) are uploaded. */
  set(group: StreetGroup, meshes: readonly StreetMesh[]) {
    const now = this.meshes.get(group);
    this.update(
      group,
      meshes.map((mesh) => mesh.key),
      meshes.filter((mesh) => now?.get(mesh.key)?.given !== mesh),
    );
    for (const mesh of meshes) this.meshes.get(group)!.get(mesh.key)!.given = mesh;
  }

  /** A group's meshes by key: those not listed go, and `fresh` are uploaded in place of any they replace. */
  update(group: StreetGroup, keys: readonly string[], fresh: readonly StreetMesh[]) {
    this.version++;
    let kept = this.meshes.get(group);
    if (!kept) this.meshes.set(group, (kept = new Map()));
    const wanted = new Set(keys);
    for (const [key, uploaded] of kept)
      if (!wanted.has(key)) {
        this.drop(uploaded);
        kept.delete(key);
        if (group === "osm") this.arriving.delete(key);
      }
    for (const mesh of fresh) {
      const before = kept.get(mesh.key);
      if (before) this.drop(before);
      else if (group === "osm") this.arriving.set(mesh.key, null);
      kept.set(mesh.key, this.upload(mesh));
    }
  }

  /** A mesh's buffers made, and how its corners are read from them set. */
  private upload(mesh: StreetMesh): Uploaded {
    const gl = this.gl;
    const buffers: WebGLBuffer[] = [];
    const filled = (target: number, data: ArrayBufferView<ArrayBuffer>) => {
      const buffer = gl.createBuffer()!;
      buffers.push(buffer);
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, data, gl.STATIC_DRAW);
    };
    /** A corner's or a round's place and the rest of its first bytes, as lib/street-mesh.ts lays them. */
    const places = (stride: number, from = 0) => {
      gl.enableVertexAttribArray(0);
      gl.vertexAttribIPointer(0, 2, gl.SHORT, stride, from);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_BYTE, stride, from + 4);
    };
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    filled(gl.ARRAY_BUFFER, mesh.vertices);
    places(cornerBytes);
    if (mesh.spread) {
      filled(gl.ARRAY_BUFFER, mesh.spread);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.BYTE, true, spreadBytes, 0);
    }
    filled(gl.ELEMENT_ARRAY_BUFFER, mesh.indices);
    const rounds: Uploaded["rounds"] = new Map();
    if (mesh.rounds) {
      gl.bindVertexArray(null);
      filled(gl.ARRAY_BUFFER, mesh.rounds.bytes);
      for (const { order, first, count } of mesh.rounds.ranges) {
        const own = gl.createVertexArray()!;
        gl.bindVertexArray(own);
        places(roundBytes, first * roundBytes);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 1, gl.FLOAT, false, roundBytes, first * roundBytes + 8);
        for (const place of [0, 1, 3]) gl.vertexAttribDivisor(place, 1);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.fans);
        const at = new DataView(mesh.rounds.bytes.buffer, mesh.rounds.bytes.byteOffset);
        let reach = 0;
        for (let i = first; i < first + count; i++) reach = Math.max(reach, Math.abs(at.getFloat32(i * roundBytes + 8, true)));
        rounds.set(order, { vao: own, count, reach });
      }
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    const { key, origin, unit, box, zebras, unnamed, razed } = mesh as StreetTileMesh;
    const short = mesh.indices.BYTES_PER_ELEMENT === 2;
    return {
      mesh: { key, origin, unit, box, zebras, unnamed },
      ...(razed && { razed: this.upload(razed.mask) }),
      spreads: Boolean(mesh.spread),
      ...(mesh.outline && { outline: new Float32Array([...[1, 3, 5].map((i) => Number.parseInt(mesh.outline!.slice(i, i + 2), 16) / 255), 1]) }),
      vao,
      buffers,
      type: short ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT,
      byOrder: new Map(mesh.ranges.map(({ order, first, count }) => [order, { from: first * mesh.indices.BYTES_PER_ELEMENT, count }])),
      rounds,
    };
  }

  private drop(uploaded: Uploaded) {
    if (uploaded.razed) this.drop(uploaded.razed);
    this.gl.deleteVertexArray(uploaded.vao);
    for (const { vao } of uploaded.rounds.values()) this.gl.deleteVertexArray(vao);
    for (const buffer of uploaded.buffers) this.gl.deleteBuffer(buffer);
  }

  /** Bumped as a group's meshes come or go. */
  version = 0;
  /** The painted crossings of the streets kept, by their lines on the world, at a zoom that shows them. */
  zebras(zoom: number) {
    if (zoom <= phaseMinZoom.detail) return [];
    return [...(this.meshes.get("osm")?.values() ?? [])].flatMap(({ mesh }) => mesh.zebras ?? []);
  }

  /** Where streets have gone for a plan, by the streets kept, at a zoom they're drawn at: the map's names for them go too. */
  unnamed(zoom: number) {
    if (streetStrength(zoom) <= 0) return [];
    return [...(this.meshes.get("osm")?.values() ?? [])].flatMap(({ mesh }) => mesh.unnamed ?? []);
  }

  /**
   * The tiles of today's streets in view by how strongly they show: those
   * all there, and those just come, fading in together (`fading`: another
   * frame is to follow). Where there's none, the base map is as it is
   * without streets.
   */
  sets(frame: StreetFrame): { sets: StreetSet[]; fading: boolean } {
    const strength = streetStrength(frame.zoom);
    if (strength <= 0) {
      // Come while the map's too far out for them, they're there as it nears.
      this.arriving.clear();
      return { sets: [], fading: false };
    }
    const now = performance.now();
    const fade = this.reducedMotion ? 0 : arrival;
    const settled = new Set<string>();
    const coming = new Set<string>();
    // Those that come as others fade wait for them.
    let since: number | null = null;
    for (const [key, at] of this.arriving) {
      if (at === null) continue;
      if (now - at >= fade) this.arriving.delete(key);
      else since = at;
    }
    if (since === null && this.arriving.size) {
      since = now;
      for (const key of this.arriving.keys()) this.arriving.set(key, now);
    }
    for (const { mesh } of this.inView("osm", frame)) {
      const at = this.arriving.get(mesh.key);
      if (at === undefined) settled.add(mesh.key);
      else if (at !== null) coming.add(mesh.key);
    }
    const share = since === null || !fade ? 1 : (now - since) / fade;
    return {
      sets: [
        { keys: settled, strength },
        { keys: coming, strength: strength * share },
      ].filter(({ keys }) => keys.size),
      fading: this.arriving.size > 0,
    };
  }

  /** Whether today's streets in some tiles have anything on the land, under the base map's water; or, with none given, the plans in view. */
  hasLand(frame: StreetFrame, keys?: ReadonlySet<string>) {
    return this.inView(keys ? "osm" : "plan", frame).some(({ mesh, byOrder }) => (!keys || keys.has(mesh.key)) && [...byOrder.keys()].some((order) => order < 0));
  }

  /** Whether houses give way to a plan in some tiles in view: these are drawn on a sheet that can leave them out (`aside`). */
  razes(frame: StreetFrame, keys: ReadonlySet<string>) {
    return this.inView("osm", frame).some(({ mesh, razed }) => razed && keys.has(mesh.key));
  }
  /** What `draw` draws is left out where those houses stood; only on such a sheet. */
  leaveOut(frame: StreetFrame, keys: ReadonlySet<string>, draw: () => void) {
    const { gl } = this;
    const razed = this.board?.stencil ? this.inView("osm", frame).flatMap(({ mesh, razed }) => (razed && keys.has(mesh.key) ? [razed] : [])) : [];
    if (!razed.length) return draw();
    this.ready();
    gl.enable(gl.STENCIL_TEST);
    gl.stencilFunc(gl.ALWAYS, 1, 1);
    gl.stencilOp(gl.REPLACE, gl.REPLACE, gl.REPLACE);
    gl.colorMask(false, false, false, false);
    this.drawGroup(razed, frame, this.colours(frame), () => true);
    gl.colorMask(true, true, true, true);
    gl.stencilFunc(gl.NOTEQUAL, 1, 1);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    draw();
    gl.disable(gl.STENCIL_TEST);
  }

  /** What of the plans lies on the land, their verges: over all in view, or within some boxes alone (device pixels, from the bottom left). */
  drawPlannedLand(frame: StreetFrame, within?: readonly Box[]) {
    const { gl } = this;
    const shown = this.inView("plan", frame);
    const draw = () => this.drawGroup(shown, frame, this.colours(frame), (order) => partOf(order) === "land", streetStrength(frame.zoom));
    this.ready();
    if (!within) return draw();
    gl.enable(gl.SCISSOR_TEST);
    for (const [x0, y0, x1, y1] of within) {
      if (x1 <= x0 || y1 <= y0) continue;
      gl.scissor(x0, y0, x1 - x0, y1 - y0);
      draw();
    }
    gl.disable(gl.SCISSOR_TEST);
  }

  /** The map's own colours for a street's strips at the zoom: today's, and a plan's within its outline. */
  private colours({ zoom }: StreetFrame) {
    const { today } = this;
    if (today.zoom !== zoom) {
      today.zoom = zoom;
      todayRgba(this.tone, zoom, today.rgba);
    }
    return today.rgba;
  }

  /** Today's streets in some tiles, one part of them. */
  drawToday(frame: StreetFrame, keys: ReadonlySet<string>, part: StreetPart) {
    this.ready();
    this.drawGroup(
      this.inView("osm", frame).filter(({ mesh }) => keys.has(mesh.key)),
      frame,
      this.colours(frame),
      (order) => partOf(order) === part,
    );
  }

  /** The plans and what's picked as they lie over all that's drawn before; `landDrawn`: their verges are already (`drawPlannedLand`). */
  private drawLaidOver(group: StreetGroup, frame: StreetFrame, landDrawn: boolean) {
    this.ready();
    this.drawGroup(this.inView(group, frame), frame, this.colours(frame), (order) => !landDrawn || order >= 0);
  }
  /** Those drawn aside for a frame that shows them at part of their strength; none at their whole. */
  asideOver(frame: StreetFrame, landDrawn = false): StreetSheet[] {
    const strength = streetStrength(frame.zoom);
    if (strength <= 0 || (strength === 1 && !this.alwaysAside)) return [];
    return laidOver.flatMap((group) => (this.inView(group, frame).length ? (this.aside(strength, () => this.drawLaidOver(group, frame, landDrawn)) ?? []) : []));
  }
  /** Draws them over all that's drawn before: laid as they were drawn aside (`sheets`), or at their whole strength. */
  drawOver(frame: StreetFrame, sheets: readonly StreetSheet[] = [], landDrawn = false) {
    for (const sheet of sheets) this.lay(sheet);
    if (!sheets.length && streetStrength(frame.zoom) === 1) for (const group of laidOver) this.drawLaidOver(group, frame, landDrawn);
    this.drawnOn = 0;
    if (this.board && performance.now() - this.drawnAt > sheetsKept) this.dropSheets();
    this.gl.bindVertexArray(null);
  }

  /**
   * Something drawn on a sheet, transparent where nothing is, for `lay` to
   * put over the map at a strength. Leaves the canvas's own framebuffer to
   * be drawn on, blending on (premultiplied) and no vertex array bound; none
   * where a sheet can't be had. `leavesOut`: some of it may be left out
   * (`leaveOut`).
   */
  aside(strength: number, draw: () => void, leavesOut = false): StreetSheet | null {
    if (strength <= 0) return null;
    const { gl } = this;
    const board = this.boardFor(gl.drawingBufferWidth, gl.drawingBufferHeight);
    const paper = board && (this.papers[this.drawnOn] ??= this.newPaper(board));
    if (!board || !paper) return null;
    this.drawnOn++;
    this.drawnAt = performance.now();
    const { width, height } = board;
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, board.framebuffer);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    if (leavesOut) this.stencilOn(board);
    gl.clear(gl.COLOR_BUFFER_BIT | (board.stencil ? gl.STENCIL_BUFFER_BIT : 0));
    draw();
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, board.framebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, paper.framebuffer);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    // Its samples aren't needed again: a phone's GPU needn't write them out.
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, ...(board.stencil ? [gl.STENCIL_ATTACHMENT] : [])]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    return { texture: paper.texture, strength };
  }

  /** Draws at a strength over a map drawn already, as MapLibre's is. */
  through(strength: number, draw: () => void) {
    if (strength <= 0) return;
    const sheet = this.aside(strength, draw);
    if (sheet) this.lay(sheet);
    this.drawnOn = 0;
  }

  /** The context as the streets are drawn with it. */
  private ready() {
    const { gl } = this;
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** A group's meshes in a frame's view, asked for many times over as it's drawn. */
  private inView(group: StreetGroup, frame: StreetFrame) {
    if (this.seen.frame !== frame) this.seen = { frame, by: new Map() };
    let shown = this.seen.by.get(group);
    if (!shown) {
      const [west, north, east, south] = frame.box;
      shown = [...(this.meshes.get(group)?.values() ?? [])].filter(({ mesh: { box } }) => box[2] >= west && box[0] <= east && box[3] >= north && box[1] <= south);
      this.seen.by.set(group, shown);
    }
    return shown;
  }
  private seen: { frame: StreetFrame | null; by: Map<StreetGroup, Uploaded[]> } = { frame: null, by: new Map() };

  /** Meshes' draws in a palette, those of the orders asked for. */
  private drawGroup(shown: Uploaded[], frame: StreetFrame, palette: Float32Array, drawn: (order: number) => boolean, strength = 1) {
    if (!shown.length) return;
    const gl = this.gl;
    const matrices = shown.map((uploaded, index) => {
      const matrix = (this.matrices[index] ??= new Float32Array(16));
      frame.place(uploaded.mesh, matrix);
      return matrix;
    });
    const orders = [...new Set(shown.flatMap(({ byOrder, rounds }) => [...byOrder.keys(), ...rounds.keys()]))].filter(drawn).sort((a, b) => a - b);
    // A mesh without an outline spreads nowhere.
    gl.vertexAttrib2f(2, 0, 0);
    const spread = outlineSpread / 2 ** frame.zoom;
    /** The program in use, and the strength each has been told, with the palette the first time. */
    let program: WebGLProgram | null = null;
    const told = new Map<WebGLProgram, number>();
    const ready = (next: WebGLProgram, u: Uniforms, fade: number) => {
      if (program !== next) gl.useProgram((program = next));
      if (!told.has(next)) gl.uniform4fv(u.palette, palette);
      if (told.get(next) !== fade) gl.uniform1f(u.opacity, fade);
      told.set(next, fade);
    };
    let bound = -1;
    /** The colour outlines are drawn in now: the palette's, where a mesh has none. */
    let outline: Uploaded["outline"];
    for (const order of orders) {
      const fade = strength * (order < 0 ? 1 : Math.max(0, Math.min(1, (frame.zoom - phaseMinZoom[phaseOfOrder(order)]) / phaseFade)));
      if (fade <= 0) continue;
      for (const [index, uploaded] of shown.entries()) {
        const range = uploaded.byOrder.get(order);
        if (!range?.count) continue;
        ready(this.program, this.u, fade);
        if (bound !== index) {
          gl.bindVertexArray(uploaded.vao);
          if (uploaded.outline !== outline) gl.uniform4fv(this.u.outline, (outline = uploaded.outline) ?? palette.subarray(outlineAt, outlineAt + 4));
          gl.uniformMatrix4fv(this.u.matrix, false, matrices[index]);
          if (uploaded.spreads) gl.uniform1f(this.u.spread, spread * uploaded.mesh.unit);
          bound = index;
        }
        gl.drawElements(gl.TRIANGLES, range.count, uploaded.type, range.from);
      }
      for (const [index, { rounds }] of shown.entries()) {
        const own = rounds.get(order);
        if (!own) continue;
        ready(this.roundProgram, this.ru, fade);
        gl.bindVertexArray(own.vao);
        gl.uniformMatrix4fv(this.ru.matrix, false, matrices[index]);
        const round = this.fanAt(own.reach / shown[index].mesh.unit, frame);
        gl.uniform1f(this.ru.sides, round.sides);
        gl.drawElementsInstanced(gl.TRIANGLES, (round.sides - 2) * 3, gl.UNSIGNED_BYTE, round.from, own.count);
        bound = -1;
      }
    }
    gl.bindVertexArray(null);
  }
  /** Rounds' shape at a zoom: as few sides as look round for the broadest of them (world pixels). */
  private fanAt(reach: number, { box }: StreetFrame) {
    const pixels = (reach * this.gl.drawingBufferWidth) / (box[2] - box[0]);
    const enough = pixels > roundness ? Math.PI / Math.acos(1 - roundness / pixels) : 0;
    const sides = roundSides.find((sides) => sides >= enough) ?? roundSides[roundSides.length - 1];
    return { sides, from: roundSides.slice(0, roundSides.indexOf(sides)).reduce((sum, sides) => sum + (sides - 2) * 3, 0) };
  }

  /** A sheet laid over what's on the canvas. */
  lay({ texture, strength }: StreetSheet) {
    const { gl } = this;
    this.ready();
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.useProgram(this.sheetProgram);
    gl.activeTexture(gl.TEXTURE0 + sheetUnit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this.lu.sheet, sheetUnit);
    gl.uniform1f(this.lu.opacity, strength);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  private boardFor(width: number, height: number): Board | null {
    const { gl, board } = this;
    if (board && board.width === width && board.height === height) return board;
    this.dropSheets();
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
    const color = gl.createRenderbuffer();
    const framebuffer = gl.createFramebuffer();
    if (!color || !framebuffer) return null;
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.board = { width, height, framebuffer, color };
    if (ok) return this.board;
    this.dropSheets();
    return null;
  }
  /** The board given a stencil, the first time it's needed. */
  private stencilOn(board: Board) {
    const { gl } = this;
    if (board.stencil) return;
    const stencil = gl.createRenderbuffer();
    if (!stencil) return;
    gl.bindRenderbuffer(gl.RENDERBUFFER, stencil);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number), gl.DEPTH24_STENCIL8, board.width, board.height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, stencil);
    // One the GPU won't draw on: as it was, houses and all.
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, null);
      gl.deleteRenderbuffer(stencil);
    } else board.stencil = stencil;
  }
  private newPaper({ width, height }: Board): Paper {
    const { gl } = this;
    const texture = gl.createTexture()!;
    const framebuffer = gl.createFramebuffer()!;
    gl.activeTexture(gl.TEXTURE0 + sheetUnit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { framebuffer, texture };
  }

  private dropSheets() {
    const { gl, board, papers } = this;
    if (board) {
      gl.deleteFramebuffer(board.framebuffer);
      gl.deleteRenderbuffer(board.color);
      if (board.stencil) gl.deleteRenderbuffer(board.stencil);
    }
    for (const { framebuffer, texture } of papers) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
    }
    this.board = null;
    this.papers = [];
    this.drawnOn = 0;
  }

  destroy() {
    for (const group of this.meshes.values()) for (const uploaded of group.values()) this.drop(uploaded);
    this.meshes.clear();
    this.dropSheets();
    this.gl.deleteVertexArray(this.emptyVao);
    this.gl.deleteProgram(this.program);
    this.gl.deleteProgram(this.roundProgram);
    this.gl.deleteBuffer(this.fans);
    this.gl.deleteProgram(this.sheetProgram);
  }
}


type Uniforms = Record<"matrix" | "palette" | "opacity", WebGLUniformLocation | null>;
const uniformsOf = (gl: WebGL2RenderingContext, program: WebGLProgram): Uniforms => ({
  matrix: gl.getUniformLocation(program, "u_matrix"),
  palette: gl.getUniformLocation(program, "u_palette"),
  opacity: gl.getUniformLocation(program, "u_opacity"),
});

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
    place(mesh: Pick<StreetMesh, "origin" | "unit">, out: Float32Array) {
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
export function mercatorPlace(main: ArrayLike<number>, mesh: Pick<StreetMesh, "origin" | "unit">, out: Float32Array) {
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
