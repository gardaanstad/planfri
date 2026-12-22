import { diffSequences } from "./diff";
import type { Lane } from "./street";

/** A strip in two layouts lined up: either may lack it. */
export type Slot = { key: string; before?: Lane; after?: Lane };

/**
 * Two layouts' strips lined up, those alike in kind as one: today's and the
 * planned, for a drawing that slides between them, or those either side of
 * a corner, which run round it into each other. `cycling` for a drawing
 * where a cycle lane that becomes a cycleway is one strip that changes.
 */
export function slotsOf(before: readonly Lane[], after: readonly Lane[], { cycling = false } = {}): Slot[] {
  const name = (lane: Lane) => `${cycling && lane.kind === "cycleway" ? "cycle" : lane.kind}${lane.rails ? "+rails" : ""}${lane.shared ? "+shared" : ""}`;
  const slots: Slot[] = [];
  let b = 0;
  let a = 0;
  for (const op of diffSequences(before.map(name), after.map(name))) {
    if (op.type === "same") slots.push({ key: `s${b}-${a}`, before: before[b++], after: after[a++] });
    else if (op.type === "remove") slots.push({ key: `b${b}`, before: before[b++] });
    else slots.push({ key: `a${a}`, after: after[a++] });
  }
  return slots;
}
