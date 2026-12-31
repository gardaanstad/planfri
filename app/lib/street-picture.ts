/**
 * Streets drawn to scale as a still picture: the map's very meshes
 * (street-mesh.ts), by its orders, zooms and colours (street-look.ts), on a
 * 2D canvas or anything that takes paths as one does. The map's painter
 * (gl-map/streets.ts) draws the same on the GPU; a picture on a page needs
 * no WebGL context of its own, of which a phone has few.
 *
 * What's of one paint in one order is one path, its triangles all wound the
 * same way: filled by the nonzero rule, those side by side leave no seam
 * and those over each other cut no hole. A tile's edges fall between two
 * whole pixels (`pictureFrame`), so tiles leave none either. Pure.
 */
import type { Point } from "./data";
import { type W, metresPerWorld, worldOf } from "./street-line";
import { edgePaints, phaseMinZoom, phaseOfOrder, streetPaints } from "./street-look";
import { crownAt } from "./street-draw";
import { type Box, type StreetMesh, cornerBytes, roundBytes, spreadBytes } from "./street-mesh";
import { tileWorld } from "./street-tiles";

/** What takes the paths: a canvas's 2D context, or a script's own. */
export type Sheet = { fillStyle: unknown; beginPath: () => void; moveTo: (x: number, y: number) => void; lineTo: (x: number, y: number) => void; closePath: () => void; fill: () => void };

/** What of the world a picture shows, in its own pixels. */
export type PictureFrame = {
  /** The world pixels it's of. */
  box: Box;
  /** Its pixels to a world pixel, and to a CSS pixel. */
  scale: number;
  ratio: number;
  width: number;
  height: number;
  /** The app's zoom it's as close as. */
  zoom: number;
};

/** A place as a picture of it: all that's within `reach` metres of it, and as much more as the picture is broader. */
export function pictureFrame({ at, reach }: { at: Point; reach: number }, { width, height, ratio = 1 }: { width: number; height: number; ratio?: number }): PictureFrame {
  const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
  const across = (2 * reach) / metresPerWorld(at[0]);
  // As many whole pixels to a tile, and the world's corner on one: every tile's edges are then.
  const scale = Math.max(1, Math.round((Math.min(w, h) / across) * tileWorld)) / tileWorld;
  const [x, y] = worldOf(at);
  const [west, north] = [Math.round(x * scale - w / 2) / scale, Math.round(y * scale - h / 2) / scale];
  return { box: [west, north, west + w / scale, north + h / scale], scale, ratio, width: w, height: h, zoom: Math.log2(scale / ratio) };
}

/** How far past the zoom a finer mark is drawn from it's whole, as on the map; and how far an outline spreads, in CSS pixels: less than there, where it's to be found among all else. */
const [phaseFade, outlineSpread] = [0.5, 0.5];
/** Paints whose shapes darken one another where they lie over each other, layer by layer: each is filled alone. */
const layered = new Set([streetPaints.indexOf("cast"), streetPaints.indexOf("mouth")]);
const edges = new Set([...edgePaints].map((paint) => streetPaints.indexOf(paint)));
const outlineId = streetPaints.indexOf("outline");
/** A crown's or any other round's corners. */
const sides = 28;

/** A premultiplied colour as CSS has it. */
const css = (rgba: ArrayLike<number>, i: number, fade: number) => {
  const alpha = rgba[i * 4 + 3] || 1;
  return `rgba(${[0, 1, 2].map((k) => Math.round((rgba[i * 4 + k] / alpha) * 255)).join(",")},${+(alpha * fade).toFixed(3)})`;
};

/**
 * Draws meshes on a sheet, the lowest order of them all first, those orders
 * alone that are `drawn`. `rgba` is each paint's colour (street-palette.ts);
 * `zoom` is the one its finer marks are drawn by, the frame's own unless told.
 */
export function paintStreets(sheet: Sheet, all: readonly StreetMesh[], frame: PictureFrame, rgba: ArrayLike<number>, { drawn = () => true, zoom = frame.zoom }: { drawn?: (order: number) => boolean; zoom?: number } = {}) {
  const { box, scale, ratio, width, height } = frame;
  const shown = all.filter((mesh) => mesh.box[0] < box[2] && mesh.box[2] > box[0] && mesh.box[1] < box[3] && mesh.box[3] > box[1]).map((mesh) => cornersOf(mesh, frame));
  const orders = [...new Set(shown.flatMap(({ mesh }) => [...mesh.ranges, ...(mesh.rounds?.ranges ?? [])].map(({ order }) => order)))].filter(drawn).sort((a, b) => a - b);
  for (const order of orders) {
    const fade = order < 0 ? 1 : Math.min(1, (zoom - phaseMinZoom[phaseOfOrder(order)]) / phaseFade);
    if (fade <= 0) continue;
    for (const { mesh, x, y, paints } of shown) {
      const { indices } = mesh;
      const fill = (paint: number) => {
        sheet.fillStyle = paint === outlineId && mesh.outline ? mesh.outline : css(rgba, paint, fade);
        sheet.fill();
      };
      for (const { order: own, first, count } of mesh.ranges) {
        if (own !== order) continue;
        let run = -1;
        let [a0, b0, c0] = [-1, -1, -1];
        for (let i = first; i < first + count; i += 3) {
          const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]];
          const paint = paints[a];
          const goesOn = a === a0 || a === b0 || a === c0 || b === a0 || b === b0 || b === c0;
          [a0, b0, c0] = [a, b, c];
          const [ax, ay, bx, by, cx, cy] = [x[a], y[a], x[b], y[b], x[c], y[c]];
          if ((ax < 0 && bx < 0 && cx < 0) || (ay < 0 && by < 0 && cy < 0) || (ax > width && bx > width && cx > width) || (ay > height && by > height && cy > height)) continue;
          const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
          if (!area) continue;
          if (paint !== run || (layered.has(paint) && !goesOn)) {
            if (run >= 0) fill(run);
            sheet.beginPath();
            run = paint;
          }
          sheet.moveTo(ax, ay);
          if (area > 0) {
            sheet.lineTo(bx, by);
            sheet.lineTo(cx, cy);
          } else {
            sheet.lineTo(cx, cy);
            sheet.lineTo(bx, by);
          }
          sheet.closePath();
        }
        if (run >= 0) fill(run);
      }
    }
    for (const { mesh } of shown) {
      const { rounds, origin, unit } = mesh;
      if (!rounds?.ranges.some((range) => range.order === order)) continue;
      const view = new DataView(rounds.bytes.buffer, rounds.bytes.byteOffset, rounds.bytes.byteLength);
      for (const { order: own, first, count } of rounds.ranges) {
        if (own !== order) continue;
        for (let i = first; i < first + count; i++) {
          const byte = i * roundBytes;
          const reach = view.getFloat32(byte + 8, true);
          const r = (Math.abs(reach) / unit) * scale;
          const mx = (origin[0] + (view.getInt16(byte, true) + view.getUint8(byte + 5) / 256) / unit - box[0]) * scale;
          const my = (origin[1] + (view.getInt16(byte + 2, true) + view.getUint8(byte + 6) / 256) / unit - box[1]) * scale;
          if (mx + r < 0 || my + r < 0 || mx - r > width || my - r > height) continue;
          const turn = (view.getUint8(byte + 7) / 256) * Math.PI * 2;
          sheet.beginPath();
          for (let k = 0; k < sides; k++) {
            const angle = (k / sides) * Math.PI * 2;
            // A crown bulges, as `crownShape` (street-draw.ts) has it.
            const out = r * (reach < 0 ? crownAt(angle, turn) : 1);
            if (k) sheet.lineTo(mx + Math.cos(angle) * out, my + Math.sin(angle) * out);
            else sheet.moveTo(mx + out * Math.cos(angle), my + out * Math.sin(angle));
          }
          sheet.closePath();
          sheet.fillStyle = css(rgba, view.getUint8(byte + 4), fade);
          sheet.fill();
        }
      }
    }
  }

  /** A mesh's corners in the picture's pixels, an outline spread as broad at every scale. */
  function cornersOf(mesh: StreetMesh, { box, scale }: PictureFrame) {
    const { origin, unit, vertices, spread } = mesh;
    const count = vertices.byteLength / cornerBytes;
    const view = new DataView(vertices.buffer, vertices.byteOffset, vertices.byteLength);
    const [x, y, paints] = [new Float32Array(count), new Float32Array(count), new Uint8Array(count)];
    const by = scale / unit;
    const [x0, y0] = [(origin[0] - box[0]) * scale, (origin[1] - box[1]) * scale];
    for (let i = 0; i < count; i++) {
      const byte = i * cornerBytes;
      x[i] = x0 + (view.getInt16(byte, true) + view.getUint8(byte + 5) / 256) * by;
      y[i] = y0 + (view.getInt16(byte + 2, true) + view.getUint8(byte + 6) / 256) * by;
      paints[i] = view.getUint8(byte + 4);
      if (spread && edges.has(paints[i])) {
        x[i] += (spread[i * spreadBytes] / 127) * outlineSpread * ratio;
        y[i] += (spread[i * spreadBytes + 1] / 127) * outlineSpread * ratio;
      }
    }
    return { mesh, x, y, paints };
  }
}

// ---------------------------------------------------------------------------
// Names

/** A name on a picture, in CSS pixels: its middle, and how it's turned, in degrees. */
export type PictureName = { text: string; x: number; y: number; angle: number; kind: "street" | "place" };
/** How broad a letter is of its size, near enough, a name's size and most of them on one picture. */
const [letter, nameSize, mostNames] = [0.56, 11, 9];
/** How far a street may bend under its name, and how clear names stay of each other and of the edge, in CSS pixels. */
const [bend, clear] = [3, 14];

/** Where names stand: places' on them, then streets' once each, along its longest straight, where there's room. */
export function pictureNames(streets: readonly { name: string; points: readonly W[] }[], places: readonly { name: string; at: W }[], frame: PictureFrame): PictureName[] {
  const { box, scale, ratio } = frame;
  const [width, height] = [frame.width / ratio, frame.height / ratio];
  const on = ([x, y]: W): W => [((x - box[0]) * scale) / ratio, ((y - box[1]) * scale) / ratio];
  const names: PictureName[] = [];
  const taken: { at: W; half: number; dir: W }[] = [];
  const put = (name: PictureName) => {
    const half = (name.text.length * letter * nameSize) / 2;
    const dir: W = [Math.cos((name.angle * Math.PI) / 180), Math.sin((name.angle * Math.PI) / 180)];
    const along = ({ at, half, dir }: (typeof taken)[number]) => {
      // Close enough that none slips in between.
      const count = Math.max(2, Math.ceil(half / 7));
      return Array.from({ length: 2 * count + 1 }, (_, i): W => { const share = i / count - 1; return [at[0] + dir[0] * half * share, at[1] + dir[1] * half * share]; });
    };
    const own = { at: [name.x, name.y] as W, half, dir };
    const spots = along(own);
    if (spots.some(([x, y]) => x < clear || y < clear || x > width - clear || y > height - clear)) return false;
    if (taken.some((one) => along(one).some(([x, y]) => spots.some(([a, b]) => Math.hypot(x - a, y - b) < clear + 4)))) return false;
    taken.push(own);
    names.push(name);
    return true;
  };
  for (const { name, at } of places) {
    const [x, y] = on(at);
    put({ text: name, x, y, angle: 0, kind: "place" });
  }
  const straights = new Map<string, { from: W; to: W; length: number }[]>();
  for (const { name, points } of streets) {
    const line = points.flatMap((point, i) => (i ? within(on(points[i - 1]), on(point), [clear, clear, width - clear, height - clear]) : []));
    const room = name.length * letter * nameSize + 12;
    for (let i = 0; i < line.length; i++) {
      // On from one bit to the next while it's one line.
      let j = i;
      while (j + 1 < line.length && Math.hypot(line[j + 1][0][0] - line[j][1][0], line[j + 1][0][1] - line[j][1][1]) < 0.5 && strays(line.slice(i, j + 2)) < bend) j++;
      const [from, to] = [line[i][0], line[j][1]];
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (length >= room) straights.set(name, [...(straights.get(name) ?? []), { from, to, length }]);
      i = j;
    }
  }
  const longest = [...straights].map(([name, all]) => ({ name, all: all.sort((a, b) => b.length - a.length) })).sort((a, b) => b.all[0].length - a.all[0].length);
  for (const { name, all } of longest) {
    if (names.length >= mostNames) break;
    for (const { from, to } of all) {
      let angle = (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI;
      if (angle > 90) angle -= 180;
      if (angle <= -90) angle += 180;
      if ([0.5, 0.35, 0.65, 0.2, 0.8].some((share) => put({ text: name, x: from[0] + (to[0] - from[0]) * share, y: from[1] + (to[1] - from[1]) * share, angle, kind: "street" }))) break;
    }
  }
  return names;
}
/** How far some bits of a line stray from straight between their ends. */
function strays(bits: readonly (readonly [W, W])[]) {
  const [from, to] = [bits[0][0], bits[bits.length - 1][1]];
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  return Math.max(...bits.map(([, [x, y]]) => Math.abs((x - from[0]) * (to[1] - from[1]) - (y - from[1]) * (to[0] - from[0])) / length));
}
/** What of a straight lies in a box, if any. */
function within([ax, ay]: W, [bx, by]: W, [west, north, east, south]: Box): [W, W][] {
  let [from, to] = [0, 1];
  const [dx, dy] = [bx - ax, by - ay];
  for (const [step, room] of [[-dx, ax - west], [dx, east - ax], [-dy, ay - north], [dy, south - ay]]) {
    if (!step) {
      if (room < 0) return [];
    } else if (step < 0) from = Math.max(from, room / step);
    else to = Math.min(to, room / step);
  }
  return from < to ? [[[ax + dx * from, ay + dy * from], [ax + dx * to, ay + dy * to]]] : [];
}
