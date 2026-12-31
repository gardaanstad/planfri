/**
 * A street's cut (street-cut.ts) given the widths Statens vegvesen has
 * measured there (NVDB: the paved width between the kerbs, "Vegbredde,
 * beregnet", and each sidewalk's, "Fortau"), where OpenStreetMap only says
 * which strips there are. What's tagged stands; what was an estimate takes
 * the room the measurement leaves it, shoulders and medians before lanes,
 * which vary less. No one has measured a lane: they stay estimates, their
 * sum the measured one. Where the strips can't fill what was measured,
 * they're left as they were and `contradicted` says why: OpenStreetMap
 * likely lacks one, and its street isn't today's. For the research script,
 * whose notes are the agent's, in English. Pure.
 */
import { type Lane, kindInfo } from "./street";

export type Measure = {
  kind: "road" | "walk";
  /** How far to the right of the street's own line it was measured, in metres. */
  at: number;
  /** Paved, kerb to kerb; a sidewalk's average. */
  width: number;
  /** A road's between its edge lines, where they're measured. */
  driven?: number;
};

const sum = (lanes: readonly Lane[]) => lanes.reduce((all, { width }) => all + width, 0);
const isDriven = ({ kind }: Lane) => kind === "car" || kind === "bus" || kind === "tram";
const isWalk = ({ kind }: Lane) => kind === "walk" || kind === "plaza";
const isEdge = ({ kind }: Lane) => kind === "shoulder" || kind === "median" || kind === "unknown";
/** A share of what's measured to a decimetre is no finer than five centimetres. */
const shared = (width: number) => Math.round(width * 20) / 20;
const metre = (width: number) => String(Math.round(width * 10) / 10);
/** A sidewalk measured narrower than this may be only what's clear of posts and stairs. */
const narrowWalk = 1.5;
const sidewalk = (width: number, lane: Lane = { kind: "walk", width }): Lane => ({ ...lane, width: Math.round(width * 10) / 10, about: width < narrowWalk || undefined });

/** The estimated strips `pick` chooses, scaled to take `room` together. */
function filled(run: readonly Lane[], pick: (lane: Lane) => boolean, room: number): Lane[] {
  const now = sum(run.filter((lane) => lane.about && pick(lane)));
  return run.map((lane) => (lane.about && pick(lane) ? { ...lane, width: shared((lane.width * room) / now) } : lane));
}

/** The strips of one carriageway, or of two and what's between them, fitted to the measured width; none where they needn't be. */
function fitRoad(run: readonly Lane[], { width, driven }: Measure, painted: boolean, notes: string[]): Lane[] | { contradicted: string } | undefined {
  const known = run.filter((lane) => !lane.about);
  const loose = run.filter((lane) => lane.about);
  if (!loose.length) {
    if (Math.abs(sum(known) - width) > 1) notes.push(`NVDB measures ${metre(width)} m paved, OpenStreetMap's own widths add up to ${metre(sum(known))} m`);
    return undefined;
  }
  const lanes = loose.filter(isDriven);
  const others = loose.filter((lane) => !isDriven(lane));
  const room = width - sum(known);
  // How narrow and how broad a lane may come out before the strips are wrong.
  const [least, most] = painted ? [2.75, 4.25] : [2.4, 6.5];
  const fits = (each: number) => each >= least && each <= most;
  if (lanes.length && others.every(isEdge)) {
    // A road's edge lines tell its lanes from its shoulders.
    if (driven && width - driven >= 0.4 && lanes.length === run.filter(isDriven).length && fits(driven / lanes.length)) {
      const laid = filled(run, isDriven, driven);
      if (others.length) return filled(laid, isEdge, room - driven);
      const side: Lane = { kind: "shoulder", width: shared((width - driven) / 2), about: true };
      return [side, ...laid, side];
    }
    const rest = room - sum(lanes);
    if (others.length && rest >= sum(others) * 0.4 && rest <= sum(others) * 2.5) return filled(run, isEdge, rest);
  }
  if (lanes.length) {
    const each = (room - sum(others)) / lanes.length;
    if (fits(each)) {
      if (each > 4.5) notes.push(`the ${metre(width)} m paved leave each lane ${metre(each)} m: parked cars likely take some of it, if a source says so`);
      return filled(run, isDriven, room - sum(others));
    }
  }
  const factor = room / sum(loose);
  if (factor >= 0.75 && factor <= 1.3 && lanes.every((lane) => lane.width * factor >= least)) return filled(run, () => true, room);
  return {
    contradicted:
      factor > 1
        ? `NVDB measures ${metre(width)} m paved here, OpenStreetMap's strips add up to ${metre(sum(run))} m: it likely lacks parking, a cycle lane or a lane`
        : `NVDB measures only ${metre(width)} m paved here, OpenStreetMap's strips add up to ${metre(sum(run))} m: it may count a turning lane or parking that isn't in the paved width`,
  };
}

/** The cut's strips with the measured widths, whether any were used, what the agent should know, and why the strips can't be right where a measurement says so. */
export function withMeasures(cut: { lanes: Lane[]; left: number }, measures: readonly Measure[], painted: boolean): { lanes: Lane[]; measured: boolean; notes: string[]; contradicted?: string } {
  const notes: string[] = [];
  let contradicted: string | undefined;
  let measured = false;
  // Each strip where it lies, and the runs of them that are one carriageway.
  let edge = cut.left;
  const laid = cut.lanes.map((lane) => ({ lane, from: edge, to: (edge += lane.width) }));
  type Run = { from: number; to: number; first: number; last: number };
  const runs: Run[] = [];
  laid.forEach(({ lane, from, to }, index) => {
    if (!kindInfo[lane.kind].carriageway) return;
    const run = runs[runs.length - 1];
    if (run && run.last === index - 1) Object.assign(run, { to, last: index });
    else runs.push({ from, to, first: index, last: index });
  });
  // Two carriageways and what's between them, measured as one: kerb to kerb.
  const both = runs.slice(1).flatMap((run, i): Run[] => {
    const before = runs[i];
    const between = laid.slice(before.last + 1, run.first);
    return between.every(({ lane }) => lane.about && (lane.kind === "median" || lane.kind === "unknown")) && run.from - before.to < 8 ? [{ from: before.from, to: run.to, first: before.first, last: run.last }] : [];
  });
  const middle = ({ from, to }: { from: number; to: number }) => (from + to) / 2;
  const near = <T extends { from: number; to: number }>(all: readonly T[], at: number, reach: number) =>
    all.filter(({ from, to }) => at >= from - reach && at <= to + reach).sort((a, b) => Math.abs(middle(a) - at) - Math.abs(middle(b) - at))[0] as T | undefined;

  const out = laid.map(({ lane }) => [lane]);
  const fitted: Run[] = [];
  for (const measure of measures.filter(({ kind }) => kind === "road")) {
    const own = near(runs, measure.at, 3);
    const whole = near(both, measure.at, 3);
    const off = (one: Run) => Math.abs(one.to - one.from - measure.width);
    const run = whole && (!own || off(whole) < off(own)) ? whole : own;
    if (!run || fitted.some((one) => one.first <= run.last && one.last >= run.first)) continue;
    fitted.push(run);
    const strips = fitRoad(laid.slice(run.first, run.last + 1).map(({ lane }) => lane), measure, painted, notes);
    if (!strips) continue;
    if ("contradicted" in strips) {
      contradicted ??= strips.contradicted;
      continue;
    }
    measured = true;
    for (let i = run.first; i <= run.last; i++) out[i] = i === run.first ? strips : [];
  }
  const walks = laid.flatMap((strip, index) => (isWalk(strip.lane) ? [{ ...strip, index }] : []));
  const used = new Set<number>();
  for (const measure of measures.filter(({ kind }) => kind === "walk")) {
    const walk = near(walks, measure.at, 2);
    if (walk) {
      if (used.has(walk.index) || !walk.lane.about) continue;
      used.add(walk.index);
      out[walk.index] = [sidewalk(measure.width, walk.lane)];
      measured = true;
      continue;
    }
    // One OpenStreetMap doesn't have, by the kerb.
    const run = near(runs, measure.at, 5);
    if (!run) continue;
    const left = measure.at < middle(run);
    const beside = left ? run.first - 1 : run.last + 1;
    const there = laid[beside]?.lane;
    if (used.has(beside) || (there && (isWalk(there) || there.kind === "cycleway"))) continue;
    used.add(beside);
    const strip = sidewalk(measure.width);
    if (left) out[run.first] = [strip, ...out[run.first]];
    else out[run.last] = [...out[run.last], strip];
    measured = true;
    notes.push(`NVDB has a sidewalk of ${metre(measure.width)} m on the ${left ? "left" : "right"} that OpenStreetMap lacks; it's added`);
  }
  return { lanes: withoutGaps(out.flat()), measured, notes, contradicted };
}

/** The most ground between two tracks side by side that's their own bed, in metres. */
const bedBetween = 2;
/**
 * The gaps between ways OpenStreetMap draws apart, made what they are: one
 * between the carriageway and a path beside it, or a tram's track, is what
 * keeps the two apart, and a sliver of one is only how exactly they're
 * drawn. One between two tracks is their bed's, half of it each.
 */
function withoutGaps(lanes: readonly Lane[]): Lane[] {
  const paved = (lane: Lane | undefined) => lane !== undefined && Boolean(kindInfo[lane.kind].carriageway);
  const path = (lane: Lane | undefined) => lane?.kind === "walk" || lane?.kind === "cycleway";
  const track = (lane: Lane | undefined) => lane?.kind === "tram";
  const bed = (i: number) => (lanes[i]?.kind === "unknown" && track(lanes[i - 1]) && track(lanes[i + 1]) && lanes[i].width <= bedBetween ? lanes[i].width / 2 : 0);
  return lanes.flatMap((lane, i): Lane[] => {
    if (track(lane)) {
      const more = bed(i - 1) + bed(i + 1);
      return [more ? { ...lane, width: Math.round((lane.width + more) * 10) / 10, about: true } : lane];
    }
    const [left, right] = [lanes[i - 1], lanes[i + 1]];
    if (bed(i)) return [];
    const apart = (paved(left) && path(right)) || (path(left) && paved(right)) || (paved(left) && paved(right) && track(left) !== track(right));
    if (lane.kind !== "unknown" || !apart) return [lane];
    return lane.width < 1 ? [] : [{ ...lane, kind: "buffer" }];
  });
}
