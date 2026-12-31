/**
 * What's laid out over the streets' tiles (street-layer.ts): projects'
 * sections along their lines, and what's drawn on them. Where a drawn road
 * takes a section's place the road is in the tiles, which take some tenths
 * of a second to be made again, on a phone more: till those in view are, a
 * section stays laid where either the plans before or those now lay it, so
 * the street is never gone in between, whether a drawing comes, goes or is
 * edited.
 */
import { type Point, type Status, statuses } from "../lib/data";
import type { SharedStretch } from "../lib/map-drawing/over-sections";
import { type Placed, elementsMesh } from "../lib/map-drawing/shapes";
import type { StreetMesh } from "../lib/street-mesh";
import { type W, distinct, groundLine, lengthOf, placeAt } from "../lib/street-line";
import { type PlanTaken, planCrossings, planMesh } from "../lib/street-plan";
import { streetSource } from "./street-source";
import { streetWays } from "./street-ways";

/** A project's sections as they're to lie, each by its key, and what's drawn on them and in the tiles. */
export type OverlayPlan = {
  projectId: string;
  status?: Status;
  stretches: (Omit<SharedStretch<unknown>, "section"> & { key: string })[];
  onTop: readonly Placed[];
  inTiles: readonly Placed[];
  paved: (at: W) => boolean;
};
type Stretch = OverlayPlan["stretches"][number] & { status?: Status };
type Laid = { stretch: Stretch; places: W[]; /** The streets it was made by; none till it is. */ round: string | null; mesh?: StreetMesh };

/** Places along a line, this many metres apart at most: close enough that no tile of streets it passes is missed, as one knows them some way past its edge, nor any street that crosses it. */
const placesApart = 120;
function placesAlong(points: readonly Point[]): W[] {
  const line = groundLine(distinct(points));
  const count = Math.max(1, Math.ceil(lengthOf(line) / placesApart));
  return Array.from({ length: count + 1 }, (_, i) => placeAt(line, (lengthOf(line) * i) / count).at);
}
const outlined = (mesh: StreetMesh | undefined, status: Status | undefined) => (mesh && status ? { ...mesh, outline: statuses[status].color } : mesh);
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** The same part by part: most are the very ones they were. */
const alike = <T extends object>(a: T, b: T) => a === b || [...new Set([...Object.keys(a), ...Object.keys(b)] as (keyof T)[])].every((key) => same(a[key], b[key]));
/** Where neither lays it. */
export const takenByBoth = (a: readonly PlanTaken[], b: readonly PlanTaken[]): PlanTaken[] =>
  a.flatMap((one) =>
    b.flatMap((other): PlanTaken[] => {
      const [first, last] = [one.from > other.from ? one : other, one.to < other.to ? one : other];
      return last.to - first.from > 0.5 ? [{ from: first.from, to: last.to, ...(first.before && { before: first.before }), ...(last.after && { after: last.after }) }] : [];
    }),
  );
const idOf = (one: Placed) => ("area" in one ? one.area : "line" in one ? one.line : one.thing).id;

export class StreetOverlay {
  private plans: readonly OverlayPlan[] = [];
  private laid = new Map<string, Laid>();
  private tops = new Map<string, { of: readonly Placed[]; mesh?: StreetMesh }>();
  /** The tiles in view aren't by the plans as they are now. */
  private waiting = false;
  private changed = false;
  private read = -1;

  /** `lanes`: there are streets to wait for, and to be crossed by. */
  constructor(
    private show: (meshes: StreetMesh[]) => void,
    private lanes: boolean,
  ) {}

  /** The plans as they are from now on. */
  aim(plans: readonly OverlayPlan[]) {
    const before = this.plans;
    this.plans = plans;
    this.waiting = this.lanes;
    const own = new Set(plans.map(({ projectId }) => projectId));
    // Those whose project goes stay till today's street is back; one taken out of a project gives way to its neighbours at once.
    const leaving = new Set(before.flatMap(({ projectId, stretches }) => (own.has(projectId) ? [] : stretches.map(({ key }) => key))));
    const known = new Set(before.flatMap(({ stretches }) => stretches.map(({ key }) => key)));
    const next = new Map([...this.laid].filter(([key]) => this.waiting && (leaving.has(key) || !known.has(key))));
    for (const { stretches, status } of plans)
      for (const stretch of stretches) {
        const was = this.laid.get(stretch.key);
        // One that's new, or back before it had gone: the tiles may have today's street there, so it's laid all along.
        const taken = !this.waiting ? stretch.taken : !was || !known.has(stretch.key) ? [] : same(was.stretch.line, stretch.line) ? takenByBoth(was.stretch.taken, stretch.taken) : stretch.taken;
        next.delete(stretch.key);
        next.set(stretch.key, this.asLaid(was, { ...stretch, taken, status }));
      }
    this.laid = next;
    this.changed = true;
    this.put();
  }
  private asLaid(was: Laid | undefined, stretch: Stretch): Laid {
    if (was && alike(was.stretch, stretch)) return was;
    return { stretch, places: was && same(was.stretch.line, stretch.line) ? was.places : placesAlong(stretch.line), round: null, ...(was?.mesh && { mesh: was.mesh }) };
  }

  /** The tiles in view are by the plans as they are: what they've taken over goes. */
  settle() {
    if (!this.waiting) return;
    this.waiting = false;
    const next = new Map<string, Laid>();
    for (const { stretches, status } of this.plans) for (const stretch of stretches) next.set(stretch.key, this.asLaid(this.laid.get(stretch.key), { ...stretch, status }));
    this.changed ||= next.size !== this.laid.size || [...next].some(([key, one]) => this.laid.get(key) !== one);
    this.laid = next;
    this.put();
  }

  /**
   * Lays what has changed, each unchanged keeping its mesh, uploaded once. A
   * stretch is laid out again only as streets that may cross it come, and
   * with the lanes of all of Norway's plans, not before the map is by it.
   */
  put() {
    if (!this.changed && this.read === streetSource.read) return;
    this.read = streetSource.read;
    for (const one of this.laid.values()) {
      const round = streetWays.comeRound(one.places);
      if (round === one.round || (this.lanes && !round && !one.mesh)) continue;
      const { key, status, taken, ...stretch } = one.stretch;
      one.round = round;
      one.mesh = outlined(planMesh(`plan:${key}`, stretch, { crossed: planCrossings(stretch.line, stretch.layout, streetWays.netRound(one.places, placesApart)), taken }), status);
      this.changed = true;
    }
    if (!this.changed) return;
    this.changed = false;
    this.show([...[...this.laid.values()].flatMap(({ mesh }) => mesh ?? []), ...this.topMeshes()]);
  }
  /** What's drawn on them; and what was, but is the tiles' now, till they have it. */
  private topMeshes() {
    const tops: typeof this.tops = new Map();
    for (const { projectId, onTop, inTiles, paved } of this.plans) {
      const was = this.tops.get(projectId);
      const moved = this.waiting && was ? was.of.filter((one) => !onTop.some((other) => idOf(other) === idOf(one)) && inTiles.some((other) => idOf(other) === idOf(one))) : [];
      const of = [...onTop, ...moved];
      if (of.length) tops.set(projectId, was && same(was.of, of) ? was : { of, mesh: elementsMesh(`plan:${projectId}:drawn`, of, paved) });
    }
    this.tops = tops;
    return [...tops.values()].flatMap(({ mesh }) => mesh ?? []);
  }
}
