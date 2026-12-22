/**
 * Draws the transit layer's live vehicles as a layer of the map's own
 * (MapLibre's custom layer), over the transit diagram and under the
 * candidates and projects. Each vehicle is one instance of a quad, so a
 * frame is one draw call however many there are, and the GPU works out
 * each one's glide to where it last reported from where it set off, where
 * it's going and when: while vehicles move, a frame changes nothing but
 * the clock. While the map stands still, it's drawn again only as often as
 * the fastest vehicle moves half a device pixel. The GPU is handed the leg
 * of its way a vehicle is on (transit-vehicle-glide.ts), and the next as it
 * comes to it. Line codes go beside them (transit-vehicle-codes.ts).
 */
import { textOn, transitModeColors, transitModeColorsDark } from "../lib/transit";
import { bearingOf, worldPoint } from "../lib/transit-snap";
import { compile, type Program } from "./gl-map/gl";
import { vehicleCodes, type VehicleView } from "./transit-vehicle-codes";
import { type Drawn, legAt, lengthsOf, positionOf, spacingAt } from "./transit-vehicle-glide";

/**
 * What the vehicles' layer needs of the map it's drawn on: its container
 * and canvas (the line codes' box goes beside it), the view as last drawn,
 * a GL context to draw in with the map's frames (MapLibre's own, through a
 * custom layer; on the own renderer, a canvas of its own over the map's),
 * and a frame asked for. `attach` gives back what takes the layer away.
 */
export type VehicleLayerHost = {
  container: HTMLElement;
  canvas: HTMLElement;
  view: () => { zoom: number; center: [lat: number, lng: number]; width: number; height: number; ratio: number };
  attach: (layer: { onAdd: (gl: WebGLRenderingContext | WebGL2RenderingContext) => void; render: (gl: WebGLRenderingContext | WebGL2RenderingContext) => void; onRemove: () => void }) => () => void;
  redraw: () => void;
  /** How far the fastest vehicle goes between frames, in CSS pixels: the less a frame costs, the finer. */
  step: number;
  onResize: (listener: () => void) => () => void;
};

/** Buses show from this zoom, their arrows from the next. */
export const busZoom = 13;
const busArrowZoom = 14;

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

/** Floats per vehicle: path, motion, colour and shift. */
const stride = 16;

/** What they're drawn with; null where it can't be made, and vehicles don't show. */
function build(gl: WebGL2RenderingContext) {
  let made: Program;
  try {
    made = compile(gl, vertexSource, fragmentSource)();
  } catch (error) {
    if (process.env.NODE_ENV !== "production") console.error(error);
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
  return { program: made.program, uniforms: made.uniforms, vao, instances };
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

/**
 * Draws vehicles on the map its host gives (`VehicleLayerHost`), until removed:
 * `set` gives what to draw, in order, the last on top; `find` the one at a
 * point on the map's container. `onFrame` hears every frame drawn, for
 * what rides along.
 */
export function vehicleLayer(host: VehicleLayerHost, { onFrame }: { onFrame?: (now: number) => void }) {
  const root = host.container.closest<HTMLElement>("[data-project-map]") ?? host.container;
  // Over the map, for the line codes; it also says how many vehicles show.
  // Beside the canvas, under the markers (a vehicle's card, the groups).
  const box = document.createElement("div");
  box.className = "transit-vehicles";
  host.canvas.after(box);
  // Under automation, the frames that drew vehicles are counted on it, for
  // specs to see the layer still draws (the count above is the overlay's).
  const counting = navigator.webdriver;
  let framesDrawn = 0;
  const codes = vehicleCodes(box, getComputedStyle(host.container).fontFamily);
  let gl: WebGL2RenderingContext | null = null;
  let kit: ReturnType<typeof build> = null;

  let items: Drawn[] = [];
  let count = 0;
  let anchor = { x: 0, y: 0 };
  let uploadedZoom = NaN;
  const epoch = performance.now();
  const readView = (): VehicleView => {
    const { zoom, center, width, height, ratio } = host.view();
    const scale = 2 ** zoom;
    const [cx, cy] = worldPoint(center[0], center[1]);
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
    codes.place(items, view);
    redraw();
  });
  tone.observe(root, { attributes: true, attributeFilter: ["data-base-tone"] });

  const visible = (item: Drawn) => !item.bus || view.zoom >= busZoom;

  void document.fonts?.ready.then(() => {
    codes.fontsIn();
    codes.place(items, view);
    redraw();
  });
  /** A vehicle's code, on its colour as it's shown. */
  const codeLook = (item: Drawn) => {
    const fill = shown(item.color);
    return { fill, ink: fill === item.color ? item.ink : textOn(fill) };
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
    codes.place(items, view);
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
    codes.draw(now, view, haloColor, codeLook);
    onFrame?.(now);
  };

  /**
   * How long frames can wait while vehicles glide: until the fastest has
   * moved a `step`. Those placed by their timetables glide for seconds, a
   * pixel or two a second, and need a few frames a second at most; one come
   * to the end of a leg sets off on the next at the next frame.
   */
  const pause = (now: number) => {
    let fastest = 0;
    for (const item of items) {
      if (item.glide <= 0 || now >= item.start + item.glide || !visible(item)) continue;
      const along = lengthsOf(item.path);
      fastest = Math.max(fastest, along[along.length - 1] / item.glide);
    }
    const speed = fastest * 2 ** view.zoom;
    return speed > 0 ? Math.min(1000, host.step / speed) : 1000;
  };
  // While vehicles glide and the map stands still, the map is asked to draw
  // again only as often as they need, and the page sleeps in between: a
  // frame asked for only to see whether to draw is work all the same, sixty
  // times a second for as long as the layer's on.
  let sleep: ReturnType<typeof setTimeout> | undefined;
  const wake = () => {
    sleep = undefined;
    frame ||= requestAnimationFrame(tick);
  };
  const tick = () => {
    frame = 0;
    const now = performance.now();
    const every = pause(now);
    const left = lastDraw + every - now;
    // What's asked for is drawn on the next frame, so a frame early.
    const due = left < 20;
    if (due) host.redraw();
    if (now < until) schedule(due ? every : left);
  };
  const schedule = (wait: number) => {
    clearTimeout(sleep);
    if (wait > 40) sleep = setTimeout(wake, wait - 12);
    else wake();
  };
  const redraw = () => {
    host.redraw();
    schedule(pause(performance.now()));
  };

  const detach = host.attach({
    onAdd(context) {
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
  });
  const stopResize = host.onResize(() => {
    follow();
    redraw();
  });

  return {
    /** Draws these from now on, in this order, the last on top. */
    set(next: Drawn[]) {
      items = next;
      upload();
      counted();
      codes.place(items, view);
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
      // A code beside a vehicle stands for it.
      return best ?? codes.at([px, py], now, at);
    },
    remove() {
      cancelAnimationFrame(frame);
      clearTimeout(sleep);
      tone.disconnect();
      stopResize();
      detach();
      box.remove();
    },
  };
}
