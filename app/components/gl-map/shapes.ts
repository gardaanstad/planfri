/**
 * The projects (and what else is drawn as they are: OpenStreetMap's
 * candidates, a bus's route): their shapes uploaded once each, drawn by the
 * strokes given, and their dots over them.
 */
import earcut from "earcut";
import { floatLineStride, LineStrip } from "../../lib/line-strip";
import { type Band, bandWidth } from "./band";
import { type Changes, heard } from "./changes";
import { type Camera, cornerOf } from "./camera";
import type { GroundDashes } from "./dashes";
import { drawRange, dropMesh, type Layout, makeMesh, type Mesh, premultiply, type Program, type Px, quadCorners, Quads, type Rgba, setPlaces, worldParts } from "./gl";
import { lineLook, Looks } from "./looks";
import { dotSizeAt, type Size, sizeAt, strengthNow } from "./sizes";

/**
 * A project's shape: its points on the world (zoom 0's pixels, x and y in
 * turn), an area's ring closed on itself. `key` names it: a key's points are
 * uploaded once, and drawn by the strokes naming it.
 */
export type Geometry = { key: string; area: boolean; points: readonly number[] | Float64Array };

/** One stroke or fill of a project's shape, in the order drawn (project-paint.ts). */
export type ProjectStroke = {
  key: string;
  fill: boolean;
  color: Rgba;
  opacity: number;
  /** How strong it is instead while it's to step back, for a project that's open. */
  aside?: number;
  /** In CSS pixels, by the zoom where it's a ladder; a district band's follows the zoom its own way (`band`). */
  width: Size;
  /** An outline, two lines with nothing drawn between them: how far apart they are inside. */
  inner?: Size;
  /** Gone on the way from one zoom to another: what the map has of its own closer in. */
  until?: readonly [from: number, to: number];
  /** Coming on the way from one zoom to another: too fine to be read farther out. */
  since?: readonly [from: number, to: number];
  /** On and off in CSS pixels, held to the ground between whole zooms (dashes.ts). */
  dashes?: [number, number];
  join: "round" | "miter";
  cap: "round" | "butt";
  /** A district's band: its width and its offset inward follow the zoom. */
  band?: Band;
  /** The base map's names keep clear of it (`linesUp`). */
  clear?: boolean;
};

/** How far on the way from one zoom to another, 0 to 1. */
const along = ([from, to]: readonly [from: number, to: number], zoom: number) => Math.max(0, Math.min(1, (zoom - from) / (to - from)));

/** A project's dot, as MapLibre's circles: a disc ringed by its stroke, at its place on the world. */
export type ProjectDot = {
  x: number;
  y: number;
  color: Rgba;
  opacity: number;
  /** As a stroke's. */
  aside?: number;
  radius: number;
  strokeColor: Rgba;
  strokeWidth: number;
};

/** A shape on the GPU, its points from an origin in `shapeUnits`: its fill, and its lines by their joins and caps, made as they're first drawn. */
type Shape = {
  origin: [number, number];
  /** Its extent on the world (zoom 0's pixels): what lies out of the view isn't drawn. */
  box: [number, number, number, number];
  points: Float64Array;
  area: boolean;
  strips: Map<string, Mesh | null>;
  fill: Mesh | null;
};
/** A line drawn now, for the base map's names to keep clear of (label-layer.ts): its points as its shape has them, and half its width in CSS pixels. */
export type LineUp = Pick<Shape, "origin" | "box" | "points"> & { half: number };
/** A shape's units: 65536ths of zoom 0's pixel. */
export const shapeUnits = 65536;
/** How long a district's band may run past a sharp corner, in half its widths; past it, the corner's cut off. */
const longestMiter = 4;

const fillLayout: Layout = { stride: 8, attributes: { a_pos: [2, "FLOAT", 0] } };
export const floatLineLayout: Layout = { stride: floatLineStride, attributes: { a_pos: [2, "FLOAT", 0], a_extrude: [4, "SHORT", 8], a_distance: [1, "FLOAT", 16] } };
const dotLayout: Layout = {
  stride: 72,
  attributes: { a_world: [4, "FLOAT", 0], a_corner: [2, "FLOAT", 16], a_color: [4, "FLOAT", 24], a_stroke: [4, "FLOAT", 40], a_style: [4, "FLOAT", 56] },
};

export class ShapeLayer {
  private shapes = new Map<string, Shape>();
  private strokes: ProjectStroke[] = [];
  private given: ProjectDot[] = [];
  /** A project's open: the others step back. */
  private stepBack = false;
  private looks: Looks;
  private dots: Quads;

  constructor(
    private gl: WebGL2RenderingContext,
    private programs: { fill: Program; line: Program; dot: Program },
  ) {
    this.looks = new Looks(gl);
    this.dots = new Quads(gl, programs.dot, dotLayout);
  }

  /** Strokes and dots given to draw. */
  get size() {
    return this.strokes.length + this.dots.count / 6;
  }

  /** The shapes there are, by their keys, and those new among them, uploaded: a key no longer named is let go. */
  setGeometries(keys: string[], geometries: Geometry[]) {
    const wanted = new Set(keys);
    for (const [key, { strips, fill }] of this.shapes)
      if (!wanted.has(key)) {
        for (const mesh of [...strips.values(), fill]) dropMesh(this.gl, mesh);
        this.shapes.delete(key);
      }
    for (const { key, area, points: world } of geometries) {
      if (this.shapes.has(key) || world.length < 4) continue;
      const origin: Shape["origin"] = [world[0], world[1]];
      const box: Shape["box"] = [Infinity, Infinity, -Infinity, -Infinity];
      const points = new Float64Array(world.length);
      let turn = 0;
      for (let i = 0; i < world.length; i += 2) {
        points[i] = (world[i] - origin[0]) * shapeUnits;
        points[i + 1] = (world[i + 1] - origin[1]) * shapeUnits;
        if (i) turn += points[i - 2] * points[i + 1] - points[i] * points[i - 1];
        box[0] = Math.min(box[0], world[i]);
        box[1] = Math.min(box[1], world[i + 1]);
        box[2] = Math.max(box[2], world[i]);
        box[3] = Math.max(box[3], world[i + 1]);
      }
      // Rings turn clockwise on screen, as MapLibre's tiler turns them: a
      // district's band, offset to the right, lies inside. (The first point
      // is the origin, so the ring's closing adds nothing to its turn.)
      if (area && turn < 0)
        for (let i = 0, j = points.length - 2; i < j; i += 2, j -= 2) {
          [points[i], points[j]] = [points[j], points[i]];
          [points[i + 1], points[j + 1]] = [points[j + 1], points[i + 1]];
        }
      const fill =
        area && points.length >= 6
          ? makeMesh(this.gl, this.programs.fill, fillLayout, { vertices: new Float32Array(points).buffer, indices: new Uint32Array(earcut(points, undefined, 2)) })
          : null;
      this.shapes.set(key, { origin, box, points, area, strips: new Map(), fill });
    }
  }

  /** A shape's line with its joins and caps, made as it's first drawn. */
  private stripOf(shape: Shape, join: ProjectStroke["join"], cap: ProjectStroke["cap"]) {
    const key = `${join}|${cap}`;
    let mesh = shape.strips.get(key);
    if (mesh === undefined) {
      const strip = new LineStrip(true);
      strip.add(shape.points, shape.points.length, join, cap, longestMiter, shape.area);
      shape.strips.set(key, (mesh = makeMesh(this.gl, this.programs.line, floatLineLayout, strip.done())));
    }
    return mesh;
  }

  /** What's drawn, lowest first, as it changed: the shapes' strokes and fills, then the dots. */
  setDraws(strokes: Changes<ProjectStroke> | null, given: Changes<ProjectDot> | null, stepBack: boolean) {
    if (strokes) this.strokes = heard(this.strokes, strokes);
    const turned = stepBack !== this.stepBack;
    this.stepBack = stepBack;
    if (!given && !turned) return;
    const dots = (this.given = given ? heard(this.given, given) : this.given);
    // Six vertices a dot: its place on the world; the corner; its colour and
    // its stroke's; its radius, stroke width, opacity and its stroke's.
    const floats = dotLayout.stride / 4;
    const data = new Float32Array(dots.length * 6 * floats);
    let o = 0;
    for (const { x, y, color, strokeColor, radius, strokeWidth, ...strengths } of dots) {
      const opacity = strengthNow(strengths, stepBack);
      const dot = [...worldParts(x, y), 0, 0, ...color, ...strokeColor, radius, strokeWidth, opacity, opacity];
      for (let c = 0; c < 12; c += 2, o += floats) {
        data.set(dot, o);
        data[o + 4] = quadCorners[c];
        data[o + 5] = quadCorners[c + 1];
      }
    }
    this.dots.set(data);
  }

  /** The lines drawn that names keep clear of, and a name for them all, the same while they are. */
  linesUp(): { lines: LineUp[]; name: string } {
    const halves = new Map<Shape, number>();
    const keys: string[] = [];
    for (const { key, clear, width } of this.strokes) {
      const shape = clear && this.shapes.get(key);
      if (!shape) continue;
      if (!halves.has(shape)) keys.push(key);
      // Its casing too.
      halves.set(shape, Math.max(halves.get(shape) ?? 0, sizeAt(width, 13) / 2 + 1));
    }
    return { lines: [...halves].map(([{ origin, box, points }, half]) => ({ origin, box, points, half })), name: keys.sort().join(" ") };
  }

  /** The dots: over the map's names and signs, as its own signs are. */
  drawDots(camera: Camera, px: Px, dpr: number) {
    if (!this.dots.count) return;
    const { gl } = this;
    const { dot } = this.programs;
    gl.useProgram(dot.program);
    setPlaces(gl, dot, camera, px);
    gl.uniform1f(dot.uniforms.u_dpr, dpr);
    gl.uniform1f(dot.uniforms.u_size, dotSizeAt(camera.zoom));
    this.dots.draw();
  }

  /** The shapes: in the map, under its names. */
  drawStrokes(camera: Camera, px: Px, dpr: number, dashes: GroundDashes) {
    const { gl } = this;
    const { left, top, scale } = cornerOf(camera);
    const zoom = camera.zoom - 1;
    // The view on the world, wide enough for the widest stroke past a shape's edge.
    const x0 = (left - 32) / scale;
    const y0 = (top - 32) / scale;
    const x1 = (left + camera.width + 32) / scale;
    const y1 = (top + camera.height + 32) / scale;
    // Those in view and what they look like now, a row each.
    const drawn: { shape: Shape; mesh: Mesh; fill: boolean }[] = [];
    for (const stroke of this.strokes) {
      const { key, fill, join, cap, band, width, inner, until, since, color, dashes: pattern } = stroke;
      const shape = this.shapes.get(key);
      if (!shape || shape.box[2] < x0 || shape.box[0] > x1 || shape.box[3] < y0 || shape.box[1] > y1) continue;
      const wide = band ? bandWidth(band, 1, zoom) : sizeAt(width, camera.zoom);
      const strength = strengthNow(stroke, this.stepBack) * (until ? 1 - along(until, camera.zoom) : 1) * (since ? along(since, camera.zoom) : 1);
      if ((!fill && wide <= 0) || strength <= 0) continue;
      const mesh = fill ? shape.fill : this.stripOf(shape, join, cap);
      if (!mesh) continue;
      const ink = premultiply(color, strength);
      this.looks.set(
        drawn.length,
        fill ? ink : lineLook(ink, wide, dpr, { round: cap === "round", offset: band ? bandWidth(band, 0.5, zoom) : inner === undefined ? 0 : -Math.max(0.01, sizeAt(inner, camera.zoom) / 2), dashes: dashes.values(pattern) }),
      );
      drawn.push({ shape, mesh, fill });
    }
    const perUnit = scale / shapeUnits;
    // Programs switched only where the strokes' kind changes: hundreds a frame otherwise.
    let current: Program | null = null;
    for (const [row, { shape, mesh, fill }] of drawn.entries()) {
      const program = fill ? this.programs.fill : this.programs.line;
      if (current !== program) {
        current = program;
        gl.useProgram(program.program);
        this.looks.use(program.uniforms);
        gl.uniform2f(program.uniforms.u_scale, perUnit * px[0], perUnit * px[1]);
        gl.uniform2fv(program.uniforms.u_px, px);
        gl.uniform1f(program.uniforms.u_per_unit, perUnit);
      }
      gl.bindVertexArray(mesh.vao);
      gl.uniform2f(program.uniforms.u_offset, (shape.origin[0] * scale - left) * px[0] - 1, 1 + (shape.origin[1] * scale - top) * px[1]);
      gl.uniform1i(program.uniforms.u_look, row);
      drawRange(gl, mesh);
    }
    gl.bindVertexArray(null);
  }
}
