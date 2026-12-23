/**
 * The transit layer's stations, badges, plates and names on the GPU: every
 * station's pill is there from the start, and grows in as the map comes to
 * its zoom; the names and badges placed for the step (places.ts) are
 * written out for the view and half of one around it, and fade as steps
 * change. Two draws: the boxes, then the letters.
 */
import type { StationPoint } from "../../../lib/transit-network";
import { ladderAt, type TransitMode } from "../../../lib/transit";
import type { TransitTone } from "../../../lib/transit-look";
import { type Camera, cornerOf } from "../camera";
import type { Fades } from "../fades";
import { bindTexture, describe, type Layout, type Program, type Px, setPlaces, worldParts } from "../gl";
import type { Mark } from "../label-layer";
import type { Letters, Weight } from "./letters";
import { rgbOf, yearsFrom } from "./lines";
import { haloGrows, laterIn, markPalette, modeOrder, nameHalo, nameHeavy, nameSize, pillBorder, pillScale, pillThicknessAt, ringGrows, strandSpacing, type TransitView } from "./look";
import { type PlacedBadge, type PlacedName, type Placing, stepOf } from "./places";

/** A badge's chips, or a plate's one, laid out: each a box from the badge's middle with letters over it. */
export type Badge = {
  /** The line or stretch it names, for its state and to keep it as steps change. */
  id: number;
  key: string;
  points: readonly number[];
  box: readonly number[];
  spacing: number;
  width: number;
  height: number;
  chips: { x: number; width: number; color: string; edge?: string; texts: { text: string; weight: Weight; size: number; x: number }[]; ink: string }[];
};

/** Names' lines, broken at nine ems. */
export function linesOf(text: string, widthOf: (text: string) => number, size: number) {
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    const last = lines[lines.length - 1];
    if (last && widthOf(`${last} ${word}`) <= 9 * size) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}
const lineHeight = 1.16;

export const boxLayout: Layout = {
  stride: 80,
  attributes: {
    a_world: [4, "FLOAT", 0],
    a_pill: [4, "FLOAT", 16],
    a_box: [4, "FLOAT", 32],
    a_when: [4, "FLOAT", 48],
    a_fade: [2, "FLOAT", 64],
    a_fill: [4, "UNSIGNED_BYTE", 72, true],
    a_edge: [4, "UNSIGNED_BYTE", 76, true],
  },
};
export const letterLayout: Layout = {
  stride: 76,
  attributes: {
    a_world: [4, "FLOAT", 0],
    a_box: [4, "FLOAT", 16],
    a_tex: [4, "FLOAT", 32],
    a_type: [3, "FLOAT", 48],
    a_fade: [2, "FLOAT", 60],
    a_ink: [4, "UNSIGNED_BYTE", 68, true],
    a_halo: [4, "UNSIGNED_BYTE", 72, true],
  },
};
/** Bits a station's ring and halo show by (shaders.ts). */
export const pickedBit = 256;
export const hoveredBit = 512;

/** Instances of a quad, written float by float. */
export class Instances {
  private vao: WebGLVertexArrayObject;
  private buffer: WebGLBuffer;
  private f32 = new Float32Array(1 << 14);
  private u8 = new Uint8Array(this.f32.buffer);
  private at = 0;
  count = 0;

  constructor(
    private gl: WebGL2RenderingContext,
    private program: Program,
    unit: WebGLBuffer,
    private layout: Layout,
  ) {
    this.vao = gl.createVertexArray()!;
    this.buffer = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, unit);
    describe(gl, program, { stride: 8, attributes: { a_unit: [2, "FLOAT", 0] } });
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    describe(gl, program, layout);
    for (const name of Object.keys(layout.attributes)) {
      const at = program.attributes[name];
      if (at !== undefined) gl.vertexAttribDivisor(at, 1);
    }
    gl.bindVertexArray(null);
  }

  start() {
    this.at = 0;
  }
  /** Adds one: its floats, then its two colours. */
  add(floats: readonly number[], colors: readonly [Rgba8, Rgba8]) {
    const size = this.layout.stride / 4;
    if (this.at + size > this.f32.length) {
      const more = new Float32Array(this.f32.length * 2);
      more.set(this.f32);
      this.f32 = more;
      this.u8 = new Uint8Array(more.buffer);
    }
    this.f32.set(floats, this.at);
    this.u8.set(colors[0], (this.at + floats.length) * 4);
    this.u8.set(colors[1], (this.at + floats.length + 1) * 4);
    this.at += size;
  }
  done() {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.f32.subarray(0, this.at), gl.DYNAMIC_DRAW);
    this.count = (this.at * 4) / this.layout.stride;
  }
  draw() {
    if (!this.count) return;
    this.gl.bindVertexArray(this.vao);
    this.gl.drawArraysInstanced(this.gl.TRIANGLE_STRIP, 0, 4, this.count);
    this.gl.bindVertexArray(null);
  }
  destroy() {
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteBuffer(this.buffer);
  }
}

type Rgba8 = readonly [number, number, number, number];
export const bytes = (hex: string, opacity = 1): Rgba8 => {
  const [r, g, b] = rgbOf(hex);
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), Math.round(opacity * 255)];
};
export const clear: Rgba8 = [0, 0, 0, 0];

/** What's placed, kept by what it is and where, to go on showing as steps change. */
type Shown = { shown: boolean; at: number } & ({ name: PlacedName; badge?: undefined } | { badge: PlacedBadge<Badge>; name?: undefined }) & { zoom: number };

/** How the marks show for a frame. */
export type MarksLook = {
  view: TransitView;
  /** The year shown: a station not yet open then doesn't. */
  year: number;
  /** How much of a mode shows, 0 to 1. */
  shows: (mode: TransitMode) => number;
  /** How far all but what's brought out is faded back, and how much shows beside projects. */
  dim: number;
  quiet: number;
};

export class Marks {
  private unit: WebGLBuffer;
  /** Every station's pill, its ring and its halo. */
  private pills: Instances;
  private chips: Instances;
  private letters: Instances;
  private seen = new Map<string, Shown>();
  /** When the last fade ends. */
  private until = 0;
  /** What the badges and names are written out for: the world around the view. */
  around: [number, number, number, number] = [0, 0, 0, 0];
  private stale = true;
  private tone: TransitTone = "light";
  private view: TransitView = "lines";

  constructor(
    private gl: WebGL2RenderingContext,
    private programs: { box: Program; letter: Program },
    private type: Letters,
    private stations: StationPoint[],
    private fades: Fades,
    /** The feature projects' names go by, brought out with the open one's. */
    private titleId: number,
  ) {
    this.unit = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.unit);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.pills = new Instances(gl, programs.box, this.unit, boxLayout);
    this.chips = new Instances(gl, programs.box, this.unit, boxLayout);
    this.letters = new Instances(gl, programs.letter, this.unit, letterLayout);
  }

  /** The tone, and whether corridors are bundles or one line each. */
  setLook(tone: TransitTone, view: TransitView) {
    const bundles = view === "lines";
    if (this.pills.count && tone === this.tone && bundles === (this.view === "lines")) return void (this.view = view);
    this.tone = tone;
    this.view = view;
    this.stale = true;
    const { ground, edge, ink, accent } = markPalette[tone];
    this.pills.start();
    // Halos under rings under every pill.
    for (const [bit, grows, fill, line, width] of [
      [pickedBit, haloGrows, bytes(accent, 0.22), bytes(accent), 2],
      [hoveredBit, ringGrows, bytes(ink, 0.1), bytes(ink, 0.7), 1.5],
      [0, 0, bytes(ground), bytes(edge), 0],
    ] as const)
      for (const station of this.stations) {
        const strands = bundles ? Math.min(station.strands, 8) - 1 : 0;
        this.pills.add(
          [
            ...worldParts(station.x, station.y),
            modeOrder.indexOf(station.mode),
            strands,
            bundles ? Math.max(-8, Math.min(8, station.shift)) : 0,
            (station.bearing * Math.PI) / 180,
            pillScale(station.rank),
            grows,
            width,
            0,
            station.id,
            station.from,
            bit,
            station.opened ? Math.max(1, station.opened - yearsFrom) : 0,
            1,
            -1e9,
          ],
          [fill, line],
        );
      }
    this.pills.done();
  }

  /** The names and badges to show from now, placed for a step: those new fade in, those no longer among them out. */
  show({ names, badges }: Placing<Badge>, zoom: number, now: number) {
    const wanted = new Map<string, Shown>();
    // Kept where it's the same, on the same side.
    for (const name of names) wanted.set(`n${name.name.station.id} ${side(name.x)} ${side(name.y)}`, { shown: true, at: now, name, zoom });
    for (const badge of badges) wanted.set(`b${badge.badge.key} ${badge.x.toFixed(5)} ${badge.y.toFixed(5)}`, { shown: true, at: now, badge, zoom });
    const { seen, fades } = this;
    for (const [key, one] of seen) {
      if (wanted.has(key)) continue;
      if (now >= one.at && !one.shown) seen.delete(key);
      else if (one.shown) {
        one.at = fades.turned(false, fades.opacity(true, one.at, now), now);
        one.shown = false;
        this.until = Math.max(this.until, one.at);
      }
    }
    for (const [key, next] of wanted) {
      const before = seen.get(key);
      next.at = before?.shown ? before.at : fades.turned(true, before ? fades.opacity(false, before.at, now) : 0, now);
      this.until = Math.max(this.until, next.at + fades.length);
      seen.set(key, next);
    }
    this.stale = true;
  }

  /** What the base map's labels are to keep clear of, about the view: the pills and what's placed. */
  marks: Mark[] = [];
  /** The stations' names written there, and the projects'. */
  names: string[] = [];
  titles: string[] = [];

  /** Writes out what's about the view, if it isn't; says whether it did. */
  update(camera: Camera): boolean {
    const { left, top, scale } = cornerOf(camera);
    const view = [left / scale, top / scale, (left + camera.width) / scale, (top + camera.height) / scale];
    const { around } = this;
    if (!this.stale && view[0] >= around[0] && view[1] >= around[1] && view[2] <= around[2] && view[3] <= around[3]) return false;
    this.stale = false;
    // Half a view out, and what's anchored a name's length past that.
    const [w, h] = [(view[2] - view[0]) / 2, (view[3] - view[1]) / 2];
    this.around = [view[0] - w, view[1] - h, view[2] + w, view[3] + h];
    const reach = 160 / scale;
    const near = (x: number, y: number) => x > this.around[0] - reach && y > this.around[1] - reach && x < this.around[2] + reach && y < this.around[3] + reach;
    const { ink, halo, ground } = markPalette[this.tone];
    const [inkBytes, haloBytes, groundBytes] = [bytes(ink), bytes(halo, 0.96), bytes(ground)];
    this.chips.start();
    this.letters.start();
    const marks: Mark[] = [];
    this.names = [];
    this.titles = [];
    const write = (text: string, weight: Weight, size: number, at: readonly number[], x: number, y: number, id: number, fade: readonly [number, number], colors: readonly [Rgba8, Rgba8], haloWidth: number) => {
      const type = this.type.scaleAt(size);
      for (const letter of this.type.line(text, weight, size))
        this.letters.add([...at, x + letter.x, y + letter.y, letter.w, letter.h, ...letter.tex, id, type, haloWidth, ...fade], colors);
    };
    for (const one of this.seen.values()) {
      const fade = [one.shown ? 1 : 0, one.at] as const;
      if (one.name) {
        const { station, height } = one.name.name;
        if (!near(station.x, station.y)) continue;
        const size = nameSize(station.rank, one.zoom);
        const weight = this.heavy(station) ? "heavy" : "light";
        const at = worldParts(station.x, station.y);
        const lines = linesOf(station.name, (text) => this.type.width(text, weight, size), size);
        lines.forEach((line, i) => {
          const y = one.name.y - height / 2 + size * lineHeight * (i + 0.5);
          // A project's is in its status's ink.
          write(line, weight, size, at, one.name.x - this.type.width(line, weight, size) / 2, y, station.title ? this.titleId : station.id, fade, [station.title ? bytes(station.title.ink) : inkBytes, haloBytes], nameHalo);
        });
        if (!one.shown) continue;
        (station.title ? this.titles : this.names).push(station.name);
        const { x, y } = one.name;
        const half = one.name.name.width / 2;
        marks.push([station.x, station.y, x - half, y - height / 2, x + half, y + height / 2]);
      } else {
        const { badge, x, y } = one.badge;
        if (!near(x, y)) continue;
        const at = worldParts(x, y);
        for (const chip of badge.chips) {
          this.chips.add([...at, -1, chip.x, 0, 0, chip.width / 2 + 1.25, badge.height / 2 + 1.25, 4.5, 1.25, badge.id, 0, 0, 0, ...fade], [bytes(chip.color), chip.edge ? bytes(chip.edge) : groundBytes]);
          for (const { text, weight, size, x: tx } of chip.texts) write(text, weight, size, at, chip.x + tx, 0, badge.id, fade, [bytes(chip.ink), clear], 0);
        }
        if (one.shown) marks.push([x, y, -badge.width / 2 - 3, -badge.height / 2 - 3, badge.width / 2 + 3, badge.height / 2 + 3]);
      }
    }
    this.chips.done();
    this.letters.done();
    const zoom = stepOf(camera.zoom);
    for (const station of this.stations) {
      if (zoom < station.from + laterIn(this.view) || !near(station.x, station.y)) continue;
      const half = ((this.view === "lines" ? station.strands - 1 : 0) * strandSpacing(this.view, station.mode, zoom) + pillThicknessAt(station.mode, zoom, this.view)) / 2;
      marks.push([station.x, station.y, -half, -half, half, half]);
    }
    this.marks = marks;
    return true;
  }

  /** Draws them; `states` puts the features' bits in a program's reach. Says whether any is still fading. */
  draw(camera: Camera, px: Px, dpr: number, look: MarksLook, states: (program: Program) => void) {
    const { gl } = this;
    const now = this.fades.now();
    const take = (program: Program) => {
      gl.useProgram(program.program);
      setPlaces(gl, program, camera, px);
      this.fades.set(gl, program.uniforms.u_clock, now);
      gl.uniform1f(program.uniforms.u_dpr, dpr);
      gl.uniform1f(program.uniforms.u_dim, look.dim);
      gl.uniform1f(program.uniforms.u_quiet, look.quiet);
      states(program);
    };
    const { box, letter } = this.programs;
    take(box);
    const { zoom } = camera;
    gl.uniform1f(box.uniforms.u_zoom, zoom - laterIn(look.view));
    gl.uniform1f(box.uniforms.u_year, look.year - yearsFrom);
    gl.uniform4fv(
      box.uniforms.u_modes,
      modeOrder.flatMap((mode) => [strandSpacing(look.view, mode, zoom), pillThicknessAt(mode, zoom, look.view), ladderAt(pillBorder, zoom) * (look.view === "rest" ? 0.8 : 1), look.shows(mode)]),
    );
    this.pills.draw();
    this.chips.draw();
    if (this.letters.count) {
      take(letter);
      bindTexture(gl, 0, this.type.texture, letter.uniforms.u_atlas);
      gl.uniform2f(letter.uniforms.u_atlas_size, this.type.size.width, this.type.size.height);
      for (const halo of [1, 0]) {
        gl.uniform1i(letter.uniforms.u_halo, halo);
        this.letters.draw();
      }
    }
    return now < this.until;
  }

  /** At rest, names are the map's: none written heavier than its own stations'. */
  private heavy = ({ rank }: StationPoint) => this.view !== "rest" && nameHeavy(rank);

  /** How big a name is written, for placing it. */
  measure(station: StationPoint, zoom: number) {
    const size = nameSize(station.rank, zoom);
    const weight = this.heavy(station) ? "heavy" : "light";
    const lines = linesOf(station.name, (text) => this.type.width(text, weight, size), size);
    return { width: Math.max(...lines.map((line) => this.type.width(line, weight, size))), height: lines.length * size * lineHeight };
  }

  destroy() {
    this.pills.destroy();
    this.chips.destroy();
    this.letters.destroy();
    this.gl.deleteBuffer(this.unit);
  }
}

const side = (offset: number) => (Math.abs(offset) < 4 ? 0 : Math.sign(offset));

export const chipSize = 10.5;
export const chipHeight = 15;
/** A line badge (`code~hex` for each line) laid out: a chip each, side by side. */
export function lineBadge(type: Letters, spec: string[], colorOf: (hex: string) => string, textOn: (hex: string) => string): Pick<Badge, "width" | "height" | "chips"> {
  const parts = spec.map((part) => part.split("~"));
  const widths = parts.map(([code]) => Math.max(chipHeight, type.width(code, "badge", chipSize) + 8));
  const between = 2;
  const width = widths.reduce((sum, w) => sum + w, 0) + between * (parts.length - 1);
  let x = -width / 2;
  const chips = parts.map(([code, hex], i) => {
    const color = colorOf(`#${hex}`);
    const chip = { x: x + widths[i] / 2, width: widths[i], color, ink: textOn(color), texts: [{ text: code, weight: "badge" as const, size: chipSize, x: -type.width(code, "badge", chipSize) / 2 }] };
    x += widths[i] + between;
    return chip;
  });
  return { width, height: chipHeight, chips };
}

/** A name in a colour, on the map's ground, edged. */
export function tag(type: Letters, text: string, ink: string, ground: string): Pick<Badge, "width" | "height" | "chips"> {
  const size = 11;
  const width = type.width(text, "badge", size) + 11;
  return { width, height: 16, chips: [{ x: 0, width, color: ground, edge: ink, ink, texts: [{ text, weight: "badge", size, x: -(width - 11) / 2 }] }] };
}

/** A plate with a number and its unit, on its colour. */
export function plate(type: Letters, number: string, unit: string, color: string, textOn: (hex: string) => string): Pick<Badge, "width" | "height" | "chips"> {
  const [size, small, space] = [10.5, 8.5, 2.5];
  const [numberWidth, unitWidth] = [type.width(number, "badge", size), type.width(unit, "light", small)];
  const text = numberWidth + space + unitWidth;
  const width = text + 10;
  return {
    width,
    height: chipHeight,
    chips: [
      {
        x: 0,
        width,
        color,
        ink: textOn(color),
        texts: [
          { text: number, weight: "badge", size, x: -text / 2 },
          { text: unit, weight: "light", size: small, x: -text / 2 + numberWidth + space },
        ],
      },
    ],
  };
}
