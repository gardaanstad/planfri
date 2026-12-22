/**
 * A street pressed on the map: its cross-section there, cut from
 * OpenStreetMap's streets as read so far, and the project that plans it, if
 * one does. Loaded as the map nears the streets.
 */
import { type StreetPlans, kindLabel, totalWidth } from "../lib/street";
import { cutAcross } from "../lib/street-cut";
import { groundLine, nearest, pointOf, worldOf } from "../lib/street-line";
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

/** How far off a plan's line it's still the pressed street's, in metres, where the plan isn't broader. */
const nearPlan = 15;
/** The project whose plan lies along a picked street, if any. */
export function plannedFor(plans: StreetPlans, { on }: StreetPick): { id: string; title: string } | undefined {
  const at = worldOf(on.at);
  const best = plans
    .flatMap(({ projectId: id, title, line, sections }) => {
      if (line.length < 2 || !sections.length) return [];
      const { distance } = nearest(groundLine(line), at);
      return distance < Math.max(nearPlan, ...sections.map(({ after = [] }) => totalWidth(after) / 2 + 3)) ? [{ id, title, distance }] : [];
    })
    .sort((a, b) => a.distance - b.distance)[0];
  return best && { id: best.id, title: best.title };
}
