/**
 * A street pressed on the map: its cross-section there, cut from
 * OpenStreetMap's streets as read so far, and the project's plan for it, if
 * one has it, with today's layout as that project has it. Loaded with the
 * first press.
 */
import type { Point } from "../lib/data";
import { type SectionLayout, type StreetPlans, kindLabel, layoutOf, totalWidth, turnedLayout } from "../lib/street";
import { cutAcross } from "../lib/street-cut";
import { groundLine, nearest, opposed, pointOf, worldOf } from "../lib/street-line";
import type { StreetPress } from "./map-api";
import { streetWays } from "./street-ways";
import type { StreetPick } from "./use-streets";

/** How far a cut with nothing on the ground is marked to each side, in metres. */
const bareCut = 8;

/** The street pressed, as its panel shows it: a sidewalk's is the street it lies along. None where it's gone since. */
export function pickStreet({ way, at }: StreetPress): StreetPick | undefined {
  const spot = worldOf(at);
  const pressed = streetWays.lineAt(way, spot);
  if (!pressed) return undefined;
  const line = streetWays.streetOf(pressed, spot);
  const cut = cutAcross(streetWays.linesAt(spot, 60), line, spot, { paved: true });
  if (!cut.lanes.length && !cut.decks.length) return undefined;
  const { name, ref, highway } = line.tags;
  const [from, to] = cut.lanes.length ? [cut.left, cut.left + totalWidth(cut.lanes)] : [-bareCut, bareCut];
  return {
    id: `${line.id}@${at.join(",")}`,
    name: name ?? ref ?? kindLabel(line.lanes[0]),
    cut,
    highway,
    on: { way: line.id, at, foot: pointOf(nearest(line, spot).foot), bearing: cut.bearing, from, to },
  };
}

/** A project's plan for a picked street: its section nearest the pick, turned to look the way the cut does, and today's as the project has it. */
export type StreetPlanned = { id: string; title: string; before?: SectionLayout; after: SectionLayout; letter: string };

/** How far off a plan's line it's still the pressed street's, in metres, where the plan isn't broader. */
const nearPlan = 15;
/** The project plan lying along a picked street, if any. */
export function plannedFor(plans: StreetPlans, { on, cut }: StreetPick): StreetPlanned | undefined {
  const at = worldOf(on.at);
  const away = (section: { at?: Point }) => (section.at ? Math.hypot(worldOf(section.at)[0] - at[0], worldOf(section.at)[1] - at[1]) : Infinity);
  const best = plans
    .flatMap((plan) => {
      if (plan.line.length < 2 || !plan.sections.length) return [];
      // Its section nearest the pick; one not placed, only where none is.
      const section = plan.sections.reduce((a, b) => (away(b) < away(a) ? b : a));
      const { distance } = nearest(groundLine(plan.line), at);
      return distance < Math.max(nearPlan, totalWidth(section.after ?? []) / 2 + 3) ? [{ plan, section, distance }] : [];
    })
    .sort((a, b) => a.distance - b.distance)[0];
  if (!best) return undefined;
  const { plan, section } = best;
  const turn = section.bearing !== undefined && opposed(section.bearing, cut.bearing);
  const [before, after] = (["before", "after"] as const).map((side) => {
    const layout = layoutOf(section, side);
    return layout && turn ? turnedLayout(layout) : layout;
  });
  return after && { id: plan.projectId, title: plan.title, before, after, letter: section.letter };
}
