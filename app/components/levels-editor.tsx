/**
 * A section's layout as it's edited: its strips alone (lanes-editor.tsx)
 * while it lies on the ground; with a tunnel, a lid or a bridge, the whole
 * cut to pick a level on, or one of its tubes, and to move it up, down and
 * aside, and under it what's picked: a level's kind, name and depth, and
 * its strips.
 */
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { Layers, Move, Plus, Trash2 } from "lucide-react";
import { cx } from "../lib/cn";
import { reducedMotion } from "../lib/media";
import { type Deck, type DeckForm, type Lane, type SectionLayout, deckForms, deckInfo, layoutSummary, levelRange, levelText, mostDecks, mostTubes } from "../lib/street";
import { deckRise, newDeck, oneWay, under } from "../lib/street-levels";
import { addChip, drawnMeasureHeld, edgeTool, levelKnob, levelSpot, smallToolDanger, startGrid } from "../lib/ui";
import { LanesEditor } from "./lanes-editor";
import { levelIcons } from "./level-icons";
import { bareField } from "./project-edit";
import { SegmentedChoice } from "./segmented-choice";
import { slideEase } from "./slide-ease";
import { StartCard } from "./start-card";
import { MetresField } from "./street-fields";
import { type LaidLevels, type LevelBox, type LevelsHold, LevelsDrawing, SectionThumb } from "./street-levels-drawing";
import { useLetGo } from "./use-let-go";
import { useWidth } from "./use-width";

type Picked = { deck?: string; tube: number };
const ground: Picked = { tube: 0 };

export function LevelsEditor({
  layout,
  bearing,
  today,
  building,
  onLayout,
}: {
  layout: SectionLayout;
  bearing?: number;
  /** How wide the ground is today, in metres, for a plan to be seen against. */
  today?: number;
  /** Built strip by strip: the row of new ones is open. */
  building?: boolean;
  /** `kind` names a change that goes on, as typing does. */
  onLayout: (layout: SectionLayout, kind?: string) => void;
}) {
  const { lanes, decks } = layout;
  const [pick, setPick] = useState<Picked>(ground);
  const [adding, setAdding] = useState(false);
  // A level as it's moved, before it's let go.
  const [moving, setMoving] = useState<Deck>();
  const shown = moving ? { lanes, decks: decks.map((deck) => (deck.id === moving.id ? moving : deck)) } : layout;
  const deck = shown.decks.find(({ id }) => id === pick.deck);
  const tube = deck ? Math.min(pick.tube, deck.tubes.length - 1) : 0;
  const setDeck = (id: string, patch: Partial<Deck>, kind?: string) => onLayout({ lanes, decks: decks.map((one) => (one.id === id ? { ...one, ...patch } : one)) }, kind);

  const add = (form: DeckForm) => {
    const made = newDeck(form);
    // Under the lowest there is, over the highest.
    const same = decks.filter((one) => under(one) === (form !== "bridge")).map(({ level }) => level);
    const level = same.length ? Math.max(...same) + (form === "bridge" ? 6 : 12) : made.level;
    onLayout({ lanes, decks: [...decks, { ...made, level: Math.min(levelRange.max, level) }] });
    setPick({ deck: made.id, tube: 0 });
    setAdding(false);
  };
  const levels = decks.length < mostDecks && (
    <button type="button" className={addChip} aria-expanded={adding} onClick={() => setAdding(!adding)} data-add-level>
      <Layers size={12} aria-hidden="true" />
      Nytt nivå
    </button>
  );
  const choices = adding && (
    <div className={startGrid} data-level-choices>
      {(["bridge", "box", "bore"] as const).map((form) => (
        <StartCard key={form} name={deckInfo[form].name} picture={<SectionThumb layout={{ lanes: under({ form }) ? greenOver : [], decks: [thumbs[form]] }} />} onPress={() => add(form)} />
      ))}
    </div>
  );

  if (!decks.length)
    return (
      <div className="space-y-3">
        <LanesEditor lanes={lanes} bearing={bearing} today={today} building={building} onLanes={(next, kind) => onLayout({ lanes: next, decks }, kind)} more={levels} />
        {choices}
      </div>
    );
  return (
    <div className="space-y-3" data-levels-editor>
      <Overview layout={shown} pick={deck ? { deck: deck.id, tube } : ground} onPick={setPick} onMoving={setMoving} onMove={({ id, level, offset }) => setDeck(id, { level, offset })} />
      {deck ? (
        <div className="space-y-2.5 rounded-xl bg-surface-subtle p-3 ring-1 ring-border ring-inset" data-deck-fields>
          <div className="-mt-1 flex items-center gap-1">
            <input
              className={cx(bareField, "min-h-11 text-ui font-medium max-md:text-base")}
              aria-label="Nivåets navn"
              placeholder={deckInfo[deck.form].name}
              maxLength={120}
              value={deck.name ?? ""}
              onChange={(event) => setDeck(deck.id, { name: event.target.value || undefined }, `${deck.id} name`)}
            />
            <button
              type="button"
              className={cx(smallToolDanger, edgeTool)}
              aria-label="Fjern nivået"
              data-tooltip="Fjern nivået"
              onClick={() => {
                onLayout({ lanes, decks: decks.filter((one) => one.id !== deck.id) });
                setPick(ground);
              }}
            >
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
          {/* In a column, the choice as wide as the box. */}
          <div className="flex flex-col">
            <SegmentedChoice
              label="Hva slags nivå"
              options={deckForms.map((form) => ({
                value: form,
                text: (
                  <>
                    {levelIcons[form]}
                    {deckInfo[form].name}
                  </>
                ),
              }))}
              value={deck.form}
              onChange={(form) => setDeck(deck.id, { form, ...(under(deck) !== under({ form }) && { level: deckInfo[form].level, about: undefined }) })}
              className="flex-1 px-1.5 text-ui"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-ui text-ink-soft">{under(deck) ? "Dybde" : "Høyde"}</span>
            <MetresField
              label={under(deck) ? "Dybde i meter" : "Høyde i meter"}
              value={deck.level}
              step={1}
              {...levelRange}
              less={{ name: under(deck) ? "Grunnere" : "Lavere" }}
              more={{ name: under(deck) ? "Dypere" : "Høyere" }}
              onChange={(level) => setDeck(deck.id, { level, about: undefined }, `${deck.id} level`)}
            />
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-border pt-2.5">
            <span className="text-ui text-ink-soft">{under(deck) ? "Løp" : "Brubane"}</span>
            <div className="flex items-center gap-2">
              {deck.tubes.length > 1 && (
                <SegmentedChoice label={under(deck) ? "Løp" : "Brubane"} options={deck.tubes.map((_, i) => ({ value: i, text: String(i + 1) }))} value={tube} onChange={(next) => setPick({ deck: deck.id, tube: next })} className="min-w-9" />
              )}
              {deck.tubes.length < mostTubes && (
                <button
                  type="button"
                  className={addChip}
                  aria-label={under(deck) ? "Nytt løp" : "Ny brubane"}
                  onClick={() => {
                    setDeck(deck.id, { tubes: [...deck.tubes, (deck.tubes.at(-1) ?? oneWay("forward", 2)).map((lane) => ({ ...lane }))] });
                    setPick({ deck: deck.id, tube: deck.tubes.length });
                  }}
                  data-add-tube
                >
                  <Plus size={12} aria-hidden="true" />
                  {under(deck) ? "Løp" : "Bane"}
                </button>
              )}
              {deck.tubes.length > 1 && (
                <button
                  type="button"
                  className={cx(smallToolDanger, edgeTool)}
                  aria-label={under(deck) ? "Fjern løpet" : "Fjern brubanen"}
                  data-tooltip={under(deck) ? "Fjern løpet" : "Fjern brubanen"}
                  onClick={() => {
                    setDeck(deck.id, { tubes: deck.tubes.filter((_, i) => i !== tube) });
                    setPick({ deck: deck.id, tube: Math.max(0, tube - 1) });
                  }}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          <LanesEditor
            key={`${deck.id} ${tube}`}
            lanes={deck.tubes[tube]}
            bearing={bearing}
            onLanes={(next, kind) => next.length && setDeck(deck.id, { tubes: deck.tubes.map((one, i) => (i === tube ? next : one)) }, kind && `${deck.id} ${tube} ${kind}`)}
          />
        </div>
      ) : (
        <LanesEditor key="ground" lanes={lanes} bearing={bearing} today={today} onLanes={(next, kind) => onLayout({ lanes: next, decks }, kind)} more={levels} />
      )}
      {deck && <div className="flex">{levels}</div>}
      {choices}
    </div>
  );
}

const greenOver: Lane[] = [{ kind: "green", width: 24, trees: true }];
/** What each kind of level looks like, on its card. */
const thumbs = Object.fromEntries(deckForms.map((form) => [form, { ...newDeckShape(form), id: `d-${form}` }])) as Record<DeckForm, Deck>;
function newDeckShape(form: DeckForm): Omit<Deck, "id"> {
  return { form, tubes: form === "bridge" ? [oneWay("forward", 2, 1)] : [oneWay("backward", 2), oneWay("forward", 2)], level: form === "bore" ? 13 : deckInfo[form].level };
}

/** How far the pointer goes before a press on the knob is a drag. */
const slop = 3;
/** The least ground kept over a level pulled up under it, for its strips' widths, in pixels. */
const groundRoom = 36;
/** How long a level takes to its place as it's let go, in ms. */
const settleTime = 200;
const half = (value: number) => Math.round(value * 2) / 2;

/** The whole cut, a button over each level and tube, and a knob on the picked level to move it by. */
function Overview({ layout, pick, onPick, onMoving, onMove }: { layout: SectionLayout; pick: Picked; onPick: (pick: Picked) => void; onMoving: (deck: Deck | undefined) => void; onMove: (deck: Deck) => void }) {
  const [ref, box] = useWidth();
  const [held, setHeld] = useState<Deck>();
  const drag = useRef<{ x: number; y: number; deck: Deck; laid: LaidLevels; aside: [least: number, most: number] }>(null);
  // The drawing as it was taken hold of, until the level has settled.
  const [hold, setHold] = useState<LevelsHold>();
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (!settling) return;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const k = Math.min(1, Math.max(0, now - start) / settleTime);
      if (k < 1) {
        setHold((was) => was && { ...was, share: 1 - slideEase(k) });
        frame = requestAnimationFrame(step);
        return;
      }
      setHold(undefined);
      setSettling(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [settling]);
  const deck = layout.decks.find(({ id }) => id === pick.deck);

  const follow = (event: ReactPointerEvent) => {
    const at = drag.current;
    if (!at) return;
    const [dx, dy] = [event.clientX - at.x, event.clientY - at.y];
    if (!held && Math.hypot(dx, dy) < slop) return;
    const down = under(at.deck) ? dy : -dy;
    const { scale } = at.laid;
    // Set over the middle where it's near it, and its knob never out of the drawing.
    const aside = half(Math.min(at.aside[1], Math.max(at.aside[0], (at.deck.offset ?? 0) + dx / scale)));
    const level = Math.min(levelRange.max, Math.max(levelRange.min, half(at.deck.level + down / scale)));
    const next: Deck = { ...at.deck, level, ...(level !== at.deck.level && { about: undefined }), offset: Math.abs(aside) <= 1 ? undefined : aside };
    // It's drawn where the pointer has it, on its own side of the ground.
    const was = at.laid.at.get(at.deck.id) ?? 0;
    const nearest = under(at.deck) ? Math.min(was, deckRise(at.deck).over + groundRoom / scale) : Math.max(was, -2);
    const highest = Math.min(was, 4 - at.laid.ground / scale);
    const drawn = under(at.deck) ? Math.max(nearest, was + dy / scale) : Math.max(highest, Math.min(nearest, was + dy / scale));
    setHeld(next);
    setSettling(false);
    setHold({ ...at.laid, at: new Map([...at.laid.at, [at.deck.id, drawn]]), share: 1 });
    onMoving(next);
  };
  const drop = (keep: boolean) => {
    drag.current = null;
    if (!held) return;
    if (keep) onMove(held);
    setHeld(undefined);
    onMoving(undefined);
    if (reducedMotion()) setHold(undefined);
    else setSettling(true);
  };
  const root = useRef<HTMLDivElement>(null);
  useLetGo(Boolean(deck), () => {
    root.current?.querySelector<HTMLElement>('[data-level-spot][aria-pressed="true"]')?.focus();
    onPick(ground);
  });
  useLetGo(Boolean(held), () => drop(false));
  const called = ({ deck: id, tube }: LevelBox) => {
    const of = layout.decks.find((one) => one.id === id);
    if (!of) return "Bakken";
    return [of.name ?? deckInfo[of.form].name, of.tubes.length > 1 && `løp ${tube! + 1}`].filter(Boolean).join(", ");
  };
  const holds = (laid: LaidLevels) => {
    const { boxes, scale } = laid;
    const own = boxes.filter((one) => one.deck === deck?.id && deck);
    const [left, right] = [Math.min(...own.map(({ x }) => x)), Math.max(...own.map(({ x, width }) => x + width))];
    const top = Math.min(...own.map(({ y }) => y));
    return (
      <>
        <div role="group" aria-label="Nivåer">
          {boxes.map((one) => (
            <button
              key={`${one.deck ?? "ground"} ${one.tube ?? 0}`}
              type="button"
              className={levelSpot}
              style={{ left: one.x, top: one.y, width: one.width, height: one.height, ...(one.arched && { borderRadius: "50% 50% 6px 6px / 80% 80% 6px 6px" }) }}
              aria-pressed={one.deck === pick.deck && (one.tube ?? 0) === pick.tube}
              aria-label={called(one)}
              onClick={() => onPick({ deck: one.deck, tube: one.tube ?? 0 })}
              data-level-spot={one.deck ? layout.decks.find(({ id }) => id === one.deck)?.form : "ground"}
            />
          ))}
        </div>
        {deck && own.length > 0 && (
          <>
            <span
              className={levelKnob}
              style={{ left: (left + right) / 2, top }}
              data-level-knob
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                const [offset, middle] = [deck.offset ?? 0, (left + right) / 2];
                drag.current = {
                  x: event.clientX,
                  y: event.clientY,
                  deck,
                  laid,
                  aside: [offset - Math.max(0, middle - 14) / scale, offset + Math.max(0, box - 14 - middle) / scale],
                };
              }}
              onPointerMove={follow}
              onPointerUp={() => drop(true)}
              onPointerCancel={() => drop(false)}
              aria-hidden="true"
            >
              <Move size={14} />
            </span>
            {held && (
              <span className={drawnMeasureHeld} style={{ left: (left + right) / 2 + 22, top: top - 11 }} aria-hidden="true">
                {levelText({ ...held, about: undefined })}
              </span>
            )}
          </>
        )}
      </>
    );
  };
  return (
    // A press beside the levels lets go of the one picked.
    <div ref={root} onClick={(event) => !(event.target as Element).closest("button, [data-level-knob]") && onPick(ground)}>
      <div ref={ref} className="w-full select-none">
      {box > 0 && <LevelsDrawing hold={hold} after={layout} side="after" t={1} box={box} label={`Gatesnitt: ${layoutSummary(layout)}`} over={holds} />}
      </div>
    </div>
  );
}
