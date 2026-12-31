/**
 * "Utsnitt" in the editor: places of a map drawing worth a picture of their
 * own on the project's page (map-drawing/model.ts), each what the map shows as
 * it's added, with a name to give it.
 */
import { useRef } from "react";
import { Crosshair, Frame, Trash2 } from "lucide-react";
import { cx } from "../lib/cn";
import { drawnMapShows } from "../lib/map-drawing/editing";
import { type DrawingView, type MapDrawing, mostViews, placeOf, placesIn, reachRange, viewBox, viewId } from "../lib/map-drawing/model";
import { showOnDrawing } from "../lib/street-view";
import { addChip, edgeTool, smallTool, smallToolDanger } from "../lib/ui";
import { bareField } from "./project-edit";

const none: DrawingView[] = [];

/** What the map shows now; all that's drawn where there's no map up to ask. */
function inSight(drawing: MapDrawing): Pick<DrawingView, "at" | "reach"> {
  const shown = drawnMapShows();
  if (shown) return shown;
  const places = placesIn(drawing);
  const [lats, lngs] = [places.map(([lat]) => lat), places.map(([, lng]) => lng)];
  const [north, south, east, west] = [Math.max(...lats), Math.min(...lats), Math.max(...lngs), Math.min(...lngs)];
  return { at: [(north + south) / 2, (east + west) / 2], reach: (Math.max(north - south, (east - west) * Math.cos((north * Math.PI) / 180)) * 111_320) / 2 };
}

export function DrawingViews({ projectId, drawing, onViews }: { projectId: string; drawing: MapDrawing; onViews: (views: DrawingView[] | undefined, kind?: string) => void }) {
  const views = drawing.views ?? none;
  const root = useRef<HTMLDivElement>(null);
  const add = () => {
    const { at, reach } = inSight(drawing);
    const used = new Set(views.map(({ name }) => name));
    let count = views.length + 1;
    while (used.has(`Utsnitt ${count}`)) count++;
    onViews([...views, { id: viewId(), name: `Utsnitt ${count}`, at: placeOf(at), reach: Math.round(Math.min(reachRange.max, Math.max(reachRange.min, reach))) }]);
    // Its name is the next thing to say.
    requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>("li:last-of-type input")?.select());
  };
  const set = (id: string, name: string) => onViews(views.map((view) => (view.id === id ? { ...view, name } : view)), `view ${id}`);
  return (
    <div ref={root} className="space-y-1" role="group" aria-label="Utsnitt på prosjektets side" data-drawing-views>
      {views.length > 0 && (
        <ul>
          {views.map((view) => (
            <li key={view.id} className="flex items-center gap-1 border-t border-border">
              <Frame size={14} className="mr-1 shrink-0 text-muted" aria-hidden="true" />
              <input className={cx(bareField, "min-h-11 text-ui max-md:text-base")} aria-label="Utsnittets navn" maxLength={80} placeholder="Navn på utsnittet" value={view.name} onChange={(event) => set(view.id, event.target.value)} />
              <button type="button" className={smallTool} onClick={() => showOnDrawing({ projectId, id: view.id, places: viewBox(view), how: "ask" })} aria-label={`Vis ${view.name} i kartet`} data-tooltip="Vis i kartet">
                <Crosshair size={16} aria-hidden="true" />
              </button>
              <button type="button" className={cx(smallToolDanger, edgeTool)} onClick={() => onViews(views.length > 1 ? views.filter(({ id }) => id !== view.id) : undefined)} aria-label={`Fjern ${view.name}`} data-tooltip="Fjern utsnittet">
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className={addChip} disabled={views.length >= mostViews} onClick={add} data-tooltip={views.length >= mostViews ? undefined : "Det kartet viser nå blir et bilde på prosjektets side"} data-add-view>
        <Frame size={12} aria-hidden="true" />
        Nytt utsnitt av kartet
      </button>
    </div>
  );
}
