/**
 * Draws the transit layer's live vehicles as a layer of the map's own
 * (MapLibre's custom layer), over the transit diagram and under the
 * candidates and projects. Each vehicle is one instance of a quad, so a
 * frame is one draw call however many there are, and the GPU works out
 * each one's glide to where it last reported from where it set off, where
 * it's going and when: while vehicles move, a frame changes nothing but
 * the clock. While the map stands still, it's drawn again only as often as
 * the fastest vehicle moves half a device pixel. Line codes, shown only
 * close in where few vehicles fit, go on a 2D canvas over the map, leaving
 * out any that would overlap another.
 *
 * A vehicle glides along a way of one or more legs (the track round a
 * curve, see transit-snap.ts) at an even speed: the GPU is handed the leg
 * it's on, and the next as it comes to it. One on a bundle of strands sits
 * on its own, shifted sideways as far as the strands are spaced at the
 * map's zoom.
 */
import type maplibregl from "maplibre-gl";
import {
  ladderAt,
  textOn,
  type TransitMode,
  transitModeColors,
  transitModeColorsDark,
  transitStrandSpacing,
} from "../lib/transit";
import { bearingOf, worldPoint } from "../lib/transit-snap";
import { mapAlive, zoomOf } from "./map-view";

/** Buses show from this zoom, their arrows from the next. */
export const busZoom = 13;
const busArrowZoom = 14;
/** Line codes show beside vehicles from this zoom, beside buses from the next. */
const codeZoom = 15;
const busCodeZoom = 16;

/** One vehicle as drawn. */
export type Drawn = {
  /**
   * The way it glides, in world pixels at zoom 0 (the world 256 wide): x, y pairs from
   * where it set off to where it's going, at an even speed; one pair where
   * it stands.
   */
  path: number[];
  /** Each point's shift sideways, in strands of `strands`' spacing, as x, y pairs; null for none. */
  shifts: number[] | null;
  strands: TransitMode | null;
  /** When it set off, by `performance.now()`, and how long it takes to get there. */
  start: number;
  glide: number;
  /** Degrees clockwise from north, if known: where it stands, or all the way unless it turns. */
  bearing: number | null;
  /** Turning with its way as it glides: 1 facing along it, -1 facing back (backing up), 0 not. */
  turns: 1 | -1 | 0;
  bus: boolean;
  /** `#rrggbb`, and the ink its code is written in on it. */
  color: string;
  ink: string;
  code: string;
  faded: boolean;
  open: boolean;
};

const lengths = new WeakMap<number[], Float64Array>();
/** How far along its path each point is. */
function lengthsOf(path: number[]) {
  let known = lengths.get(path);
  if (!known) {
    known = new Float64Array(path.length / 2);
    for (let i = 1; i < known.length; i++)
      known[i] = known[i - 1] + Math.hypot(path[i * 2] - path[i * 2 - 2], path[i * 2 + 1] - path[i * 2 - 1]);
    lengths.set(path, known);
  }
  return known;
}

/** The leg a vehicle is on at `now`, and when it set off on it and comes to its end. */
function legAt(item: Drawn, now: number) {
  const along = lengthsOf(item.path);
  const last = along.length - 1;
  const total = along[last];
  const f = item.glide > 0 ? Math.min(1, Math.max(0, (now - item.start) / item.glide)) : 1;
  // There: at the end of the last leg.
  if (!last || total <= 0 || f >= 1) {
    const end = item.start + Math.max(0, item.glide);
    return { leg: Math.max(0, last - 1), begin: end, end };
  }
  const at = f * total;
  // Past legs without length, too, where only the shift steps.
  let leg = 0;
  while (leg < last - 1 && along[leg + 1] <= at) leg++;
  const time = (distance: number) => item.start + (item.glide * distance) / total;
  return { leg, begin: time(along[leg]), end: time(along[leg + 1]) };
}

/**
 * Where a vehicle is at `now`: on its path, in world pixels at zoom 0, and
 * its shift sideways, in strands.
 */
export function placeOf(item: Drawn, now: number): [x: number, y: number, sx: number, sy: number] {
  const { path, shifts } = item;
  const { leg, begin, end } = legAt(item, now);
  const b = Math.min(leg + 1, path.length / 2 - 1);
  const t = end > begin ? Math.min(1, Math.max(0, (now - begin) / (end - begin))) : now >= end ? 1 : 0;
  const mix = (list: number[], k: number) => list[leg * 2 + k] + (list[b * 2 + k] - list[leg * 2 + k]) * t;
  return [mix(path, 0), mix(path, 1), shifts ? mix(shifts, 0) : 0, shifts ? mix(shifts, 1) : 0];
}

/**
 * Whether vehicles ride their corridor's middle rather than their own
 * strands: the speed view draws each corridor as one line.
 */
let collapsed = false;
export function collapseVehicleStrands(on: boolean) {
  collapsed = on;
}

/** How far apart a vehicle's strands are at a zoom, in CSS pixels. */
const spacingAt = (item: Drawn, zoom: number) =>
  item.strands && !collapsed ? ladderAt(transitStrandSpacing(item.strands), zoom) : 0;

/**
 * Where a vehicle is drawn at `now`, in world pixels at zoom 0: shifted
 * onto its strand as the map spaces them at `zoom`.
 */
export function positionOf(item: Drawn, now: number, zoom: number): [number, number] {
  const [x, y, sx, sy] = placeOf(item, now);
  const k = spacingAt(item, zoom) / 2 ** zoom;
  return [x + sx * k, y + sy * k];
}

/** Where a vehicle ends up, as `positionOf`. */
function endOf(item: Drawn, zoom: number): [number, number] {
  const { path, shifts } = item;
  const i = path.length - 2;
  const k = shifts ? spacingAt(item, zoom) / 2 ** zoom : 0;
  return [path[i] + (shifts ? shifts[i] * k : 0), path[i + 1] + (shifts ? shifts[i + 1] * k : 0)];
}

// In CSS pixels. A dot: its colour's radius (half its width), its halo's,
// and how far out its quad reaches, arrow and all. An arrow: how far ahead
// of the centre its tip and base are, and half its width. A bus's arrow is
// the dot's own point, one mark rather than two, and the bus smaller still
// before its arrow shows.
//
// A train, metro or tram is a capsule turned the way it runs, as long as
// `capsule` says (to its ends from the centre), with a chevron in it
// pointing ahead: not a dot with a heading, which reads as the viewer's
// own position. One whose heading isn't known is a rounded square.
const shapes = {
  bus: { dot: [3, 4.5, 12], far: [2.25, 3.5, 12], arrow: [6.5, 1.2, 2.4] },
  other: { dot: [4.5, 6, 16], capsule: 10 },
};
/** How far right of a vehicle its code starts. */
const codeGap = { bus: 7, other: 14 };
/** Room round a code's sprite for its halo, in CSS pixels. */
const labelPad = 2;
/** How near a press must come to a vehicle, past its halo. */
const reach = { bus: 6, other: 10 };

const vertexSource = `#version 300 es
layout(location = 0) in vec2 a_corner;
// From x, y and to x, y: world pixels at zoom 0, from the anchor.
layout(location = 1) in vec4 a_path;
// Start (seconds), bearing (radians, below -9 if unknown), bus and open
// (1 and 2, added), and how long the glide takes (seconds).
layout(location = 2) in vec4 a_motion;
// Colour and opacity.
layout(location = 3) in vec4 a_color;
// The shift onto its strand at the leg's start and end, in CSS pixels.
layout(location = 4) in vec4 a_shift;
uniform vec2 u_offset;
uniform float u_scale;
uniform vec2 u_canvas;
uniform float u_ratio;
uniform float u_now;
// Per kind: the dot (colour, halo, reach, shown) and the arrow (tip, base,
// half width, and 0 for none, 1 apart from the dot, 2 its point, 3 a
// capsule as long as the tip says, 4 a capsule's square where the heading
// isn't known).
uniform vec4 u_busDot;
uniform vec4 u_busArrow;
uniform vec4 u_otherDot;
uniform vec4 u_otherArrow;
out vec2 v_local;
out vec2 v_ahead;
flat out vec4 v_dot;
flat out vec4 v_arrow;
flat out vec4 v_color;
flat out float v_open;
// Screen down, turned as v_ahead is: where the shadow falls.
flat out vec2 v_down;
void main() {
  float bus = mod(a_motion.z, 2.0);
  vec4 disc = mix(u_otherDot, u_busDot, bus);
  vec4 arrow = mix(u_otherArrow, u_busArrow, bus);
  float t = a_motion.w > 0.0 ? clamp((u_now - a_motion.x) / a_motion.w, 0.0, 1.0) : 1.0;
  vec2 at = mix(a_path.xy, a_path.zw, t) * u_scale + u_offset + mix(a_shift.xy, a_shift.zw, t) * u_ratio;
  vec2 local = a_corner * disc.z;
  float c = cos(a_motion.y);
  float s = sin(a_motion.y);
  v_local = local;
  // Turned so that ahead is up.
  v_ahead = vec2(local.x * c + local.y * s, local.y * c - local.x * s);
  v_dot = disc;
  v_arrow = vec4(arrow.xyz, a_motion.y < -9.0 ? (arrow.w > 2.5 ? 4.0 : 0.0) : arrow.w);
  v_down = vec2(s, c);
  v_color = a_color;
  v_open = step(1.5, a_motion.z);
  vec2 px = at + local * u_ratio;
  gl_Position = disc.w > 0.5
    ? vec4(px / u_canvas * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0)
    : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const fragmentSource = `#version 300 es
precision mediump float;
in vec2 v_local;
in vec2 v_ahead;
flat in vec4 v_dot;
flat in vec4 v_arrow;
flat in vec4 v_color;
flat in float v_open;
flat in vec2 v_down;
uniform vec3 u_halo;
uniform highp float u_ratio;
out vec4 paint;
// The distance to a triangle with its tip at the origin and its base q.y
// below it, q.x wide each side (after Inigo Quilez).
float triangle(vec2 p, vec2 q) {
  p.x = abs(p.x);
  vec2 a = p - q * clamp(dot(p, q) / dot(q, q), 0.0, 1.0);
  vec2 b = p - q * vec2(clamp(p.x / q.x, 0.0, 1.0), 1.0);
  float s = -sign(q.y);
  vec2 d = min(vec2(dot(a, a), s * (p.x * q.y - p.y * q.x)), vec2(dot(b, b), s * (p.y - q.y)));
  return -sqrt(d.x) * sign(d.y);
}
// How much of a device pixel lies inside, at a distance in CSS pixels.
float cover(float d) {
  return clamp(0.5 - d * u_ratio, 0.0, 1.0);
}
vec4 over(vec4 below, vec3 color, float alpha) {
  return vec4(color * alpha, alpha) + below * (1.0 - alpha);
}
// The distance to a segment from a to b.
float segment(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a;
  return length(p - a - ab * clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0));
}
// A capsule's distance: along p.y, ahead up, w either side and l to its
// ends; or, with no heading, a rounded square w either side.
float capsule(vec2 ahead, vec2 local, float w, float l, bool turned) {
  if (turned) return length(vec2(ahead.x, ahead.y - clamp(ahead.y, w - l, l - w))) - w;
  float r = w * 0.45;
  vec2 q = abs(local) - vec2(w - r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  if (v_arrow.w > 2.5) {
    bool turned = v_arrow.w < 3.5;
    float body = capsule(v_ahead, v_local, v_dot.x, v_arrow.x, turned);
    float rim = v_dot.y - v_dot.x;
    float shadow = capsule(v_ahead - v_down, v_local - vec2(0.0, 1.0), v_dot.x, v_arrow.x, turned) - rim;
    vec4 p = over(vec4(0.0), vec3(0.0), 0.2 * (1.0 - smoothstep(-1.0, 3.0, shadow)));
    if (v_open > 0.5) p = over(p, v_color.rgb, 0.35 * cover(body - rim - 3.0));
    p = over(p, vec3(0.0), 0.18 * cover(body - rim - 1.0));
    p = over(p, u_halo, cover(body - rim));
    p = over(p, v_color.rgb, cover(body));
    if (turned) {
      // The chevron, in the halo's colour, its point ahead.
      vec2 tip = vec2(0.0, -2.6);
      float chevron = min(
        segment(v_ahead, tip, vec2(-2.4, 0.2)),
        segment(v_ahead, tip, vec2(2.4, 0.2))
      ) - 0.75;
      p = over(p, u_halo, cover(chevron) * cover(body + 0.5));
    }
    paint = p * v_color.a;
    return;
  }
  float wedge = triangle(v_ahead + vec2(0.0, v_arrow.x), vec2(v_arrow.z, v_arrow.x - v_arrow.y));
  // The dot's colour, coming to a point where the arrow is its own.
  float body = length(v_local) - v_dot.x;
  if (v_arrow.w > 1.5) body = min(body, wedge);
  float rim = v_dot.y - v_dot.x;
  // A soft shadow, a pixel down.
  float shadow = length(v_local - vec2(0.0, 1.0)) - v_dot.y;
  vec4 p = over(vec4(0.0), vec3(0.0), 0.22 * (1.0 - smoothstep(-1.0, 3.0, shadow)));
  if (v_arrow.w > 0.5 && v_arrow.w < 1.5) {
    p = over(p, u_halo, cover(wedge - 1.0));
    p = over(p, v_color.rgb, cover(wedge));
  }
  if (v_open > 0.5) p = over(p, v_color.rgb, 0.35 * cover(body - rim - 3.0));
  p = over(p, vec3(0.0), 0.18 * cover(body - rim - 1.0));
  p = over(p, u_halo, cover(body - rim));
  p = over(p, v_color.rgb, cover(body));
  paint = p * v_color.a;
}`;

const uniformNames = [
  "u_offset",
  "u_scale",
  "u_canvas",
  "u_ratio",
  "u_now",
  "u_busDot",
  "u_busArrow",
  "u_otherDot",
  "u_otherArrow",
  "u_halo",
] as const;
type Uniforms = Record<(typeof uniformNames)[number], WebGLUniformLocation | null>;
/** Floats per vehicle: path, motion, colour and shift. */
const stride = 16;

function build(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (process.env.NODE_ENV !== "production") console.error(gl.getProgramInfoLog(program));
    return null;
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const instances = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, instances);
  for (const location of [1, 2, 3, 4]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 4, gl.FLOAT, false, stride * 4, (location - 1) * 16);
    gl.vertexAttribDivisor(location, 1);
  }
  gl.bindVertexArray(null);
  const uniforms = Object.fromEntries(
    uniformNames.map((name) => [name, gl.getUniformLocation(program, name)]),
  ) as Uniforms;
  return { program, vao, instances, uniforms };
}

const rgbOf = new Map<string, [number, number, number]>();
function rgb(color: string): [number, number, number] {
  let known = rgbOf.get(color);
  if (!known) {
    known = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255 || 0) as [number, number, number];
    rgbOf.set(color, known);
  }
  return known;
}

/** The view drawn: its zoom (the world 256 wide at 0), and the world pixels at its top-left corner. */
type View = { zoom: number; x: number; y: number; width: number; height: number; ratio: number };

/**
 * Draws vehicles on `map`, under the layer named `before` (as the layer
 * is added, after each style set afresh), until removed:
 * `set` gives what to draw, in order, the last on top; `find` the one at a
 * point on the map's container. `onFrame` hears every frame drawn, for
 * what rides along.
 */
export function vehicleLayer(
  map: maplibregl.Map,
  { onFrame, before }: { onFrame?: (now: number) => void; before?: string | (() => string) },
) {
  const root = map.getContainer().closest<HTMLElement>("[data-project-map]") ?? map.getContainer();
  // Over the map, for the line codes; it also says how many vehicles show.
  // Beside the canvas, under the markers (a vehicle's card, the groups).
  const box = document.createElement("div");
  box.className = "transit-vehicles";
  map.getCanvas().after(box);
  // Under automation, the frames that drew vehicles are counted on it, for
  // specs to see the layer still draws (the count above is the overlay's).
  const counting = navigator.webdriver;
  let framesDrawn = 0;
  let labels: HTMLCanvasElement | null = null;
  let gl: WebGL2RenderingContext | null = null;
  let kit: ReturnType<typeof build> = null;

  let items: Drawn[] = [];
  let count = 0;
  let labeled: { item: Drawn; width: number }[] = [];
  let anchor = { x: 0, y: 0 };
  let uploadedZoom = NaN;
  const epoch = performance.now();
  const readView = (): View => {
    const container = map.getContainer();
    const width = container.clientWidth;
    const height = container.clientHeight;
    const zoom = zoomOf(map);
    const scale = 2 ** zoom;
    const center = map.getCenter();
    const [cx, cy] = worldPoint(center.lat, center.lng);
    // As the map draws: at most twice the CSS pixels.
    const ratio = map.getPixelRatio();
    return { zoom, x: cx * scale - width / 2, y: cy * scale - height / 2, width, height, ratio };
  };
  let view = readView();
  let placed = "";
  let frame = 0;
  let until = 0;
  let lastDraw = 0;
  // When the next vehicle comes to the end of a leg.
  let nextLeg = Infinity;

  // The halo follows the base map's tone.
  let halo: [number, number, number] = [1, 1, 1];
  let haloColor = "#ffffff";
  const parser = document.createElement("canvas").getContext("2d");
  // On the dark map, trains wear their lines' lifted blue (transit.ts).
  let dark = false;
  const shown = (color: string) =>
    dark && color === transitModeColors.rail ? transitModeColorsDark.rail! : color;
  const readHalo = () => {
    dark = root.dataset.baseTone === "dark";
    if (!parser) return;
    parser.fillStyle = "#ffffff";
    parser.fillStyle = getComputedStyle(root).getPropertyValue("--map-halo").trim() || "#ffffff";
    haloColor = String(parser.fillStyle);
    halo = haloColor.startsWith("#") ? rgb(haloColor) : [1, 1, 1];
  };
  readHalo();
  const tone = new MutationObserver(() => {
    readHalo();
    upload();
    placeLabels();
    redraw();
  });
  tone.observe(root, { attributes: true, attributeFilter: ["data-base-tone"] });

  const family = getComputedStyle(map.getContainer()).fontFamily;
  const font = `600 10.5px ${family}`;
  const widths = new Map<string, number>();
  const sprites = new Map<string, HTMLCanvasElement>();

  const visible = (item: Drawn) => !item.bus || view.zoom >= busZoom;

  /** Sizes a canvas to the view, in device pixels. */
  const fit = (target: HTMLCanvasElement) => {
    const width = Math.round(view.width * view.ratio);
    const height = Math.round(view.height * view.ratio);
    if (target.width === width && target.height === height) return;
    target.width = width;
    target.height = height;
    target.style.width = `${view.width}px`;
    target.style.height = `${view.height}px`;
  };

  /** Lays out the codes to show: the topmost vehicles first, none overlapping. */
  const placeLabels = () => {
    labeled = [];
    if (view.zoom < codeZoom) {
      if (labels?.width) labels.width = labels.height = 0;
      return;
    }
    if (!labels) {
      labels = document.createElement("canvas");
      box.append(labels);
    }
    fit(labels);
    const context = labels.getContext("2d");
    if (!context) return;
    context.font = font;
    const scale = 2 ** view.zoom;
    const taken: number[][] = [];
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (!item.code || item.faded || (item.bus && view.zoom < busCodeZoom)) continue;
      const [toX, toY] = endOf(item, view.zoom);
      const x = toX * scale - view.x;
      const y = toY * scale - view.y;
      if (x < -80 || y < -20 || x > view.width + 20 || y > view.height + 20) continue;
      let width = widths.get(item.code);
      if (width === undefined) {
        width = context.measureText(item.code).width + 10;
        widths.set(item.code, width);
      }
      const left = x + (item.bus ? codeGap.bus : codeGap.other) - 2;
      const rect = [left, y - 10, left + width + 4, y + 10];
      if (taken.some((r) => r[0] < rect[2] && rect[0] < r[2] && r[1] < rect[3] && rect[1] < r[3])) continue;
      taken.push(rect);
      labeled.push({ item, width });
    }
    labeled.reverse();
  };
  void document.fonts?.ready.then(() => {
    widths.clear();
    sprites.clear();
    placeLabels();
    redraw();
  });

  // Each code is drawn once, halo and all, onto a sprite of its own, and the
  // sprite set where it goes: an image lands smoothly between pixels, which
  // type doesn't (it steps a pixel at a time, one way and then the other).
  const spriteOf = (code: string, width: number, fill: string, ink: string, ratio: number) => {
    const key = `${code} ${fill} ${ink} ${haloColor} ${ratio}`;
    let sprite = sprites.get(key);
    if (sprite) return sprite;
    if (sprites.size > 400) sprites.clear();
    sprite = document.createElement("canvas");
    sprite.width = Math.ceil((width + 2 * labelPad) * ratio);
    sprite.height = Math.ceil((16 + 2 * labelPad) * ratio);
    const context = sprite.getContext("2d");
    if (context) {
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.translate(labelPad, labelPad + 8);
      context.font = font;
      context.textBaseline = "middle";
      context.fillStyle = haloColor;
      context.fillRect(-1.5, -9.5, width + 3, 19);
      context.fillStyle = fill;
      context.fillRect(0, -8, width, 16);
      context.fillStyle = ink;
      context.fillText(code, 5, 0.5);
    }
    sprites.set(key, sprite);
    return sprite;
  };

  const drawLabels = (now: number) => {
    if (!labels?.width) return;
    const context = labels.getContext("2d");
    if (!context) return;
    const { ratio } = view;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, labels.width, labels.height);
    if (!labeled.length) return;
    context.imageSmoothingEnabled = true;
    const scale = 2 ** view.zoom;
    for (const { item, width } of labeled) {
      const [wx, wy] = positionOf(item, now, view.zoom);
      const color = shown(item.color);
      const sprite = spriteOf(item.code, width, color, color === item.color ? item.ink : textOn(color), ratio);
      // In device pixels: between them while it glides, on whole ones once
      // it stands, for crisp type.
      let x = (wx * scale - view.x + (item.bus ? codeGap.bus : codeGap.other) - labelPad) * ratio;
      let y = (wy * scale - view.y - 8 - labelPad) * ratio;
      if (now >= item.start + item.glide) {
        x = Math.round(x);
        y = Math.round(y);
      }
      context.drawImage(sprite, x, y);
    }
  };

  const counted = () => {
    box.dataset.vehicles = String(items.filter(visible).length);
  };

  const upload = () => {
    count = 0;
    nextLeg = Infinity;
    uploadedZoom = view.zoom;
    if (!gl || !kit) return;
    const now = performance.now();
    // Positions go to the GPU from a point near the view, as 32-bit floats
    // would blur them as whole world coordinates.
    const scale = 2 ** view.zoom;
    anchor = { x: (view.x + view.width / 2) / scale, y: (view.y + view.height / 2) / scale };
    const data = new Float32Array(items.length * stride);
    items.forEach((item, i) => {
      const o = i * stride;
      const [r, g, b] = rgb(shown(item.color));
      // The leg it's on: the GPU glides it along that one.
      const { path, shifts } = item;
      const { leg, begin, end } = legAt(item, now);
      const to = Math.min(leg + 1, path.length / 2 - 1);
      if (to < path.length / 2 - 1 && end > now) nextLeg = Math.min(nextLeg, end);
      const dx = path[to * 2] - path[leg * 2];
      const dy = path[to * 2 + 1] - path[leg * 2 + 1];
      const bearing =
        item.turns && (dx || dy) ? bearingOf(dx, dy) + (item.turns < 0 ? 180 : 0) : item.bearing;
      data[o] = path[leg * 2] - anchor.x;
      data[o + 1] = path[leg * 2 + 1] - anchor.y;
      data[o + 2] = path[to * 2] - anchor.x;
      data[o + 3] = path[to * 2 + 1] - anchor.y;
      data[o + 4] = (begin - epoch) / 1000;
      data[o + 5] = bearing === null ? -10 : (bearing * Math.PI) / 180;
      data[o + 6] = (item.bus ? 1 : 0) + (item.open ? 2 : 0);
      data[o + 7] = Math.max(0, end - begin) / 1000;
      data[o + 8] = r;
      data[o + 9] = g;
      data[o + 10] = b;
      data[o + 11] = item.faded ? 0.25 : 1;
      if (shifts) {
        const k = spacingAt(item, view.zoom);
        data[o + 12] = shifts[leg * 2] * k;
        data[o + 13] = shifts[leg * 2 + 1] * k;
        data[o + 14] = shifts[to * 2] * k;
        data[o + 15] = shifts[to * 2 + 1] * k;
      }
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, kit.instances);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    count = items.length;
  };

  /** Follows the view: its place, and its zoom, which spaces the strands. */
  const follow = () => {
    const next = readView();
    const key = `${next.zoom}|${next.x}|${next.y}|${next.width}|${next.height}|${next.ratio}`;
    if (key === placed) return;
    placed = key;
    const rezoomed = next.zoom !== view.zoom;
    view = next;
    if (rezoomed) counted();
    placeLabels();
  };

  const draw = (context: WebGL2RenderingContext) => {
    const now = performance.now();
    lastDraw = now;
    follow();
    // A vehicle come to the end of a leg sets off on the next; strands are
    // spaced by the zoom.
    if (now >= nextLeg || view.zoom !== uploadedZoom) upload();
    if (kit && count) {
      const { zoom } = view;
      const scale = 2 ** zoom;
      const ratio = context.drawingBufferWidth / Math.max(1, view.width);
      const { uniforms: u } = kit;
      context.useProgram(kit.program);
      context.bindVertexArray(kit.vao);
      context.uniform2f(u.u_offset, (anchor.x * scale - view.x) * ratio, (anchor.y * scale - view.y) * ratio);
      context.uniform1f(u.u_scale, scale * ratio);
      context.uniform2f(u.u_canvas, context.drawingBufferWidth, context.drawingBufferHeight);
      context.uniform1f(u.u_ratio, ratio);
      context.uniform1f(u.u_now, (now - epoch) / 1000);
      const pointed = zoom >= busArrowZoom;
      const bus = (pointed ? shapes.bus.dot : shapes.bus.far) as [number, number, number];
      context.uniform4f(u.u_busDot, ...bus, zoom >= busZoom ? 1 : 0);
      context.uniform4f(u.u_busArrow, ...(shapes.bus.arrow as [number, number, number]), pointed ? 2 : 0);
      context.uniform4f(u.u_otherDot, ...(shapes.other.dot as [number, number, number]), 1);
      context.uniform4f(u.u_otherArrow, shapes.other.capsule, 0, 0, 3);
      context.uniform3f(u.u_halo, ...halo);
      context.disable(context.DEPTH_TEST);
      context.disable(context.STENCIL_TEST);
      context.disable(context.CULL_FACE);
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.drawArraysInstanced(context.TRIANGLE_STRIP, 0, 4, count);
      context.bindVertexArray(null);
      if (counting) box.dataset.framesDrawn = String(++framesDrawn);
    }
    drawLabels(now);
    onFrame?.(now);
  };

  /**
   * How long frames can wait while vehicles glide: until the fastest has
   * moved a pixel. Each frame draws the whole map, base map and all, so it
   * is asked for no more often than that. Those placed by their timetables
   * glide for seconds, a pixel or two a second, and need a frame or two a
   * second; one come to the end of a leg sets off on the next at the next
   * frame, a pixel on at most.
   */
  const pause = (now: number) => {
    let fastest = 0;
    for (const item of items) {
      if (item.glide <= 0 || now >= item.start + item.glide || !visible(item)) continue;
      const along = lengthsOf(item.path);
      fastest = Math.max(fastest, along[along.length - 1] / item.glide);
    }
    const speed = fastest * 2 ** view.zoom;
    return speed > 0 ? Math.min(1000, 1 / speed) : 1000;
  };
  // While vehicles glide and the map stands still, the map is asked to draw
  // again only as often as they need.
  const tick = () => {
    frame = 0;
    const now = performance.now();
    if (now - lastDraw >= Math.max(2, pause(now))) map.triggerRepaint();
    if (now < until) frame = requestAnimationFrame(tick);
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(tick);
  };
  const redraw = () => {
    map.triggerRepaint();
    schedule();
  };

  const layer: maplibregl.CustomLayerInterface = {
    id: "transit-vehicles",
    type: "custom",
    renderingMode: "2d",
    onAdd(_, context) {
      // Instanced drawing needs WebGL 2; without it, vehicles don't show.
      gl = "drawArraysInstanced" in context ? (context as WebGL2RenderingContext) : null;
      kit = gl ? build(gl) : null;
      upload();
    },
    render(context) {
      if (gl && context === gl) draw(gl);
    },
    onRemove() {
      kit = null;
      gl = null;
    },
  };
  const add = () => {
    if (map.getLayer(layer.id)) return;
    const under = typeof before === "function" ? before() : before;
    map.addLayer(layer, under && map.getLayer(under) ? under : undefined);
  };
  add();
  // A style set afresh leaves custom layers out.
  map.on("style.load", add);
  const resize = () => {
    follow();
    redraw();
  };
  map.on("resize", resize);
  // Labels fade in and out over 300ms (see the map's `fadeDuration`), so
  // MapLibre places them anew at most that often while the map moves. At
  // rest, though, every frame a vehicle asks for, after a while without
  // one, starts a placement, which spreads over frames and asks for more,
  // and each fade asks for frames till it's done: a frame a vehicle drew a
  // dozen. Without fades, a frame is a frame, the placement done in it. So
  // once the map has come to rest, labels show and hide at once, until it
  // moves again. (MapLibre has no setter for it: its field is set.)
  const faded = map as unknown as { _fadeDuration: number };
  const fade = faded._fadeDuration;
  const rest = () => {
    faded._fadeDuration = 0;
  };
  const move = () => {
    faded._fadeDuration = fade;
  };
  map.on("idle", rest);
  map.on("movestart", move);

  return {
    /** Draws these from now on, in this order, the last on top. */
    set(next: Drawn[]) {
      items = next;
      upload();
      counted();
      placeLabels();
      until = 0;
      for (const item of items) until = Math.max(until, item.start + item.glide);
      redraw();
    },
    /** The vehicle at a point on the map's container, within `slack` more pixels. */
    find([px, py]: [number, number], slack = 0): Drawn | null {
      const now = performance.now();
      const at = readView();
      const scale = 2 ** at.zoom;
      let best: Drawn | null = null;
      let nearest = Infinity;
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i];
        if (!visible(item)) continue;
        const [wx, wy] = positionOf(item, now, at.zoom);
        const away = Math.hypot(wx * scale - at.x - px, wy * scale - at.y - py);
        if (away <= (item.bus ? reach.bus : reach.other) + slack && away < nearest) {
          nearest = away;
          best = item;
        }
      }
      if (best) return best;
      // A code beside a vehicle stands for it.
      for (const { item, width } of labeled) {
        const [wx, wy] = positionOf(item, now, at.zoom);
        const left = wx * scale - at.x + (item.bus ? codeGap.bus : codeGap.other);
        const y = wy * scale - at.y;
        if (px >= left && px <= left + width && Math.abs(py - y) <= 8) return item;
      }
      return null;
    },
    remove() {
      cancelAnimationFrame(frame);
      tone.disconnect();
      map.off("style.load", add);
      map.off("resize", resize);
      map.off("idle", rest);
      map.off("movestart", move);
      move();
      // Gone with the map, if it went first.
      if (mapAlive(map) && map.getLayer(layer.id)) map.removeLayer(layer.id);
      box.remove();
    },
  };
}
