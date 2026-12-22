/**
 * Triangles written small. A polygon's triangles hang together by their
 * edges, so they're walked from one to the next, and each says only its far
 * corner, seen from the edge it was reached by: about a byte where three
 * corners are three or four, and those were most of the overview's tiles.
 *
 * The walk is depth first. A run starts with a triangle's three corners.
 * From then on each edge walked to is asked for a triangle beyond it: a bit
 * says whether there's one not yet written. An edge between two points that
 * follow each other is the polygon's own rim, with nothing beyond it, and
 * isn't asked; should it have something after all, that starts a run of its
 * own.
 */

const zigzag = (value: number) => (value >= 0 ? value * 2 : -value * 2 - 1);
const unzigzag = (value: number) => (value >>> 1) ^ -(value & 1);
const onRim = (u: number, v: number) => u - v === 1 || v - u === 1;

/** Indices into `uint`s, three a triangle: how many triangles, the bits, then the corners. The triangles come back in another order, and turned. */
export function writeTriangles(indices: ArrayLike<number>, uint: (value: number) => void) {
  const count = indices.length / 3;
  const edgeOf = (u: number, v: number) => (u < v ? u * 2 ** 26 + v : v * 2 ** 26 + u);
  /** The triangles at each edge. */
  const beside = new Map<number, number[]>();
  for (let i = 0; i < indices.length; i++) {
    const edge = edgeOf(indices[i], indices[i % 3 === 2 ? i - 2 : i + 1]);
    const list = beside.get(edge);
    const triangle = Math.floor(i / 3);
    if (list) list.push(triangle);
    else beside.set(edge, [triangle]);
  }
  const written = new Uint8Array(count);
  const bits: number[] = [];
  const corners: number[] = [];
  let last = 0;
  for (let first = 0; first < count; first++) {
    if (written[first]) continue;
    written[first] = 1;
    const [a, b, c] = [indices[first * 3], indices[first * 3 + 1], indices[first * 3 + 2]];
    corners.push(zigzag(a - last), zigzag(b - a), zigzag(c - b));
    last = a;
    const edges = [c, a, b, c, a, b];
    while (edges.length) {
      const v = edges.pop()!;
      const u = edges.pop()!;
      if (onRim(u, v)) continue;
      const next = beside.get(edgeOf(u, v))!.find((triangle) => !written[triangle]);
      bits.push(next === undefined ? 0 : 1);
      if (next === undefined) continue;
      written[next] = 1;
      let far = 0;
      for (let k = 0; k < 3; k++) if (indices[next * 3 + k] !== u && indices[next * 3 + k] !== v) far = indices[next * 3 + k];
      // From whichever end of the edge is nearer.
      corners.push(Math.min(zigzag(far - v) * 2, zigzag(far - u) * 2 + 1));
      edges.push(far, v, u, far);
    }
  }
  uint(count);
  uint(bits.length);
  for (let i = 0; i < bits.length; i += 7) {
    let seven = 0;
    for (let k = 0; k < 7; k++) seven |= (bits[i + k] ?? 0) << k;
    uint(seven);
  }
  for (const corner of corners) uint(corner);
}

let edges = new Int32Array(1024);

/** What `writeTriangles` wrote, read with `uint`: `triangle` is given each one's corners. */
export function readTriangles(uint: () => number, triangle: (a: number, b: number, c: number) => void) {
  let left = uint();
  const bits = new Uint8Array(Math.ceil(uint() / 7));
  for (let i = 0; i < bits.length; i++) bits[i] = uint();
  let bit = 0;
  let last = 0;
  while (left > 0) {
    const a = last + unzigzag(uint());
    const b = a + unzigzag(uint());
    const c = b + unzigzag(uint());
    last = a;
    triangle(a, b, c);
    left--;
    edges.set([c, a, b, c, a, b]);
    let depth = 6;
    while (depth) {
      const v = edges[--depth];
      const u = edges[--depth];
      if (onRim(u, v)) continue;
      const more = (bits[Math.floor(bit / 7)] >> (bit % 7)) & 1;
      bit++;
      if (!more) continue;
      const code = uint();
      const far = (code & 1 ? u : v) + unzigzag(code >>> 1);
      triangle(u, v, far);
      left--;
      if (depth + 4 > edges.length) {
        const deeper = new Int32Array(edges.length * 2);
        deeper.set(edges);
        edges = deeper;
      }
      edges[depth++] = far;
      edges[depth++] = v;
      edges[depth++] = u;
      edges[depth++] = far;
    }
  }
}
