/**
 * What a change does to a section's layout, strip by strip, in words: the
 * review's line over the two drawn (components/street-review.tsx). Pure.
 */
import { type Deck, type Lane, type SectionLayout, deckInfo, kindLabel, laneName, levelText, metres, widthText } from "./street";
import { type Slot, slotsOf } from "./street-slots";

/** Whether a strip that stays is another width, way or make. */
export const isChanged = ({ before, after }: Slot) =>
  Boolean(before && after) && (before!.width !== after!.width || before!.dir !== after!.dir || kindLabel(before!) !== kindLabel(after!));

/** "Sykkelvei 3 → 2,2 m", "2 trerekker lagt til, 2 m": the strips that differ, those alike told once. */
function stripChanges(before: readonly Lane[], after: readonly Lane[]) {
  const told = new Map<string, { lane: Lane; count: number; rest: string }>();
  for (const { before: was, after: is } of slotsOf(before, after)) {
    const lane = (is ?? was)!;
    const rest = (() => {
      if (!was) return ` lagt til, ${widthText(lane)}`;
      if (!is) return " fjernet";
      const [old, now] = [kindLabel(was), kindLabel(is)];
      return [
        old !== now && ` blir ${now[0].toLowerCase()}${now.slice(1)}`,
        was.width !== is.width && ` ${metres(was.width)} → ${widthText(is)}`,
        old === now && was.dir !== is.dir && (is.dir === "both" ? " begge veier" : " snudd"),
      ].filter(Boolean).join(",");
    })();
    if (!rest) continue;
    const named = was && is ? was : lane;
    const key = `${kindLabel(named)}${rest}`;
    told.set(key, { lane: named, count: (told.get(key)?.count ?? 0) + 1, rest });
  }
  return [...told.values()].map(({ lane, count, rest }) => `${count > 1 ? `${count} ${laneName(lane, true)}` : kindLabel(lane)}${rest}`);
}

const nameOf = ({ name, form }: Deck) => name ?? deckInfo[form].name;
/** The whole layout's, its levels' by their names. */
export function layoutChanges(was: SectionLayout, is: SectionLayout): string {
  const levels = is.decks.flatMap((deck) => {
    const old = was.decks.find(({ id }) => id === deck.id);
    if (!old) return [`${nameOf(deck)} lagt til`];
    const strips = deck.tubes.length === old.tubes.length ? deck.tubes.flatMap((tube, i) => stripChanges(old.tubes[i], tube)) : [`${old.tubes.length} → ${deck.tubes.length} løp`];
    const parts = [nameOf(old) !== nameOf(deck) && `heter ${nameOf(deck)}`, old.level !== deck.level && levelText({ ...deck, about: undefined }), ...new Set(strips)].filter(Boolean);
    return parts.length ? [`${nameOf(old)}: ${parts.join(", ")}`] : [];
  });
  const gone = was.decks.filter(({ id }) => !is.decks.some((deck) => deck.id === id)).map((deck) => `${nameOf(deck)} fjernet`);
  return [...stripChanges(was.lanes, is.lanes), ...levels, ...gone].map((part) => `${part}.`).join(" ");
}
