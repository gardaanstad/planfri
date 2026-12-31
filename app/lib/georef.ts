/**
 * Putting a plan drawing on the map: the geometry behind agents' drawings
 * of what OpenStreetMap doesn't have yet (scripts/research-plan.ts).
 *
 * A drawing (a plankart, an overview map, a site plan) is an image whose
 * pixels are tied to the map by a transform: read off the coordinates a
 * plankart prints along its frame (`gridTransform`), or fitted to control
 * points (spots on the drawing paired with spots on the map,
 * `fitTransform`), then pulled onto OpenStreetMap's features of the kind an
 * ink on the drawing shows (`refineTransform`: today's railway, the coast).
 * A line or area is then traced on the drawing itself, following its ink
 * (`followInk`, `inkOutline`), and carried through the transform.
 *
 * Pure and dependency-free, so specs run it on fixtures.
 */
import type { Point } from "./data";

/** Metres east and north in a flat plane, or a drawing's pixels (x right, y down). */
export type XY = [number, number];

// ------------------------------------------------------------ the plane

/** A local flat plane in metres around `[lat0, lng0]`: x east, y north. Good to a metre over tens of km. */
export function localPlane([lat0, lng0]: Point) {
  const m = 111_195;
  const k = Math.cos((lat0 * Math.PI) / 180) * m;
  return {
    to: ([lat, lng]: Point): XY => [(lng - lng0) * k, (lat - lat0) * m],
    from: ([x, y]: XY): Point => [lat0 + y / m, lng0 + x / k],
  };
}
export type Plane = ReturnType<typeof localPlane>;

// ------------------------------------------------- Transverse Mercator

/** A Transverse Mercator projection on GRS80 (EUREF89): UTM and NTM zones. */
export type Projection = { name: string; lon0: number; lat0: number; k0: number; fe: number; fn: number };

const utm = (zone: number): Projection => ({ name: `UTM${zone}`, lon0: zone * 6 - 183, lat0: 0, k0: 0.9996, fe: 500_000, fn: 0 });
const ntm = (zone: number): Projection => ({ name: `NTM${zone}`, lon0: zone + 0.5, lat0: 58, k0: 1, fe: 100_000, fn: 1_000_000 });
/** The projections Norwegian plans are drawn in: UTM 32, 33 and 35 (EUREF89), NTM 5–30. */
export const projections: Record<string, Projection> = Object.fromEntries([
  ...[32, 33, 35].map((zone) => [`UTM${zone}`, utm(zone)]),
  ...Array.from({ length: 26 }, (_, i) => [`NTM${i + 5}`, ntm(i + 5)]),
]);

const grs80 = (() => {
  const a = 6_378_137;
  const f = 1 / 298.257222101;
  const n = f / (2 - f);
  const [n2, n3, n4] = [n * n, n * n * n, n * n * n * n];
  return {
    A: (a / (1 + n)) * (1 + n2 / 4 + n4 / 64),
    e: Math.sqrt(f * (2 - f)),
    alpha: [n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180, (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440, (61 * n3) / 240 - (103 * n4) / 140, (49561 * n4) / 161280],
    beta: [n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360, n2 / 48 + n3 / 15 - (437 * n4) / 1440, (17 * n3) / 480 - (37 * n4) / 840, (4397 * n4) / 161280],
    delta: [2 * n - (2 * n2) / 3 - 2 * n3 + (116 * n4) / 45, (7 * n2) / 3 - (8 * n3) / 5 - (227 * n4) / 45, (56 * n3) / 15 - (136 * n4) / 35, (4279 * n4) / 630],
  };
})();
const rad = Math.PI / 180;

/** Krüger's series (Karney 2011): ξ, η of a latitude and a longitude from the central meridian. */
function xiEta(lat: number, dLon: number): XY {
  const { e, alpha } = grs80;
  const phi = lat * rad;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - e * Math.atanh(e * Math.sin(phi)));
  const xiP = Math.atan2(t, Math.cos(dLon * rad));
  const etaP = Math.atanh(Math.sin(dLon * rad) / Math.sqrt(1 + t * t));
  let xi = xiP;
  let eta = etaP;
  alpha.forEach((a, i) => {
    const j = 2 * (i + 1);
    xi += a * Math.sin(j * xiP) * Math.cosh(j * etaP);
    eta += a * Math.cos(j * xiP) * Math.sinh(j * etaP);
  });
  return [xi, eta];
}

/** `[lat, lng]` to easting and northing. */
export function project(projection: Projection, [lat, lng]: Point): XY {
  const { A } = grs80;
  const [xi, eta] = xiEta(lat, lng - projection.lon0);
  const [xi0] = xiEta(projection.lat0, 0);
  return [projection.fe + projection.k0 * A * eta, projection.fn + projection.k0 * A * (xi - xi0)];
}

/** Easting and northing to `[lat, lng]`. */
export function unproject(projection: Projection, [easting, northing]: XY): Point {
  const { A, beta, delta } = grs80;
  const [xi0] = xiEta(projection.lat0, 0);
  const xi = (northing - projection.fn) / (projection.k0 * A) + xi0;
  const eta = (easting - projection.fe) / (projection.k0 * A);
  let xiP = xi;
  let etaP = eta;
  beta.forEach((b, i) => {
    const j = 2 * (i + 1);
    xiP -= b * Math.sin(j * xi) * Math.cosh(j * eta);
    etaP -= b * Math.cos(j * xi) * Math.sinh(j * eta);
  });
  const chi = Math.asin(Math.sin(xiP) / Math.cosh(etaP));
  let phi = chi;
  delta.forEach((d, i) => {
    phi += d * Math.sin(2 * (i + 1) * chi);
  });
  return [phi / rad, projection.lon0 + Math.atan2(Math.sinh(etaP), Math.cos(xiP)) / rad];
}

// ------------------------------------------------------------ transforms

/**
 * A drawing's pixels (u right, v down) to a plane's (x, y):
 * x = m[0] u + m[1] v + m[2], y = m[3] u + m[4] v + m[5].
 */
export type Transform = { kind: "similarity" | "affine"; m: [number, number, number, number, number, number] };
export type Pair = { u: XY; x: XY };

export const applyTransform = ({ m }: Transform, [u, v]: XY): XY => [m[0] * u + m[1] * v + m[2], m[3] * u + m[4] * v + m[5]];

/** Plane units per drawing pixel. */
export const transformScale = ({ m }: Transform) => Math.sqrt(Math.abs(m[0] * m[4] - m[1] * m[3]));
/** How far the drawing is turned from north up, in degrees (positive: its up points east of north). */
export const transformRotation = ({ m }: Transform) => (Math.atan2(-m[1], -m[4]) * 180) / Math.PI;

/** Least squares, by the normal equations; null when they don't determine it. */
function solve(rows: number[][], target: number[], weights?: number[]): number[] | null {
  const n = rows[0].length;
  const M = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  rows.forEach((row, r) => {
    const w = weights?.[r] ?? 1;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) M[i][j] += w * row[i] * row[j];
      M[i][n] += w * row[i] * target[r];
    }
  });
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[pivot][i])) pivot = r;
    [M[i], M[pivot]] = [M[pivot], M[i]];
    if (Math.abs(M[i][i]) < 1e-12) return null;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r][i] / M[i][i];
      for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * The transform that best takes the pairs' drawing pixels to their plane
 * points: a similarity (turn, scale, shift; the drawing's y running down)
 * from two pairs, an affine (also skew) from three when asked.
 */
export function fitTransform(pairs: Pair[], kind: Transform["kind"] = "similarity", weights?: number[]): Transform | null {
  if (kind === "affine" && pairs.length >= 3) {
    const rows = pairs.map(({ u }) => [u[0], u[1], 1]);
    const x = solve(rows, pairs.map((p) => p.x[0]), weights);
    const y = solve(rows, pairs.map((p) => p.x[1]), weights);
    return x && y ? { kind, m: [x[0], x[1], x[2], y[0], y[1], y[2]] } : null;
  }
  if (pairs.length < 2) return null;
  // x = a u + b v + tx, y = b u - a v + ty.
  const rows: number[][] = [];
  const target: number[] = [];
  const w: number[] = [];
  pairs.forEach(({ u, x }, i) => {
    rows.push([u[0], u[1], 1, 0], [-u[1], u[0], 0, 1]);
    target.push(x[0], x[1]);
    w.push(weights?.[i] ?? 1, weights?.[i] ?? 1);
  });
  const s = solve(rows, target, w);
  if (!s) return null;
  const [a, b, tx, ty] = s;
  return { kind: "similarity", m: [a, b, tx, b, -a, ty] };
}

/** How far each pair's drawing pixel lands from its plane point, in plane units. */
export const residuals = (transform: Transform, pairs: Pair[]) =>
  pairs.map(({ u, x }) => {
    const [px, py] = applyTransform(transform, u);
    return Math.hypot(px - x[0], py - x[1]);
  });

/**
 * A fit with the worst pairs dropped while enough are left: a pair off by
 * more than three times the median (and over `floor`) is taken to be a
 * wrong match. Returns the fit and which pairs it kept.
 */
export function robustFit(pairs: Pair[], kind: Transform["kind"] = "similarity", floor = 30) {
  let kept = pairs.map((_, i) => i);
  let transform = fitTransform(pairs, kind);
  const least = kind === "affine" ? 4 : 3;
  while (transform && kept.length > least) {
    // Each pair against a fit of the others: a wrong one stands out there,
    // where in a fit of all it pulls the rest towards it.
    const apart = kept.map((i) => {
      const others = fitTransform(kept.filter((k) => k !== i).map((k) => pairs[k]), kind);
      return others ? residuals(others, [pairs[i]])[0] : 0;
    });
    const worst = apart.indexOf(Math.max(...apart));
    const others = kept.filter((_, k) => k !== worst);
    const without = fitTransform(others.map((i) => pairs[i]), kind);
    if (!without) break;
    // Wrong when it lies far further off than the others lie off their own fit.
    const spread = Math.max(...residuals(without, others.map((i) => pairs[i])));
    if (apart[worst] <= Math.max(3 * spread, floor)) break;
    kept = others;
    transform = without;
  }
  return { transform, kept };
}

// -------------------------------------------------- a plankart's grid

/** A text on the drawing, its box in pixels. */
export type Label = { text: string; x: number; y: number; w: number; h: number };
/** A coordinate printed on the drawing: which axis, its value, where. */
export type GridLabel = { axis: "e" | "n"; value: number; at: XY };

/**
 * The coordinates among a drawing's texts: "Ø595600", "N 6646500",
 * "x=6646500", "E 261 000", or bare six- and seven-digit numbers (six for
 * an easting, seven for a northing, as UTM and NTM print them).
 */
export function gridLabels(labels: Label[]): GridLabel[] {
  const found: GridLabel[] = [];
  for (const label of labels) {
    const text = label.text.replace(/\s+/g, " ").trim();
    // "N 7034800", "X=1590800,00", "594 700 Ø", "Y94700mE".
    const match = /^(?:(Ø|E|Øst|X|Y|N|Nord)\s*[=:]?\s*)?(\d{1,3}(?:[ .'’]?\d{3}){1,2})(?:[.,]0+)?\s*(?:m\s*)?(Ø|E|Øst|X|Y|N|Nord)?$/i.exec(text);
    if (!match) continue;
    const value = Number(match[2].replace(/[ .'’]/g, ""));
    const prefix = (match[1] ?? match[3] ?? "").toLowerCase();
    let axis: "e" | "n" | null = null;
    if (prefix === "ø" || prefix === "e" || prefix === "øst" || prefix === "y") axis = "e";
    else if (prefix === "n" || prefix === "nord" || prefix === "x") axis = "n";
    else if (value >= 1_000_000 && value < 8_000_000) axis = "n";
    else if (value >= 10_000 && value < 1_000_000) axis = "e";
    // Norwegian X is north and Y east; a value says which better than a letter.
    if (axis === "e" && value >= 1_000_000) axis = "n";
    if (axis === "n" && value < 1_000_000 && prefix !== "n" && prefix !== "nord") axis = "e";
    if (!axis || value % 10) continue;
    found.push({ axis, value, at: [label.x + label.w / 2, label.y + label.h / 2] });
  }
  return found;
}

/**
 * The drawing's pixels to easting and northing, from its grid labels. A
 * map grid is square and the same scale both ways, so one turn and scale
 * fits both axes: an easting's label lies on its grid line (it fixes its
 * position across the line, not along it), a northing's likewise. Fitted
 * to the largest set of labels that agree, from every pair of eastings and
 * pair of northings (an inset's own grid, a scale bar's numbers, don't).
 * Null with fewer than two agreeing labels on either axis.
 */
export function gridTransform(labels: GridLabel[], tolerance = 2): { transform: Transform; used: number; error: number } | null {
  const e = labels.filter((label) => label.axis === "e");
  const n = labels.filter((label) => label.axis === "n");
  if (e.length < 2 || n.length < 2) return null;
  // E = a u + b v + c, N = b u - a v + d. Labels along one edge each (eastings
  // across the foot, northings up the side) leave the turn b open: a weak
  // pull towards north up settles it, which labels on two edges outweigh.
  const row = (label: GridLabel) => (label.axis === "e" ? [label.at[0], label.at[1], 1, 0] : [-label.at[1], label.at[0], 0, 1]);
  const span = Math.max(1, ...labels.map((label) => Math.max(Math.abs(label.at[0]), Math.abs(label.at[1]))));
  const fit = (set: GridLabel[]) =>
    solve([...set.map(row), [0, span, 0, 0]], [...set.map((label) => label.value), 0], [...set.map(() => 1), 0.01]);
  // Off by how many metres: a label agrees when within a tenth of the grid's
  // spacing (100 m apart, 10 m), its own offset from its line well inside that.
  const misfit = (coef: number[], label: GridLabel) =>
    Math.abs(row(label).reduce((sum, v, i) => sum + v * coef[i], 0) - label.value);
  const spacing = (list: GridLabel[]) => {
    const values = [...new Set(list.map((label) => label.value))].sort((x, y) => x - y);
    const gaps = values.slice(1).map((v, i) => v - values[i]).filter((gap) => gap > 0);
    return gaps.length ? Math.min(...gaps) : 100;
  };
  const step = Math.min(spacing(e), spacing(n));
  const allowed = Math.max(step / 10, tolerance);
  const pairs = (list: GridLabel[]) => {
    const out: [GridLabel, GridLabel][] = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (list[i].value !== list[j].value) out.push([list[i], list[j]]);
    // At most 60 of each, spread, so it stays quick.
    return out.length > 60 ? out.filter((_, k) => k % Math.ceil(out.length / 60) === 0) : out;
  };
  let best: GridLabel[] = [];
  for (const pe of pairs(e))
    for (const pn of pairs(n)) {
      const coef = fit([...pe, ...pn]);
      if (!coef || !Number.isFinite(coef[0]) || Math.hypot(coef[0], coef[1]) < 1e-9) continue;
      const inliers = labels.filter((label) => misfit(coef, label) <= allowed);
      if (inliers.length > best.length) best = inliers;
    }
  if (best.filter((l) => l.axis === "e").length < 2 || best.filter((l) => l.axis === "n").length < 2) return null;
  const coef = fit(best);
  if (!coef) return null;
  const [a, b, c, d] = coef;
  const transform: Transform = { kind: "similarity", m: [a, b, c, b, -a, d] };
  const error = Math.max(...best.map((label) => misfit(coef, label)));
  return { transform, used: best.length, error };
}

/** The projection a drawing's text names: "UTM sone 32", "EUREF89 UTM33", "NTM sone 10", "NTM10". */
function namedProjections(texts: string[]): string[] {
  const all = texts.join(" ");
  const found = new Set<string>();
  for (const match of all.matchAll(/\b(UTM|NTM)[\s-]*(?:sone|zone)?[\s-]*(\d{1,2})\b/gi)) {
    const name = `${match[1].toUpperCase()}${Number(match[2])}`;
    if (projections[name]) found.add(name);
  }
  for (const match of all.matchAll(/\bEPSG:?\s*(258(3[235])|51(0[5-9]|[12]\d|30))\b/gi)) {
    const code = Number(match[1]);
    found.add(code >= 25800 ? `UTM${code - 25800}` : `NTM${code - 5100}`);
  }
  return [...found];
}
/** Where the coordinates a drawing prints put it: its pixels to east and north, in the projections they could be in. None where it prints none that agree. */
export function gridPlacing(labels: Label[], { width, height }: { width: number; height: number }) {
  const grid = gridTransform(gridLabels(labels));
  if (!grid) return undefined;
  const named = namedProjections(labels.map(({ text }) => text));
  // Without a name, the values tell UTM (northings of millions) from NTM.
  const northing = applyTransform(grid.transform, [width / 2, height / 2])[1];
  const guessed = northing > 5_000_000 ? ["UTM32", "UTM33", "UTM35"] : Object.keys(projections).filter((name) => name.startsWith("NTM"));
  return { ...grid, projections: named.length ? named : guessed };
}

// ------------------------------------------------- refining on OSM

/** The nearest point on a set of lines, within a reach, by a grid of cells. */
export function nearestOnLines(lines: XY[][], cell = 200) {
  const cells = new Map<string, number[]>();
  const segments: [number, number, number, number][] = [];
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const index = segments.push([a[0], a[1], b[0], b[1]]) - 1;
      for (let cx = Math.floor(Math.min(a[0], b[0]) / cell); cx <= Math.floor(Math.max(a[0], b[0]) / cell); cx++)
        for (let cy = Math.floor(Math.min(a[1], b[1]) / cell); cy <= Math.floor(Math.max(a[1], b[1]) / cell); cy++) {
          const key = `${cx},${cy}`;
          (cells.get(key) ?? cells.set(key, []).get(key)!).push(index);
        }
    }
  return (p: XY, reach: number): { at: XY; d: number; normal: XY } | null => {
    let best: { at: XY; d: number; normal: XY } | null = null;
    const r = Math.ceil(reach / cell);
    const [cx, cy] = [Math.floor(p[0] / cell), Math.floor(p[1] / cell)];
    const seen = new Set<number>();
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++)
        for (const index of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (seen.has(index)) continue;
          seen.add(index);
          const [ax, ay, bx, by] = segments[index];
          const vx = bx - ax;
          const vy = by - ay;
          const len = vx * vx + vy * vy;
          const t = len ? Math.max(0, Math.min(1, ((p[0] - ax) * vx + (p[1] - ay) * vy) / len)) : 0;
          const at: XY = [ax + vx * t, ay + vy * t];
          const d = Math.hypot(p[0] - at[0], p[1] - at[1]);
          const length = Math.sqrt(len) || 1;
          if (d <= reach && (!best || d < best.d)) best = { at, d, normal: [-vy / length, vx / length] };
        }
    return best;
  };
}

export type Refinement = {
  transform: Transform;
  /** Pixels of the ink that lie on the features after it, of those near them. */
  matched: number;
  /** Their median distance to the features, in plane units. */
  median: number;
  /** How far the drawing moved, at its control points, in plane units. */
  moved: number;
  converged: boolean;
};

/**
 * A rough fit pulled onto the map: the drawing's pixels of an ink that
 * shows a kind of feature (today's railway, the shore) are paired with the
 * nearest point on that kind of feature, the transform fitted to the pairs,
 * and again, the reach shrinking as they come together so pixels that show
 * something else stop counting. Control points keep a say (a tenth of the
 * weight), so it can't slide along a straight railway for good.
 */
export function refineTransform(
  start: Transform,
  samples: XY[],
  nearest: (p: XY, reach: number) => { at: XY; d: number; normal?: XY } | null,
  anchors: Pair[] = [],
  { reach = 800, rounds = 40 } = {},
): Refinement {
  let transform = start;
  let median = Infinity;
  let matched = 0;
  let converged = false;
  for (let round = 0; round < rounds; round++) {
    const pairs: Pair[] = [];
    const normals: XY[] = [];
    const distances: number[] = [];
    for (const u of samples) {
      const hit = nearest(applyTransform(transform, u), reach);
      if (!hit) continue;
      pairs.push({ u, x: hit.at });
      normals.push(hit.normal ?? [0, 0]);
      distances.push(hit.d);
    }
    if (pairs.length < 20) break;
    // Control points lead at first, then fade: they bring the ink near its
    // features, which then place it more closely than a place's name can.
    const weight = anchors.length ? (pairs.length / 5 / anchors.length) * 0.8 ** round : 0;
    const next =
      start.kind === "similarity"
        ? fitAcross(pairs, normals, anchors, weight)
        : fitTransform([...pairs, ...anchors], start.kind, [...pairs.map(() => 1), ...anchors.map(() => weight)]);
    if (!next) break;
    const shift = Math.max(...[[0, 0], [1000, 0], [0, 1000]].map((u) => {
      const [a, b] = [applyTransform(transform, u as XY), applyTransform(next, u as XY)];
      return Math.hypot(a[0] - b[0], a[1] - b[1]) / 1000;
    }));
    transform = next;
    distances.sort((a, b) => a - b);
    median = distances[Math.floor(distances.length / 2)];
    matched = pairs.length;
    reach = Math.max(median * 3, Math.min(reach * 0.8, median * 5), 15);
    if (shift * transformScale(transform) * 1000 < 0.5 && round > 5) {
      converged = round > 15;
      if (converged) break;
    }
  }
  const probes: XY[] = anchors.length ? anchors.map((a) => a.u) : [[0, 0]];
  const moved = Math.max(
    ...probes.map((u) => {
      const [a, b] = [applyTransform(start, u), applyTransform(transform, u)];
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    }),
  );
  return { transform, matched, median, moved, converged };
}

/**
 * A similarity fitted mostly across the features: each pixel's distance to
 * its feature measured along the feature's normal (so it may slide along a
 * line it lies on, which point to point would hold it back from), a little
 * point to point to keep it from sliding off for good, and the control
 * points at their weight.
 */
function fitAcross(pairs: Pair[], normals: XY[], anchors: Pair[], anchorWeight: number): Transform | null {
  const rows: number[][] = [];
  const target: number[] = [];
  const weights: number[] = [];
  pairs.forEach(({ u, x }, i) => {
    const [nx, ny] = normals[i];
    const [pu, pv] = u;
    // n · (T(u) - x) = 0, T(u) = (a u + b v + tx, b u - a v + ty).
    rows.push([nx * pu - ny * pv, nx * pv + ny * pu, nx, ny]);
    target.push(nx * x[0] + ny * x[1]);
    weights.push(1);
    rows.push([pu, pv, 1, 0], [-pv, pu, 0, 1]);
    target.push(x[0], x[1]);
    weights.push(0.05, 0.05);
  });
  for (const { u, x } of anchors) {
    rows.push([u[0], u[1], 1, 0], [-u[1], u[0], 0, 1]);
    target.push(x[0], x[1]);
    weights.push(anchorWeight, anchorWeight);
  }
  const s = solve(rows, target, weights);
  if (!s) return null;
  const [a, b, tx, ty] = s;
  return { kind: "similarity", m: [a, b, tx, b, -a, ty] };
}

// ------------------------------------------------------------- inks

/** An image's pixels of one ink: 1 where it is. */
export type Mask = { data: Uint8Array; width: number; height: number };

/** "#e3000f" to [r, g, b]. */
export function parseColour(text: string): [number, number, number] | null {
  const hex = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(text.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

/** The pixels of an RGB image (3 bytes each) within `tolerance` of a colour. */
export function inkMask(rgb: Uint8Array, width: number, height: number, colour: [number, number, number], tolerance = 60): Mask {
  const data = new Uint8Array(width * height);
  const limit = tolerance * tolerance;
  for (let i = 0; i < data.length; i++) {
    const dr = rgb[i * 3] - colour[0];
    const dg = rgb[i * 3 + 1] - colour[1];
    const db = rgb[i * 3 + 2] - colour[2];
    if (dr * dr + dg * dg + db * db <= limit) data[i] = 1;
  }
  return { data, width, height };
}

/** The nearest pixel of the ink within `reach` pixels, or the spot itself. */
export function snapToInk(mask: Mask, [x, y]: XY, reach = 20): XY {
  let best: XY = [Math.round(x), Math.round(y)];
  let bestD = Infinity;
  for (let dy = -reach; dy <= reach; dy++)
    for (let dx = -reach; dx <= reach; dx++) {
      const px = Math.round(x) + dx;
      const py = Math.round(y) + dy;
      if (px < 0 || py < 0 || px >= mask.width || py >= mask.height || !mask.data[py * mask.width + px]) continue;
      const d = dx * dx + dy * dy;
      if (d < bestD) [best, bestD] = [[px, py], d];
    }
  return best;
}

/**
 * How deep in the ink each pixel of a window lies: its distance in pixels
 * to the nearest pixel off the ink (chamfer 3-4, so near enough round), 0
 * off the ink.
 */
function depthIn(mask: Mask, x0: number, y0: number, w: number, h: number): Float32Array {
  const depth = new Float32Array(w * h);
  const big = 1e6;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) depth[y * w + x] = mask.data[(y + y0) * mask.width + x + x0] ? big : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : depth[y * w + x]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!depth[i]) continue;
      depth[i] = Math.min(depth[i], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!depth[i]) continue;
      depth[i] = Math.min(depth[i], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
    }
  for (let i = 0; i < depth.length; i++) depth[i] /= 3;
  return depth;
}

/**
 * Along the ink from point to point: the cheapest way through the pixels,
 * where a pixel of the ink costs about 1 (less the deeper in the ink it
 * lies, so the path keeps to a thick line's middle, not one edge) and one
 * off it `offInk`, so it jumps gaps (a dotted tunnel, a label across it)
 * only where it must. Searched within a window round each leg.
 */
export function followInk(mask: Mask, points: XY[], offInk = 12): XY[] {
  const path: XY[] = [];
  const { width, height } = mask;
  for (let leg = 1; leg < points.length; leg++) {
    const a = snapToInk(mask, points[leg - 1]);
    const b = snapToInk(mask, points[leg]);
    const pad = 40 + Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]) * 0.3);
    const x0 = Math.max(0, Math.min(a[0], b[0]) - pad);
    const y0 = Math.max(0, Math.min(a[1], b[1]) - pad);
    const x1 = Math.min(width - 1, Math.max(a[0], b[0]) + pad);
    const y1 = Math.min(height - 1, Math.max(a[1], b[1]) + pad);
    const w = x1 - x0 + 1;
    const depth = depthIn(mask, x0, y0, w, y1 - y0 + 1);
    const cost = new Float64Array(w * (y1 - y0 + 1)).fill(Infinity);
    const previous = new Int32Array(cost.length).fill(-1);
    const index = (x: number, y: number) => (y - y0) * w + (x - x0);
    const start = index(a[0], a[1]);
    const goal = index(b[0], b[1]);
    cost[start] = 0;
    const heap = new Heap();
    heap.push(start, 0);
    while (heap.size) {
      const [node, spent] = heap.pop();
      if (spent > cost[node]) continue;
      if (node === goal) break;
      const x = (node % w) + x0;
      const y = Math.floor(node / w) + y0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < x0 || ny < y0 || nx > x1 || ny > y1) continue;
          const next = index(nx, ny);
          const d = depth[next];
          const step = (dx && dy ? Math.SQRT2 : 1) * (d > 0 ? 1 + 1.5 / d : offInk);
          if (spent + step < cost[next]) {
            cost[next] = spent + step;
            previous[next] = node;
            heap.push(next, spent + step);
          }
        }
    }
    const legPath: XY[] = [];
    for (let node = goal; node !== -1; node = previous[node]) legPath.push([(node % w) + x0, Math.floor(node / w) + y0]);
    legPath.reverse();
    path.push(...(leg > 1 ? legPath.slice(1) : legPath));
  }
  return path;
}

/**
 * The outline of the ink's patch round each seed, joined: the pixels of
 * the ink connected to a seed, with holes (its labels, hatching) filled,
 * traced round. Null when no seed lies on the ink.
 */
export function inkOutline(mask: Mask, seeds: XY[]): XY[] | null {
  const { width, height } = mask;
  const region = new Uint8Array(width * height);
  const stack: number[] = [];
  for (const seed of seeds) {
    const [x, y] = snapToInk(mask, seed, 6);
    const i = y * width + x;
    if (mask.data[i] && !region[i]) {
      region[i] = 1;
      stack.push(i);
    }
  }
  if (!stack.length) return null;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width;
    const y = (i - x) / width;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (mask.data[j] && !region[j]) {
        region[j] = 1;
        stack.push(j);
      }
    }
  }
  // Holes filled: what the outside can't reach is inside.
  const outside = new Uint8Array(width * height);
  const edge: number[] = [];
  for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) edge.push(y * width, y * width + width - 1);
  for (const i of edge) if (!region[i] && !outside[i]) {
    outside[i] = 1;
    stack.push(i);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width;
    const y = (i - x) / width;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (!region[j] && !outside[j]) {
        outside[j] = 1;
        stack.push(j);
      }
    }
  }
  // The patches left (holes filled), the largest one's outline.
  const patch = new Int32Array(width * height);
  let largest = 0;
  let largestSize = 0;
  let label = 0;
  for (let i = 0; i < width * height; i++) {
    if (outside[i] || patch[i]) continue;
    label++;
    let size = 0;
    patch[i] = label;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop()!;
      size++;
      const x = j % width;
      const y = (j - x) / width;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const k = ny * width + nx;
        if (!outside[k] && !patch[k]) {
          patch[k] = label;
          stack.push(k);
        }
      }
    }
    if (size > largestSize) [largest, largestSize] = [label, size];
  }
  return traceOutline((x, y) => x >= 0 && y >= 0 && x < width && y < height && patch[y * width + x] === largest, width, height);
}

/** The boundary of a patch of pixels, round it once (Moore neighbourhood, Jacob's stop). */
function traceOutline(inside: (x: number, y: number) => boolean, width: number, height: number): XY[] | null {
  let start = -1;
  for (let i = 0; i < width * height && start < 0; i++) if (inside(i % width, Math.floor(i / width))) start = i;
  if (start < 0) return null;
  const sx = start % width;
  const sy = (start - sx) / width;
  const around: XY[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const outline: XY[] = [[sx, sy]];
  let [cx, cy] = [sx, sy];
  // The first pixel is the patch's top-left, so it was entered from the west.
  let from = 4;
  let second: XY | null = null;
  for (let steps = 0; steps < width * height * 4; steps++) {
    let next: XY | null = null;
    for (let k = 0; k < 8; k++) {
      const dir = (from + 1 + k) % 8;
      const nx = cx + around[dir][0];
      const ny = cy + around[dir][1];
      if (inside(nx, ny)) {
        next = [nx, ny];
        from = (dir + 4) % 8;
        break;
      }
    }
    if (!next) break;
    // Round once: back at the start, about to take the first step again.
    if (cx === sx && cy === sy && second && next[0] === second[0] && next[1] === second[1]) break;
    if (!second) second = next;
    [cx, cy] = next;
    if (!(cx === sx && cy === sy)) outline.push([cx, cy]);
  }
  return outline;
}

/** Rings (in pixels) filled into a mask `width` × `height`, by scanlines. */
export function fillRings(rings: XY[][], width: number, height: number): Mask {
  const data = new Uint8Array(width * height);
  for (const ring of rings) {
    for (let y = 0; y < height; y++) {
      const cy = y + 0.5;
      const xs: number[] = [];
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = ring[i];
        const [bx, by] = ring[(i + 1) % ring.length];
        if ((ay <= cy && by > cy) || (by <= cy && ay > cy)) xs.push(ax + ((cy - ay) / (by - ay)) * (bx - ax));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(width - 1, Math.floor(xs[k + 1] - 0.5)); x++) data[y * width + x] = 1;
    }
  }
  return { data, width, height };
}

/** A mask grown by `by` pixels then shrunk back (a square's reach, row then column): slivers and thin lines across patches closed. */
export function closeMask(mask: Mask, by = 1): Mask {
  const { width, height } = mask;
  // A pass along rows or columns: any (grow) or all (shrink) within `by`.
  const pass = (source: Uint8Array, grow: boolean, rows: boolean) => {
    const out = new Uint8Array(source.length);
    const [outer, inner] = rows ? [height, width] : [width, height];
    const at = (o: number, i: number) => (rows ? o * width + i : i * width + o);
    for (let o = 0; o < outer; o++) {
      // Count of set pixels in the window, slid along.
      let count = 0;
      for (let i = 0; i < Math.min(by, inner); i++) count += source[at(o, i)];
      for (let i = 0; i < inner; i++) {
        if (i + by < inner) count += source[at(o, i + by)];
        if (i - by - 1 >= 0) count -= source[at(o, i - by - 1)];
        const size = Math.min(inner - 1, i + by) - Math.max(0, i - by) + 1;
        out[at(o, i)] = grow ? (count > 0 ? 1 : 0) : count === size ? 1 : 0;
      }
    }
    return out;
  };
  const grown = pass(pass(mask.data, true, true), true, false);
  return { ...mask, data: pass(pass(grown, false, true), false, false) };
}

/**
 * A path traced pixel by pixel, smoothed: each point moved to the mean of
 * those within `radius` along it, `passes` times, so a pixel staircase or
 * a blurred line's wobble becomes the curve it was drawn as. The ends stay
 * (a closed ring has none: it wraps round).
 */
export function smoothPath(points: XY[], radius: number, { passes = 2, closed = false } = {}): XY[] {
  const r = Math.max(0, Math.round(radius));
  if (points.length < 3 || !r) return points;
  let current = points;
  const n = points.length;
  for (let pass = 0; pass < passes; pass++) {
    const next: XY[] = [];
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) {
        next.push(current[i]);
        continue;
      }
      // Narrower near an open path's ends, so they don't pull in.
      const reach = closed ? r : Math.min(r, i, n - 1 - i);
      let sx = 0;
      let sy = 0;
      for (let k = -reach; k <= reach; k++) {
        const [x, y] = current[closed ? (i + k + n) % n : i + k];
        sx += x;
        sy += y;
      }
      next.push([sx / (2 * reach + 1), sy / (2 * reach + 1)]);
    }
    current = next;
  }
  return current;
}

/** A path's points within `tolerance` of it dropped (Douglas–Peucker), in its own units. */
export function thin(points: XY[], tolerance: number): XY[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    const [ax, ay] = points[first];
    const [bx, by] = points[last];
    const length = Math.hypot(bx - ax, by - ay);
    let worst = -1;
    let worstD = tolerance;
    for (let i = first + 1; i < last; i++) {
      const [px, py] = points[i];
      const d = length ? Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / length : Math.hypot(px - ax, py - ay);
      if (d > worstD) [worst, worstD] = [i, d];
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** A binary min-heap of nodes by cost. */
class Heap {
  private nodes: number[] = [];
  private costs: number[] = [];
  get size() {
    return this.nodes.length;
  }
  push(node: number, cost: number) {
    let i = this.nodes.length;
    this.nodes.push(node);
    this.costs.push(cost);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.costs[parent] <= cost) break;
      this.nodes[i] = this.nodes[parent];
      this.costs[i] = this.costs[parent];
      i = parent;
    }
    this.nodes[i] = node;
    this.costs[i] = cost;
  }
  pop(): [number, number] {
    const top: [number, number] = [this.nodes[0], this.costs[0]];
    const node = this.nodes.pop()!;
    const cost = this.costs.pop()!;
    if (this.nodes.length) {
      let i = 0;
      for (;;) {
        let child = i * 2 + 1;
        if (child >= this.nodes.length) break;
        if (child + 1 < this.nodes.length && this.costs[child + 1] < this.costs[child]) child++;
        if (this.costs[child] >= cost) break;
        this.nodes[i] = this.nodes[child];
        this.costs[i] = this.costs[child];
        i = child;
      }
      this.nodes[i] = node;
      this.costs[i] = cost;
    }
    return top;
  }
}
