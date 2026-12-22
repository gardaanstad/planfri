/**
 * A layout part way to another, for a drawing that slides from one to the
 * other (junction-drawing.tsx): the same arms, each strip that stays going
 * to its new width, the rest narrowing away or opening up, and its corners,
 * island and arms going where they're to be. Pure.
 */
import type { JunctionArm, JunctionLayout } from "./junction";
import type { Lane } from "./street";
import { bearingsApart } from "./street-line";
import { slotsOf } from "./street-slots";

/** The arm of another layout that's the same street: by its id, else the one nearest its way. */
function sameArm(arm: JunctionArm, arms: readonly JunctionArm[]) {
  const nearest = arms.reduce((a, b) => (bearingsApart(b.bearing, arm.bearing) < bearingsApart(a.bearing, arm.bearing) ? b : a));
  return arms.find(({ id }) => id === arm.id) ?? (bearingsApart(nearest.bearing, arm.bearing) <= 30 ? nearest : undefined);
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const lanesBetween = (from: readonly Lane[], to: readonly Lane[], t: number): Lane[] =>
  slotsOf(from, to).flatMap(({ before, after }) => {
    const width = mix(before?.width ?? 0, after?.width ?? 0, t);
    return width > 0.02 ? [{ ...(after ?? before)!, width }] : [];
  });
/** What of a layout is there or isn't, and can't slide. */
const marks = ({ control, raised, arms }: JunctionLayout) => JSON.stringify([control, raised, arms.map(({ crossing, yields, turns }) => [crossing, yields, turns])]);

/**
 * `t` of the way (0–1) from one layout to another: its shape, with the one's
 * marks and with the other's, to fade between; one alone where they have the
 * same. None where the one can't become the other: a roundabout from a
 * crossroads, or with an arm more.
 */
export function layoutBetween(from: JunctionLayout, to: JunctionLayout, t: number): [JunctionLayout, JunctionLayout?] | undefined {
  if (from.form !== to.form || from.arms.length !== to.arms.length) return undefined;
  const pairs = to.arms.map((arm) => ({ arm, was: sameArm(arm, from.arms) }));
  if (new Set(pairs.map(({ was }) => was)).size < pairs.length || pairs.some(({ was }) => !was)) return undefined;
  const shape = {
    form: to.form,
    radius: mix(from.radius, to.radius, t),
    ...(to.form === "roundabout" && { island: mix(from.island ?? 8, to.island ?? 8, t) }),
  };
  const arms = pairs.map(({ arm, was }) => ({
    was: was!,
    arm,
    at: { id: arm.id, name: arm.name, bearing: was!.bearing + (((arm.bearing - was!.bearing + 540) % 360) - 180) * t, lanes: lanesBetween(was!.lanes, arm.lanes, t) },
  }));
  const marked = ({ control, raised }: JunctionLayout, side: "was" | "arm"): JunctionLayout => ({
    ...shape,
    control,
    raised,
    arms: arms.map(({ at, ...one }) => ({ ...at, crossing: one[side].crossing, yields: one[side].yields, turns: one[side].turns })),
  });
  const paired = { ...from, arms: arms.map(({ was }) => was) };
  return marks(paired) === marks(to) ? [marked(to, "arm")] : [marked(from, "was"), marked(to, "arm")];
}
