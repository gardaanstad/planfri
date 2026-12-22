/**
 * The transit layer's live vehicles, drawn last in the map's own frames, so
 * they stand on their lines however the map moves: drawn by the page on a
 * canvas of their own, they came a frame before or after the lines whenever
 * either thread was busy. The page places them (transit-vehicles.ts) and
 * says where each is going and when; each is one instance of a quad, glided
 * and turned by the GPU, so a frame is one draw however many there are, and
 * changes nothing but the clock. Their line codes, close in, are the
 * badges' and letters' (marks.ts), placed anew each frame.
 *
 * MapLibre's map, the fallback, has them drawn in its context
 * (map-transit.ts), on their own (`Vehicles.alone`).
 */
import { textOn, transitModeColors, transitModeColorsDark } from "../../../lib/transit";
import { type Drawn, legAt, lengthsOf, spacingAt } from "../../transit-vehicle-glide";
import { codesIn, codeZoom, kindAt, kindsAt, liesOn, shapeAt, shows } from "../../transit-vehicle-shape";
import { type Camera, cornerOf } from "../camera";
import { Fades } from "../fades";
import { bindTexture, compile, newTexture, type Program, type Px, setPlaces, worldParts } from "../gl";
import { Letters } from "./letters";
import { rgbOf } from "./lines";
import { boxLayout, bytes, chipHeight, chipSize, clear, Instances, letterLayout } from "./marks";
import * as shaders from "./shaders";
import { vehicleFragment, vehicleVertex } from "./vehicle-shaders";

/** The vehicles to draw, in order, the last on top; and when the page's clock, which their times are by, began (`performance.timeOrigin`). */
export type VehiclesShow = { items: Drawn[]; origin: number };

type Tone = "light" | "dark";
/** What parts a vehicle from what's under it: the map's tone (`--map-halo`). */
const halos: Record<Tone, string> = { light: "#ffffff", dark: "#0c0c0c" };

/** Floats per vehicle: path, motion, colour, shift, and how it lies. */
const stride = 20;

/** What the line codes are drawn with: the marks' own programs and letters, or, alone, some like them. */
type Codes = { box: Program; letter: Program; letters: Letters; states: (program: Program) => void; fades: Fades };

export class Vehicles {
  private items: Drawn[] = [];
  /** What the page's clock says less this scope's. */
  private ahead = 0;
  private program: Program | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private instances: WebGLBuffer | null = null;
  private codes: (Codes & { chips: Instances; type: Instances }) | null = null;
  /** What the GPU has of each, and when each comes to the end of its leg, if there's another. */
  private data = new Float32Array(0);
  private legEnds = new Float64Array(0);
  private nextLeg = Infinity;
  /** When the last to glide is there. */
  private until = 0;
  /** What they're written from: a point near the view (as whole world coordinates, 32-bit floats would blur them), the zoom, which spaces the strands, and the tone. */
  private written = { x: 0, y: 0, zoom: NaN, tone: "light" as Tone };
  /** Times are from here, for the shader's floats to hold. */
  private epoch = performance.now();
  private gone = false;
  /** How many it drew last. */
  drawn = 0;

  constructor(
    private gl: WebGL2RenderingContext,
    onChange: () => void,
  ) {
    // Asked for before it's done, a program holds the thread up, for up to
    // half a second on a phone: it's looked for until the browser has it.
    const linked = compile(gl, vehicleVertex, vehicleFragment);
    const parallel = gl.getExtension("KHR_parallel_shader_compile");
    const asked = performance.now();
    const look = () => {
      if (this.gone) return;
      if (parallel && performance.now() - asked < 4000 && !linked.done(parallel.COMPLETION_STATUS_KHR)) return void setTimeout(look, 30);
      this.make(linked());
      onChange();
    };
    if (parallel) setTimeout(look, 30);
    else look();
  }

  /** On a map this renderer doesn't draw, with programs and letters of their own. */
  static alone(gl: WebGL2RenderingContext, onChange: () => void) {
    const vehicles = new Vehicles(gl, onChange);
    const [box, letter] = [compile(gl, shaders.boxVertex, shaders.boxFragment), compile(gl, shaders.letterVertex, shaders.letterFragment)];
    void Letters.on(gl).then((letters) => {
      if (vehicles.gone) return;
      // Nothing's brought out or picked: no bits set.
      const states = newTexture(gl, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, 1024, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array(1024));
      vehicles.write({ box: box(), letter: letter(), letters, fades: new Fades(), states: ({ uniforms }) => bindTexture(gl, 5, states, uniforms.u_states) });
      onChange();
    });
    return vehicles;
  }

  /** Has its line codes written with these. */
  write(codes: Codes) {
    const { gl } = this;
    const unit = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, unit);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.codes = { ...codes, chips: new Instances(gl, codes.box, unit, boxLayout), type: new Instances(gl, codes.letter, unit, letterLayout) };
  }

  private make(program: Program) {
    const { gl } = this;
    this.program = program;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.instances = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    for (const location of [1, 2, 3, 4, 5]) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 4, gl.FLOAT, false, stride * 4, (location - 1) * 16);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);
  }

  show({ items, origin }: VehiclesShow) {
    this.items = items;
    this.ahead = performance.timeOrigin - origin;
    this.until = items.reduce((until, { start, glide }) => Math.max(until, start + glide), 0);
    this.written.zoom = NaN;
  }

  /** Whether any is still on its way. */
  get gliding() {
    return performance.now() + this.ahead < this.until;
  }

  /** On the dark map, trains wear their lines' lifted blue (transit.ts). */
  private colorOf({ color }: Drawn) {
    return this.written.tone === "dark" && color === transitModeColors.rail ? transitModeColorsDark.rail! : color;
  }

  /** Writes one: the leg it's on, which the GPU glides it along, how it lies on it, and how it looks. */
  private put(item: Drawn, i: number, now: number) {
    const { data, legEnds, written } = this;
    const { path, shifts } = item;
    const { leg, begin, end } = legAt(item, now);
    const to = Math.min(leg + 1, path.length / 2 - 1);
    legEnds[i] = to < path.length / 2 - 1 && end > now ? end : Infinity;
    const lies = liesOn(item, leg, written.zoom);
    const scale = 2 ** written.zoom;
    const k = shifts ? spacingAt(item, written.zoom) : 0;
    data.set(
      [
        path[leg * 2] - written.x,
        path[leg * 2 + 1] - written.y,
        path[to * 2] - written.x,
        path[to * 2 + 1] - written.y,
        (begin - this.epoch - this.ahead) / 1000,
        Math.max(0, end - begin) / 1000,
        kindAt(item.kind),
        (item.open ? 1 : 0) + (item.pointed ? 2 : 0) + (lies ? 0 : 4) + (item.glide > 0 && item.start + item.glide > now ? 8 : 0) + (item.track?.way === 0 ? 16 : 0),
        ...rgbOf(this.colorOf(item)),
        item.faded ? 0.25 : 1,
        shifts ? shifts[leg * 2] * k : 0,
        shifts ? shifts[leg * 2 + 1] * k : 0,
        shifts ? shifts[to * 2] * k : 0,
        shifts ? shifts[to * 2 + 1] * k : 0,
        ((lies?.[0].facing ?? 0) * Math.PI) / 180,
        ((lies?.[1].facing ?? 0) * Math.PI) / 180,
        (lies?.[0].bow ?? 0) * scale,
        (lies?.[1].bow ?? 0) * scale,
      ],
      i * stride,
    );
  }

  /** Has the GPU hold them as they are: all of them as they, the zoom or the tone change, else those come to the end of a leg, who set off on the next. */
  private upload(camera: Camera, tone: Tone, now: number) {
    const { gl, items, written } = this;
    const all = written.zoom !== camera.zoom || written.tone !== tone;
    if (!all && now < this.nextLeg) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    if (all) {
      this.written = { x: camera.x, y: camera.y, zoom: camera.zoom, tone };
      if (this.data.length !== items.length * stride) {
        this.data = new Float32Array(items.length * stride);
        this.legEnds = new Float64Array(items.length);
      }
      items.forEach((item, i) => this.put(item, i, now));
      gl.bufferData(gl.ARRAY_BUFFER, this.data, gl.DYNAMIC_DRAW);
    } else
      this.legEnds.forEach((end, i) => {
        if (end > now) return;
        this.put(items[i], i, now);
        gl.bufferSubData(gl.ARRAY_BUFFER, i * stride * 4, this.data, i * stride, stride);
      });
    this.nextLeg = this.legEnds.reduce((next, end) => Math.min(next, end), Infinity);
  }

  /**
   * Draws them. How long until they're to be drawn again, in milliseconds,
   * should nothing else change: until the fastest has gone `step` CSS
   * pixels. Those placed by their timetables glide for seconds, a pixel or
   * two a second, and need a few frames a second at most. Infinity once all
   * stand still.
   */
  draw(camera: Camera, px: Px, dpr: number, tone: Tone, step: number): number {
    const { gl, items, program } = this;
    this.drawn = program ? items.length : 0;
    if (!program || !items.length) return Infinity;
    const now = performance.now() + this.ahead;
    this.upload(camera, tone, now);
    const { left, top, scale } = cornerOf(camera);
    const { uniforms: u } = program;
    gl.useProgram(program.program);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(u.u_offset, (this.written.x * scale - left) * dpr, (this.written.y * scale - top) * dpr);
    gl.uniform1f(u.u_scale, scale * dpr);
    gl.uniform2f(u.u_canvas, camera.width * dpr, camera.height * dpr);
    gl.uniform1f(u.u_ratio, dpr);
    gl.uniform1f(u.u_now, (now - this.ahead - this.epoch) / 1000);
    gl.uniform4fv(u.u_kinds, kindsAt(camera.zoom));
    gl.uniform1f(u.u_shape, shapeAt(camera.zoom));
    gl.uniform4f(u.u_foam, 1, 1, 1, tone === "dark" ? 0.35 : 0.85);
    gl.uniform3fv(u.u_halo, rgbOf(halos[tone]));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, items.length);
    gl.bindVertexArray(null);
    this.drawCodes(camera, px, dpr, tone, now);
    if (now >= this.until) return Infinity;
    let fastest = 0;
    for (const item of items) {
      if (item.glide <= 0 || now >= item.start + item.glide || !shows(item, camera.zoom)) continue;
      fastest = Math.max(fastest, lengthsOf(item.path).at(-1)! / item.glide);
    }
    return fastest > 0 ? Math.min(1000, step / (fastest * scale)) : 1000;
  }

  private drawCodes(camera: Camera, px: Px, dpr: number, tone: Tone, now: number) {
    const { gl, codes } = this;
    if (!codes || camera.zoom < codeZoom) return;
    const { chips, type, letters, box, letter, fades } = codes;
    const widthOf = (code: string) => letters.width(code, "badge", chipSize) + 9;
    const placed = codesIn(this.items, now, { ...cornerOf(camera), ...camera }, widthOf);
    if (!placed.length) return;
    const { left, top, scale } = cornerOf(camera);
    const halo = bytes(halos[tone]);
    chips.start();
    type.start();
    // Up since long ago.
    const fade = [1, -1e9] as const;
    for (const { item, x, y, width } of placed) {
      const at = worldParts((x + left) / scale, (y + top) / scale);
      const fill = this.colorOf(item);
      chips.add([...at, -1, width / 2, 0, 0, width / 2 + 1.25, chipHeight / 2 + 1.25, 5, 1.25, 0, 0, 0, 0, ...fade], [bytes(fill), halo]);
      const ink = bytes(textOn(fill));
      const size = letters.scaleAt(chipSize);
      for (const one of letters.line(item.code, "badge", chipSize)) type.add([...at, 4.5 + one.x, one.y, one.w, one.h, ...one.tex, 0, size, 0, ...fade], [ink, clear]);
    }
    chips.done();
    type.done();
    const take = (program: Program) => {
      gl.useProgram(program.program);
      setPlaces(gl, program, camera, px);
      fades.set(gl, program.uniforms.u_clock, fades.now());
      gl.uniform1f(program.uniforms.u_dpr, dpr);
      gl.uniform1f(program.uniforms.u_dim, 0);
      gl.uniform1f(program.uniforms.u_quiet, 1);
      codes.states(program);
    };
    take(box);
    chips.draw();
    take(letter);
    bindTexture(gl, 0, letters.texture, letter.uniforms.u_atlas);
    gl.uniform2f(letter.uniforms.u_atlas_size, letters.size.width, letters.size.height);
    gl.uniform1i(letter.uniforms.u_halo, 0);
    type.draw();
  }

  destroy() {
    this.gone = true;
    const { gl, codes } = this;
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.instances);
    if (this.program) gl.deleteProgram(this.program.program);
    codes?.chips.destroy();
    codes?.type.destroy();
  }
}
