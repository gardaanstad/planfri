/**
 * Under an intersection's drawing in the editor: what's the whole
 * junction's, or, with an arm picked, that arm's.
 */
import type { ReactNode } from "react";
import { ArrowUp, ChevronLeft, Copy, CornerUpLeft, CornerUpRight, RotateCcw, RotateCw, Trash2 } from "lucide-react";
import { cx } from "../lib/cn";
import {
  type JunctionArm,
  type JunctionForm,
  type JunctionLayout,
  controlNames,
  driven,
  formNames,
  incoming,
  islandRange,
  junctionControls,
  junctionForms,
  radiusRange,
  sideOf,
} from "../lib/junction";
import { type ArrowWay, alongSection, arrowWays, hasRefuge, pointsTo, sectionStrips, takesRefuge, withArrow, withRefuge } from "../lib/junction-edit";
import type { Lane } from "../lib/street";
import { checkChip, addChip, edgeTool, segmentedCell, segmentedFrame, smallTool, smallToolDanger, underCloseDrawing } from "../lib/ui";
import { CheckBox } from "./check-box";
import { CornerIcon, IslandIcon, controlIcons, formIcons } from "./junction-icons";
import { LanesEditor } from "./lanes-editor";
import { bareField } from "./project-edit";
import { SegmentedChoice } from "./segmented-choice";
import { MetresField } from "./street-fields";

/** A section laid out on the side that's edited, for its strips. */
export type Cut = { letter: string; lanes: Lane[]; bearing: number };

const inset = "space-y-2.5 rounded-xl bg-surface-subtle p-3 ring-1 ring-border ring-inset";

const Line = ({ icon, name, children }: { icon?: ReactNode; name: string; children: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
    <span className="inline-flex items-center gap-2 text-ui text-ink-soft [&>svg]:text-muted">
      {icon}
      {name}
    </span>
    {children}
  </div>
);
const Check = ({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) => (
  <button type="button" role="checkbox" aria-checked={on} className={checkChip} onClick={() => onChange(!on)}>
    <CheckBox checked={on} />
    {children}
  </button>
);

/** What a junction with arms can be; an interchange is its roads, and started as one (junction-input.tsx). */
const groundForms = junctionForms.filter((form) => form !== "interchange");

export function JunctionFields({ layout, onLayout, onForm }: { layout: JunctionLayout; /** `kind` names a change that goes on, as typing does. */ onLayout: (layout: JunctionLayout, kind?: string) => void; onForm: (form: JunctionForm) => void }) {
  const round = layout.form === "roundabout";
  return (
    <div className={inset} data-junction-settings>
      {/* In a column, each choice as wide as the box. */}
      <div className="flex flex-col gap-2">
        <SegmentedChoice
          label="Form"
          options={groundForms.map((form) => ({ value: form, text: <>{formIcons[form]}{formNames[form]}</> }))}
          value={layout.form}
          onChange={(form) => form !== layout.form && onForm(form)}
          className="flex-1 text-ui"
        />
        {!round && (
          <SegmentedChoice
            label="Hvem går først"
            options={junctionControls.map((control) => ({ value: control, text: <>{controlIcons[control]}{controlNames[control]}</> }))}
            value={layout.control}
            onChange={(control) => onLayout({ ...layout, control })}
            className="flex-1 px-1.5 text-ui"
          />
        )}
      </div>
      {round && (
        <Line icon={<IslandIcon />} name="Sentraløy">
          <MetresField
            label="Sentraløyas radius i meter"
            value={layout.island ?? 8}
            step={0.5}
            {...islandRange}
            less={{ name: "Mindre øy" }}
            more={{ name: "Større øy" }}
            onChange={(island) => onLayout({ ...layout, island }, "island")}
          />
        </Line>
      )}
      <Line icon={<CornerIcon />} name="Hjørner">
        <MetresField
          label="Hjørnenes radius i meter"
          value={layout.radius}
          step={0.5}
          {...radiusRange}
          less={{ name: "Skarpere hjørner" }}
          more={{ name: "Rundere hjørner" }}
          onChange={(radius) => onLayout({ ...layout, radius }, "radius")}
        />
      </Line>
      {!round && (
        <div className="-ml-1.5 flex">
          <Check on={Boolean(layout.raised)} onChange={(on) => onLayout({ ...layout, raised: on || undefined })}>
            Opphøyd
          </Check>
        </div>
      )}
    </div>
  );
}

const wayIcons: Record<ArrowWay, typeof ArrowUp> = { left: CornerUpLeft, through: ArrowUp, right: CornerUpRight };
const wayNames: Record<ArrowWay, string> = { left: "venstre", through: "rett fram", right: "høyre" };

/** The arm picked: its street, what's across and on it, the way it goes, and its strips. */
export function ArmFields({
  layout,
  arm,
  cuts,
  onArm,
  onTurn,
  onRemove,
  onClose,
}: {
  layout: JunctionLayout;
  arm: JunctionArm;
  cuts: Cut[];
  /** `kind` names a change that goes on, as typing does. */
  onArm: (patch: Partial<JunctionArm>, kind?: string) => void;
  onTurn: (by: number) => void;
  onRemove: () => void;
  /** Back to the whole junction's. */
  onClose: () => void;
}) {
  const ways = incoming(arm.lanes);
  const along = cuts.filter((cut) => alongSection(arm, cut.bearing));
  const side = sideOf(arm.bearing);
  return (
    <div className={cx(inset, underCloseDrawing)} data-arm-fields>
      <div className="-mt-1 flex items-center gap-1">
        <button type="button" className={cx(smallTool, "-ml-2 pointer-coarse:-ml-3")} onClick={onClose} aria-label="Hele krysset" data-tooltip="Hele krysset">
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <input
          className={cx(bareField, "min-h-11 text-ui font-medium max-md:text-base")}
          aria-label="Armens gate"
          placeholder={side}
          maxLength={120}
          value={arm.name ?? ""}
          onChange={(event) => onArm({ name: event.target.value || undefined })}
        />
        <button type="button" className={cx(smallToolDanger, edgeTool)} disabled={layout.arms.length <= 2} onClick={onRemove} aria-label="Fjern armen" data-tooltip="Fjern armen">
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
      {driven(arm) && (
        <div className="-ml-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <Check on={Boolean(arm.crossing)} onChange={(on) => onArm({ crossing: on || undefined })}>
            Gangfelt
          </Check>
          {takesRefuge(arm.lanes) && (
            <Check on={hasRefuge(arm.lanes)} onChange={(on) => onArm({ lanes: withRefuge(arm.lanes, on) })}>
              Trafikkøy
            </Check>
          )}
          {layout.form === "cross" && layout.control === "yield" && (
            <Check on={Boolean(arm.yields)} onChange={(on) => onArm({ yields: on || undefined })}>
              Vikeplikt
            </Check>
          )}
        </div>
      )}
      <LanesEditor
        lanes={arm.lanes}
        bearing={arm.bearing}
        onLanes={(lanes, kind) => lanes.length && onArm({ lanes }, kind)}
        more={along.map((cut) => (
          <button key={cut.letter} type="button" className={addChip} onClick={() => onArm({ lanes: sectionStrips(arm, cut.lanes, cut.bearing), turns: undefined })}>
            <Copy size={12} aria-hidden="true" />
            Snitt {cut.letter}
          </button>
        ))}
      />
      <div className="space-y-2.5 border-t border-border pt-2.5">
        {ways.length > 0 && (
          <Line name="Piler">
            <div className="flex flex-wrap gap-1.5">
              {ways.map((_, lane) => (
                <div key={lane} className={segmentedFrame} role="group" aria-label={ways.length > 1 ? `Felt inn ${lane + 1}, fra venstre` : "Feltet inn"}>
                  {arrowWays.map((way) => {
                    const Icon = wayIcons[way];
                    return (
                      <button
                        key={way}
                        type="button"
                        className={cx(segmentedCell, "size-8 pointer-coarse:w-10")}
                        aria-pressed={pointsTo(arm.turns?.[lane], way)}
                        aria-label={`Pil ${wayNames[way]}`}
                        data-tooltip={`Pil ${wayNames[way]}`}
                        onClick={() => onArm({ turns: withArrow(arm, lane, way) })}
                      >
                        <Icon size={15} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </Line>
        )}
        <Line name="Retning">
          <div className={cx("flex items-center gap-0.5", edgeTool)}>
            <span className="mr-1.5 text-ui text-ink tabular-nums">
              {side} · {Math.round(arm.bearing)}°
            </span>
            <button type="button" className={smallTool} onClick={() => onTurn(-5)} aria-label="Drei mot klokka" data-tooltip="Drei mot klokka">
              <RotateCcw size={16} aria-hidden="true" />
            </button>
            <button type="button" className={smallTool} onClick={() => onTurn(5)} aria-label="Drei med klokka" data-tooltip="Drei med klokka">
              <RotateCw size={16} aria-hidden="true" />
            </button>
          </div>
        </Line>
      </div>
    </div>
  );
}
