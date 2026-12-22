/**
 * Lines made into triangles for the GPU, the base map's tiles'
 * (baked-tiles.ts's `TileBuilder`), the projects' and the transit layer's
 * alike; and the buffers they, and the tiles' other shapes, are written in.
 */

/** Vertices and the triangles between them. */
export type MeshData = { vertices: ArrayBuffer; indices: Uint16Array | Uint32Array };

/**
 * Line vertices: x, y (i16), extrusion x, y (i8, 1/63 of a half-width),
 * side across and side along (i8: a round cap's end, past the line's, is 1
 * along, so its corners fade into a circle), distance along (u16, wrapping),
 * batch (u16).
 */
export const lineStride = 12;
/**
 * The same for the projects' and the transit layer's lines: x, y (f32),
 * extrusion and side as `lineStride`'s but 16-bit, as a mitre may be longer
 * than 8 bits hold, and the distance along (f32), as a line can run farther
 * than 16 bits hold.
 */
export const floatLineStride = 20;
/** An extrusion's numbers to a half-width. */
export const extrusionScale = 63;

/** Indices as they come, kept as small as they fit. */
export class Indices {
  length = 0;
  array: Uint32Array;
  constructor(size: number) {
    this.array = new Uint32Array(size);
  }
  reserve(more: number) {
    if (this.length + more <= this.array.length) return;
    const next = new Uint32Array(Math.max(this.array.length * 2, this.length + more));
    next.set(this.array.subarray(0, this.length));
    this.array = next;
  }
  triangle(a: number, b: number, c: number) {
    if (this.length + 3 > this.array.length) this.reserve(3);
    this.array[this.length++] = a;
    this.array[this.length++] = b;
    this.array[this.length++] = c;
  }
  done(vertexCount: number) {
    const used = this.array.subarray(0, this.length);
    return vertexCount <= 65536 ? new Uint16Array(used) : used.slice();
  }
}

/** Vertices as they come: one growing buffer, written as the types its attributes have. */
export class Vertices {
  /** Bytes written. */
  length = 0;
  i8!: Int8Array;
  i16!: Int16Array;
  u16!: Uint16Array;
  f32!: Float32Array;
  constructor(size: number) {
    this.use(new ArrayBuffer(size));
  }
  private use(buffer: ArrayBuffer) {
    this.i8 = new Int8Array(buffer);
    this.i16 = new Int16Array(buffer);
    this.u16 = new Uint16Array(buffer);
    this.f32 = new Float32Array(buffer);
  }
  reserve(more: number) {
    if (this.length + more <= this.i8.length) return;
    const before = this.i8;
    // Room in whole vertices of any stride: their common multiple.
    this.use(new ArrayBuffer(Math.ceil(Math.max(before.length * 2, this.length + more) / 240) * 240));
    this.i8.set(before.subarray(0, this.length));
  }
  done() {
    return this.i8.buffer.slice(0, this.length) as ArrayBuffer;
  }
}

/** Up to this long a round join is drawn as a miter (MapLibre's roundLimit). */
export const roundLimit = 1.05;
/** The longest extrusion 8 bits hold. */
const longestMiter = 127 / extrusionScale;

/** A line being added: its points, and each segment's direction and length. Kept between lines, so adding one makes no arrays. */
const scratch = { x: new Float64Array(1024), y: new Float64Array(1024), dx: new Float64Array(1024), dy: new Float64Array(1024), length: new Float64Array(1024) };
function scratchFor(points: number) {
  if (scratch.x.length < points) for (const key of ["x", "y", "dx", "dy", "length"] as const) scratch[key] = new Float64Array(points * 2);
  return scratch;
}

/**
 * Lines as strips of quads, a pair of vertices either side at each point,
 * joined as their layer says (a miter longer than its limit bevelled), their
 * ends capped. Round joins are fans of a few triangles. Each vertex carries
 * its extrusion (in half-widths) and its side's distance from the middle,
 * for the edges' antialiasing.
 */
export class LineStrip {
  private vertices = new Vertices(1 << 16);
  readonly indices = new Indices(1 << 14);
  vertexCount = 0;
  /** The batch the lines added are in (a tile's). */
  batch = 0;
  private x = 0;
  private y = 0;
  private distance = 0;
  /** A vertex's bytes: tiles' positions are 16-bit; the projects' (`float`), 32-bit floats. */
  readonly stride: number;

  constructor(private float = false) {
    this.stride = float ? floatLineStride : lineStride;
  }

  done(): MeshData {
    return { vertices: this.vertices.done(), indices: this.indices.done(this.vertexCount) };
  }

  private vertex(ex: number, ey: number, side: number, along = 0) {
    const { vertices, stride } = this;
    vertices.reserve(stride);
    const o = vertices.length;
    if (this.float) {
      const { f32, i16 } = vertices;
      const f = o / 4;
      const s = o / 2;
      f32[f] = this.x;
      f32[f + 1] = this.y;
      i16[s + 4] = Math.round(ex * extrusionScale);
      i16[s + 5] = Math.round(ey * extrusionScale);
      i16[s + 6] = side;
      i16[s + 7] = along;
      f32[f + 4] = this.distance;
    } else {
      const { i8, i16, u16 } = vertices;
      const s = o / 2;
      i16[s] = this.x;
      i16[s + 1] = this.y;
      i8[o + 4] = Math.round(ex * extrusionScale);
      i8[o + 5] = Math.round(ey * extrusionScale);
      i8[o + 6] = side;
      i8[o + 7] = along;
      u16[s + 4] = Math.round(this.distance) & 0xffff;
      u16[s + 5] = this.batch;
    }
    vertices.length += stride;
    return this.vertexCount++;
  }

  /**
   * A round join at the current point: a fan from angle `from` turning by
   * `sweep`, between two vertices made already, and what's between them and
   * the corner's inside.
   */
  private arc(from: number, sweep: number, fromIndex: number, toIndex: number, inside: number) {
    const center = this.vertex(0, 0, 0);
    this.indices.triangle(inside, fromIndex, center);
    this.indices.triangle(inside, center, toIndex);
    const steps = Math.max(1, Math.min(6, Math.ceil(Math.abs(sweep) / (Math.PI / 4))));
    let last = fromIndex;
    for (let s = 1; s < steps; s++) {
      const angle = from + (sweep * s) / steps;
      const index = this.vertex(Math.cos(angle), Math.sin(angle), 1);
      this.indices.triangle(center, last, index);
      last = index;
    }
    this.indices.triangle(center, last, toIndex);
  }

  /** Adds a line: `values` numbers of `points`, x and y in turn. */
  add(points: ArrayLike<number>, values: number, join: "miter" | "bevel" | "round", cap: "butt" | "round" | "square", miterLimit: number, closed: boolean) {
    const { x: px, y: py, dx, dy, length: lengths } = scratchFor(values / 2);
    // Repeated points out.
    let count = 0;
    for (let i = 0; i < values; i += 2)
      if (!count || points[i] !== px[count - 1] || points[i + 1] !== py[count - 1]) {
        px[count] = points[i];
        py[count++] = points[i + 1];
      }
    if (closed && count > 3 && px[0] === px[count - 1] && py[0] === py[count - 1]) count--;
    else closed = false;
    if (count < 2) return;
    const segments = closed ? count : count - 1;
    for (let i = 0; i < segments; i++) {
      const j = i + 1 === count ? 0 : i + 1;
      const ddx = px[j] - px[i];
      const ddy = py[j] - py[i];
      const length = Math.sqrt(ddx * ddx + ddy * ddy);
      dx[i] = ddx / length;
      dy[i] = ddy / length;
      lengths[i] = length;
    }
    const { indices } = this;
    // No longer than the vertices can say.
    const longest = this.float ? miterLimit : Math.min(miterLimit, longestMiter);
    this.distance = 0;
    let fromLeft = -1;
    let fromRight = -1;
    let firstLeft = -1;
    let firstRight = -1;
    for (let i = 0; i < count; i++) {
      this.x = px[i];
      this.y = py[i];
      if (i > 0) this.distance += lengths[i - 1];
      const hasIn = i > 0 || closed;
      const hasOut = i < segments;
      const inIndex = i > 0 ? i - 1 : segments - 1;
      let endLeft: number;
      let endRight: number;
      let startLeft: number;
      let startRight: number;
      if (!hasIn || !hasOut) {
        // An open line's end: its pair, then its cap.
        const ix = hasOut ? dx[i] : dx[inIndex];
        const iy = hasOut ? dy[i] : dy[inIndex];
        // The left normal, y down.
        const nx = iy;
        const ny = -ix;
        const back = hasOut ? -1 : 1;
        const sx = cap === "square" ? back * ix : 0;
        const sy = cap === "square" ? back * iy : 0;
        const left = this.vertex(nx + sx, ny + sy, 1);
        const right = this.vertex(-nx + sx, -ny + sy, -1);
        if (cap === "round") {
          // As MapLibre caps them: the line goes on half a width past its
          // end, and the shader rounds that off (its corners are past the
          // circle), two vertices where a fan would be several.
          const capLeft = this.vertex(nx + back * ix, ny + back * iy, 1, 1);
          const capRight = this.vertex(-nx + back * ix, -ny + back * iy, -1, 1);
          indices.triangle(capLeft, capRight, left);
          indices.triangle(capRight, right, left);
        }
        endLeft = startLeft = left;
        endRight = startRight = right;
      } else {
        const n0x = dy[inIndex];
        const n0y = -dx[inIndex];
        const n1x = dy[i];
        const n1y = -dx[i];
        const bx = n0x + n1x;
        const by = n0y + n1y;
        const bl = Math.sqrt(bx * bx + by * by);
        const cross = dx[inIndex] * dy[i] - dy[inIndex] * dx[i];
        const dot = dx[inIndex] * dx[i] + dy[inIndex] * dy[i];
        const miter = bl > 1e-6 ? 2 / bl : Infinity;
        const ux = bl > 1e-6 ? bx / bl : n0x;
        const uy = bl > 1e-6 ? by / bl : n0y;
        // As MapLibre joins them (line_bucket.ts): a round join is a miter
        // until the miter would be 1.05 widths long (about 35°), a bevel one
        // until it reaches the limit, a miter one past the limit a bevel.
        // Most of a road's turns are slight: fans there are triangles drawn
        // twice for nothing to see.
        const round = join === "round";
        if (dot > 0.97 || (round ? miter < roundLimit : miter <= longest)) {
          const left = this.vertex(ux * miter, uy * miter, 1);
          const right = this.vertex(-ux * miter, -uy * miter, -1);
          endLeft = startLeft = left;
          endRight = startRight = right;
        } else {
          // The inside meets at a miter (short where the turn is sharp),
          // the outside steps from one normal to the other.
          const inner = Math.min(miter, 2);
          const sign = cross > 0 ? 1 : -1;
          const innerIndex = this.vertex(-sign * ux * inner, -sign * uy * inner, -sign);
          const outIn = this.vertex(sign * n0x, sign * n0y, sign);
          const outOut = this.vertex(sign * n1x, sign * n1y, sign);
          if (round) {
            const from = Math.atan2(sign * n0y, sign * n0x);
            let sweep = Math.atan2(sign * n1y, sign * n1x) - from;
            while (sweep > Math.PI) sweep -= 2 * Math.PI;
            while (sweep < -Math.PI) sweep += 2 * Math.PI;
            this.arc(from, sweep, outIn, outOut, innerIndex);
          } else indices.triangle(innerIndex, outIn, outOut);
          if (sign > 0) {
            endLeft = outIn;
            startLeft = outOut;
            endRight = startRight = innerIndex;
          } else {
            endRight = outIn;
            startRight = outOut;
            endLeft = startLeft = innerIndex;
          }
        }
      }
      if (fromLeft >= 0) {
        indices.triangle(fromLeft, fromRight, endLeft);
        indices.triangle(fromRight, endRight, endLeft);
      }
      if (i === 0) {
        firstLeft = endLeft;
        firstRight = endRight;
      }
      fromLeft = startLeft;
      fromRight = startRight;
    }
    if (closed) {
      indices.triangle(fromLeft, fromRight, firstLeft);
      indices.triangle(fromRight, firstRight, firstLeft);
    }
  }
}
