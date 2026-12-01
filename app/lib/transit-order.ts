/**
 * The order of each corridor's strands (see transit-build.ts), chosen for
 * the network as a whole, as a transit diagram is drawn: lines running
 * together keep their places from end to end, a line branching off runs on
 * the side it leaves by, and two lines that must cross cross once: where
 * one of them branches off if they can, else at a junction, and only on a
 * stretch where nothing branches if nowhere else will do.
 *
 * Corridors meet at nodes, each leaving its node with its strands side by
 * side. A strand's way through a node joins two corridors, and two ways
 * cross when their ends interleave around the node, so what an ordering
 * costs is a sum over pairs of strands, each pair's cost turning only on
 * which of the two runs left of the other on each corridor they share.
 * Each pair is solved for the whole network at once (a minimum cut: on
 * which corridors a runs left of b), each corridor's order follows from
 * its pairs, and corridors are then reordered one at a time, each the best
 * it can be beside its neighbours, until none changes: where three pairs
 * disagree, the ordering that crosses least wins. Two strands that still
 * cross on through a node swap over as they come in (`swapTargets`).
 *
 * Pure and dependency-free.
 */

export type OrderChain = {
  ends: [string, string];
  /**
   * Where the corridor heads from each end, some way out: anticlockwise
   * from east, in radians, in the map's plane.
   */
  angles: [number, number];
  /** From its start to its end, anticlockwise from east (radians). */
  bearing: number;
  /** In metres: the longer a corridor, the more a tie on it weighs. */
  length: number;
  /** Slot 0 is leftmost along the corridor's direction. Reordered in place. */
  strands: { color: string; lines: number[] }[];
};

/** What a crossing costs, by where it falls. */
const crossingCost = {
  /** A line branching off, or joining, across another. */
  fork: 1,
  /** Two lines running on together, swapping places at a junction. */
  junction: 2,
  /** Or where nothing branches: where a line ends or joins on a stretch. */
  stretch: 3,
};

type End = { chain: number; start: boolean; angle: number };
/**
 * A crossing that turns on how a pair of strands lie on one or two
 * corridors: its cost by `x` of each (bit k for `chains[k]`), x being 1
 * when the pair's first strand runs left of its second.
 */
type Term = { a: string; b: string; chains: number[]; table: number[] };

/**
 * The corridor ends at each node, anticlockwise, and each colour's ways
 * through it: between two ends that share one of its lines, or between the
 * only two ends it has, which draw as one.
 */
function nodesOf(chains: OrderChain[]) {
  const nodes = new Map<string, End[]>();
  chains.forEach((chain, index) => {
    for (const start of [true, false]) {
      const node = chain.ends[start ? 0 : 1];
      const ends = nodes.get(node) ?? [];
      ends.push({ chain: index, start, angle: chain.angles[start ? 0 : 1] });
      nodes.set(node, ends);
    }
  });
  const linesOf = chains.map(
    (chain) => new Map(chain.strands.map((strand) => [strand.color, new Set(strand.lines)])),
  );
  return [...nodes].map(([node, ends]) => {
    ends.sort((p, q) => p.angle - q.angle || p.chain - q.chain || Number(q.start) - Number(p.start));
    const at = new Map<string, number[]>();
    ends.forEach((end, i) => {
      for (const color of linesOf[end.chain].keys()) at.set(color, [...(at.get(color) ?? []), i]);
    });
    const ways = new Map<string, [number, number][]>();
    for (const [color, list] of at) {
      const found: [number, number][] = [];
      for (let p = 0; p < list.length; p++)
        for (let q = p + 1; q < list.length; q++) {
          const a = linesOf[ends[list[p]].chain].get(color)!;
          const b = linesOf[ends[list[q]].chain].get(color)!;
          if (list.length === 2 || [...a].some((line) => b.has(line))) found.push([list[p], list[q]]);
        }
      if (found.length) ways.set(color, found);
    }
    return { node, ends, ways };
  });
}

/**
 * Every crossing that turns on the order, by pair of strands, and how many
 * cross whatever the order: ways crossing at a node through four corridors.
 */
function crossingTerms(chains: OrderChain[]) {
  const hasColor = chains.map((chain) => new Set(chain.strands.map((strand) => strand.color)));
  const terms = new Map<string, Term[]>();
  let fixedCrossings = 0;
  for (const { ends, ways } of nodesOf(chains)) {
    if (ends.length < 2) continue;
    const colors = [...ways.keys()].sort();
    for (let p = 0; p < colors.length; p++)
      for (let q = p + 1; q < colors.length; q++) {
        const [a, b] = [colors[p], colors[q]];
        for (const wa of ways.get(a)!)
          for (const wb of ways.get(b)!) {
            const shared = wa.filter((i) => wb.includes(i));
            const same = shared.length === 2;
            const weight = same ? (ends.length === 2 ? crossingCost.stretch : crossingCost.junction) : crossingCost.fork;
            const involved = [...new Set(shared.map((i) => ends[i].chain))];
            // Where each port lies around the node: its end's place, and
            // within an end both strands share, which comes first
            // anticlockwise. Leaving the node along a corridor, its slot 0
            // (its left) comes last; arriving, first.
            const table = Array.from({ length: 1 << involved.length }, (_, bits) => {
              const place = (i: number, first: boolean) => {
                if (!shared.includes(i)) return i * 2;
                const x = (bits >> involved.indexOf(ends[i].chain)) & 1;
                const aFirst = ends[i].start ? !x : !!x;
                return i * 2 + (aFirst === first ? 0 : 1);
              };
              return crosses(place(wa[0], true), place(wa[1], true), place(wb[0], false), place(wb[1], false))
                ? weight
                : 0;
            });
            if (!involved.length) {
              if (table[0]) fixedCrossings++;
              continue;
            }
            const key = `${a}\n${b}`;
            const list = terms.get(key) ?? [];
            list.push({ a, b, chains: involved, table });
            terms.set(key, list);
          }
      }
  }
  return { terms, fixedCrossings, hasColor };
}

/** x for a pair on a corridor as it is: 1 if a runs left of b. */
const xOf = (chain: OrderChain, a: string, b: string) => {
  const slot = (color: string) => chain.strands.findIndex((strand) => strand.color === color);
  return slot(a) < slot(b) ? 1 : 0;
};

/** How many times strands cross at nodes, as the corridors are ordered now. */
export function countCrossings(chains: OrderChain[]) {
  const { terms, fixedCrossings } = crossingTerms(chains);
  let crossings = fixedCrossings;
  for (const list of terms.values())
    for (const term of list)
      if (term.table[term.chains.reduce((bits, chain, k) => bits | (xOf(chains[chain], term.a, term.b) << k), 0)])
        crossings++;
  return crossings;
}

/**
 * Where two corridors meet with strands they share in a different order (a
 * crossing no order could spare), the lesser of the two swaps them as it
 * comes in, so they cross over in a short X instead of jumping at the
 * node. The lesser has fewer strands; of two as wide, the longer, which has
 * room to. For each corridor's start and end: the slot each of its strands
 * moves to there, or null where they stay.
 */
export function swapTargets(chains: OrderChain[]) {
  const targets = chains.map((): [number[] | null, number[] | null] => [null, null]);
  // Colours as they lie at an end, swapped or not, slot 0 first.
  const arranged = (end: End) => {
    const colors = chains[end.chain].strands.map((strand) => strand.color);
    const moved = targets[end.chain][end.start ? 0 : 1];
    if (!moved) return colors;
    const out = [...colors];
    moved.forEach((slot, i) => (out[slot] = colors[i]));
    return out;
  };
  const rank = (p: End, q: End) =>
    chains[q.chain].strands.length - chains[p.chain].strands.length ||
    chains[p.chain].length - chains[q.chain].length ||
    p.chain - q.chain ||
    Number(p.start) - Number(q.start);
  for (const { ends, ways } of nodesOf(chains)) {
    // Greatest first: each end follows one greater than itself, as it lies.
    const order = ends.map((_, i) => i).sort((p, q) => rank(ends[p], ends[q]));
    order.forEach((e, k) => {
      let partner = -1;
      let shared = new Set<string>();
      for (const f of order.slice(0, k)) {
        const both = new Set(
          [...ways].flatMap(([color, list]) =>
            list.some(([p, q]) => (p === e && q === f) || (p === f && q === e)) ? [color] : [],
          ),
        );
        if (both.size > shared.size) {
          partner = f;
          shared = both;
        }
      }
      if (shared.size < 2) return;
      // Running on through the node, left stays left; both leaving it, or
      // both arriving, the partner's left is this one's right.
      const theirs = arranged(ends[partner]).filter((color) => shared.has(color));
      if (ends[partner].start === ends[e].start) theirs.reverse();
      const own = arranged(ends[e]);
      const next = [...own];
      let taken = 0;
      own.forEach((color, slot) => {
        if (shared.has(color)) next[slot] = theirs[taken++];
      });
      if (next.every((color, slot) => color === own[slot])) return;
      targets[ends[e].chain][ends[e].start ? 0 : 1] = own.map((color) => next.indexOf(color));
    });
  }
  return targets;
}

export function orderStrands(chains: OrderChain[], rank: (chain: number, color: string) => number) {
  const { terms, hasColor } = crossingTerms(chains);

  /**
   * Ties go one way across the whole map: the colour ranked first runs on
   * the north-west side, so on a corridor heading east to north, on its
   * left. 1 if that puts a left of b here, else -1.
   */
  const lean = (chain: number, a: string, b: string) => {
    // Heading within a right angle of north-east, its left is north-west.
    const northWestLeft = Math.cos(chains[chain].bearing - Math.PI / 4) > 0;
    return (rank(chain, a) <= rank(chain, b)) === northWestLeft ? 1 : -1;
  };

  // Each pair on its own, for the whole network: on which corridors its
  // first strand runs left of its second.
  const preferred = chains.map(() => new Map<string, number>());
  for (const [key, list] of terms) {
    const { a, b } = list[0];
    const on = chains.flatMap((_, index) => (hasColor[index].has(a) && hasColor[index].has(b) ? [index] : []));
    // A tie weighs more on a longer corridor, so a crossing that could
    // fall anywhere leaves the shortest stretch out of the usual order.
    const x = solvePair(on, list, (chain) => [0, -lean(chain, a, b) * 1e-6 * (1 + chains[chain].length / 1000)]);
    on.forEach((chain, i) => preferred[chain].set(key, x[i]));
  }
  const pairKey = (a: string, b: string) => (a < b ? `${a}\n${b}` : `${b}\n${a}`);
  // x for a pair on a corridor, as ordered now.
  const slots = chains.map((chain) => new Map(chain.strands.map((strand, i) => [strand.color, i])));
  const xNow = (chain: number, a: string, b: string) => (slots[chain].get(a)! < slots[chain].get(b)! ? 1 : 0);
  const reorder = (index: number, order: number[]) => {
    const strands = order.map((i) => chains[index].strands[i]);
    chains[index].strands.splice(0, strands.length, ...strands);
    slots[index] = new Map(strands.map((strand, i) => [strand.color, i]));
  };

  // Each corridor's order from its pairs.
  chains.forEach((chain, index) => {
    const n = chain.strands.length;
    if (n < 2) return;
    const order = bestOrder(n, (i, j) => {
      const [a, b] = [chain.strands[i].color, chain.strands[j].color];
      const want = preferred[index].get(pairKey(a, b));
      // Cost of a before b: left of it.
      if (want === undefined) return lean(index, a, b) > 0 ? 0 : 1e-6;
      return (a < b ? want === 0 : want === 1) ? 1 : 0;
    });
    reorder(index, order);
  });

  // Then each corridor the best it can be beside its neighbours, until
  // none changes: what three pairs disagree on, the crossings settle.
  const byChain = chains.map(() => [] as { key: string; term: Term }[]);
  for (const [key, list] of terms)
    for (const term of list) for (const chain of term.chains) byChain[chain].push({ key, term });
  const cost = (term: Term, chain: number, x: number) =>
    term.table[
      term.chains.reduce((bits, other, k) => bits | ((other === chain ? x : xNow(other, term.a, term.b)) << k), 0)
    ];
  const order = [...chains.keys()].sort((p, q) => chains[q].strands.length - chains[p].strands.length || p - q);
  for (let sweep = 0; sweep < 30; sweep++) {
    let changed = false;
    for (const index of order) {
      const chain = chains[index];
      const n = chain.strands.length;
      if (n < 2 || !byChain[index].length) continue;
      // What each pair costs either way round, beside the neighbours as they are.
      const costs = new Map<string, [number, number]>();
      for (const { key, term } of byChain[index]) {
        const c = costs.get(key) ?? [0, 0];
        c[0] += cost(term, index, 0);
        c[1] += cost(term, index, 1);
        costs.set(key, c);
      }
      const now = slots[index];
      const next = bestOrder(n, (i, j) => {
        const [a, b] = [chain.strands[i].color, chain.strands[j].color];
        const c = costs.get(pairKey(a, b));
        // Staying as it is breaks ties.
        const stay = now.get(a)! < now.get(b)! ? 0 : 1e-6;
        if (!c) return stay;
        return (a < b ? c[1] : c[0]) + stay;
      });
      if (next.some((i, k) => i !== k)) {
        reorder(index, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
}

/** Whether a way between places p1 and p2 around a node crosses one between q1 and q2. */
function crosses(p1: number, p2: number, q1: number, q2: number) {
  const [lo, hi] = p1 < p2 ? [p1, p2] : [p2, p1];
  return (lo < q1 && q1 < hi) !== (lo < q2 && q2 < hi);
}

/**
 * The order of `n` items costing least, `before(i, j)` being what it costs
 * to have i anywhere before j: over subsets, exactly (n is at most 8).
 */
function bestOrder(n: number, before: (i: number, j: number) => number) {
  const pair = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : before(i, j))));
  const full = (1 << n) - 1;
  const best = new Float64Array(full + 1).fill(Infinity);
  const last = new Int8Array(full + 1);
  best[0] = 0;
  for (let set = 0; set < full; set++) {
    if (best[set] === Infinity) continue;
    for (let j = 0; j < n; j++) {
      if (set & (1 << j)) continue;
      // j next: before everything not yet placed.
      let add = 0;
      for (let k = 0; k < n; k++) if (k !== j && !(set & (1 << k))) add += pair[j][k];
      const next = set | (1 << j);
      if (best[set] + add < best[next] - 1e-12) {
        best[next] = best[set] + add;
        last[next] = j;
      }
    }
  }
  const order: number[] = [];
  for (let set = full; set; set ^= 1 << last[set]) order.push(last[set]);
  return order.reverse();
}

/**
 * One pair's places on the corridors it shares (`on`), 1 where its first
 * strand runs left: the least the terms cost, plus `tie` (what 0 and 1 cost
 * on each corridor, to break ties). Two corridors' terms are each a
 * crossing between them or not, so with each corridor's x read the right
 * way round they only ask for agreement, and a minimum cut finds the best.
 */
function solvePair(on: number[], terms: Term[], tie: (chain: number) => [number, number]) {
  const index = new Map(on.map((chain, i) => [chain, i]));
  const n = on.length;
  // Linear costs (of x = 1 over x = 0) and products k·x·y.
  const linear = on.map((chain) => {
    const [zero, one] = tie(chain);
    return one - zero;
  });
  const products: { u: number; v: number; k: number }[] = [];
  for (const { chains, table } of terms) {
    if (chains.length === 1) {
      linear[index.get(chains[0])!] += table[1] - table[0];
      continue;
    }
    const [u, v] = chains.map((chain) => index.get(chain)!);
    const [f00, f10, f01, f11] = table;
    linear[u] += f10 - f00;
    linear[v] += f01 - f00;
    const k = f11 - f10 - f01 + f00;
    if (k) products.push({ u, v, k });
  }
  // Which corridors read x the other way round (y = 1 - x), so that every
  // product asks for agreement. Geometry never asks otherwise round a loop;
  // should rounding, the product left over goes.
  const flip = new Int8Array(n).fill(-1);
  const links = on.map(() => [] as { to: number; odd: boolean }[]);
  for (const { u, v, k } of products) {
    links[u].push({ to: v, odd: k > 0 });
    links[v].push({ to: u, odd: k > 0 });
  }
  for (let root = 0; root < n; root++) {
    if (flip[root] >= 0) continue;
    flip[root] = 0;
    const queue = [root];
    while (queue.length) {
      const u = queue.pop()!;
      for (const { to, odd } of links[u])
        if (flip[to] < 0) {
          flip[to] = flip[u] ^ Number(odd);
          queue.push(to);
        }
    }
  }
  // In y: linear terms turn round where flipped; products split into
  // agreement weights and linear parts.
  const lin = linear.map((c, i) => (flip[i] ? -c : c));
  const edges: { u: number; v: number; w: number }[] = [];
  for (const { u, v, k } of products) {
    // x = a + b·y, with (a, b) = (0, 1), or (1, -1) flipped.
    const [au, bu] = flip[u] ? [1, -1] : [0, 1];
    const [av, bv] = flip[v] ? [1, -1] : [0, 1];
    lin[v] += k * au * bv;
    lin[u] += k * av * bu;
    const K = k * bu * bv;
    if (K > 0) continue;
    lin[u] += K / 2;
    lin[v] += K / 2;
    edges.push({ u, v, w: -K / 2 });
  }
  const y = minCut(n, lin, edges);
  return y.map((value, i) => value ^ flip[i]);
}

/**
 * Binary labels minimising Σ lin[i]·y[i] + Σ w·[y[u] ≠ y[v]] (w ≥ 0), by a
 * maximum flow: source side 0, sink side 1.
 */
function minCut(n: number, lin: number[], edges: { u: number; v: number; w: number }[]) {
  const source = n;
  const sink = n + 1;
  const to: number[] = [];
  const capacity: number[] = [];
  const adjacent: number[][] = Array.from({ length: n + 2 }, () => []);
  const add = (u: number, v: number, forward: number, backward: number) => {
    adjacent[u].push(to.length);
    to.push(v);
    capacity.push(forward);
    adjacent[v].push(to.length);
    to.push(u);
    capacity.push(backward);
  };
  lin.forEach((c, i) => {
    // y = 1 costs c: cut from the source.
    if (c > 0) add(source, i, c, 0);
    else if (c < 0) add(i, sink, -c, 0);
  });
  for (const { u, v, w } of edges) if (w > 0) add(u, v, w, w);
  const epsilon = 1e-12;
  for (;;) {
    const back = new Int32Array(n + 2).fill(-1);
    const queue = [source];
    back[source] = -2;
    for (let head = 0; head < queue.length && back[sink] === -1; head++) {
      const u = queue[head];
      for (const e of adjacent[u])
        if (capacity[e] > epsilon && back[to[e]] === -1) {
          back[to[e]] = e;
          queue.push(to[e]);
        }
    }
    if (back[sink] === -1) break;
    let flow = Infinity;
    for (let v = sink; v !== source; v = to[back[v] ^ 1]) flow = Math.min(flow, capacity[back[v]]);
    for (let v = sink; v !== source; v = to[back[v] ^ 1]) {
      capacity[back[v]] -= flow;
      capacity[back[v] ^ 1] += flow;
    }
  }
  // What the source still reaches is its side.
  const reached = new Uint8Array(n + 2);
  reached[source] = 1;
  const queue = [source];
  while (queue.length) {
    const u = queue.pop()!;
    for (const e of adjacent[u])
      if (capacity[e] > epsilon && !reached[to[e]]) {
        reached[to[e]] = 1;
        queue.push(to[e]);
      }
  }
  return Array.from({ length: n }, (_, i) => (reached[i] ? 0 : 1));
}
