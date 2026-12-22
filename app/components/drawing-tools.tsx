/**
 * The drawing map's choices (drawing-map.tsx): how the shape is drawn, point
 * by point or with a tool that makes a whole one, and, where one was taken
 * from the map, which of the shapes there it is.
 */
import { Building2, Circle, MousePointerClick, PenTool, Pencil, RectangleHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import type { Point } from "../lib/data";
import type { DrawTool, MapShape } from "./map-draw-tools";
import { SegmentedChoice } from "./segmented-choice";

const icon = { size: 16, "aria-hidden": true } as const;
type Way = { value: DrawTool; name: string; icon: ReactNode; /** What to do with it, for a mouse and for a finger. */ hint?: string; touch?: string; /** Only an area is drawn so. */ area?: true };
const ways: readonly Way[] = [
  { value: "points", name: "Punkt for punkt", icon: <PenTool {...icon} /> },
  {
    value: "rectangle",
    name: "Rektangel",
    icon: <RectangleHorizontal {...icon} />,
    hint: "Klikk to hjørner på skrå for hverandre · Alt: rett mot nord",
    touch: "Trykk på to hjørner på skrå for hverandre",
    area: true,
  },
  { value: "circle", name: "Sirkel", icon: <Circle {...icon} />, hint: "Klikk midten, så kanten", touch: "Trykk på midten, så på kanten", area: true },
  { value: "freehand", name: "Frihånd", icon: <Pencil {...icon} />, hint: "Dra for å tegne, også over det som er tegnet · Alt: slipp kartets linjer", touch: "Dra for å tegne, to fingre flytter kartet" },
  { value: "map", name: "Fra kartet", icon: <MousePointerClick {...icon} />, hint: "Klikk en bygning, en tomt eller et kvartal, og det som ligger inntil for å legge til", touch: "Trykk på en bygning, en tomt eller et kvartal", area: true },
];
export const wayHint = (tool: DrawTool) => ways.find(({ value }) => value === tool);

/** How it's drawn: icons; `named`, the one chosen has its name beside it, but for the usual one. */
export function DrawWays({ tool, area, named = false, onTool }: { tool: DrawTool; area: boolean; named?: boolean; onTool: (tool: DrawTool) => void }) {
  const says = (value: DrawTool) => named && value === tool && value !== "points";
  return (
    <SegmentedChoice
      label="Tegnemåte"
      options={ways
        .filter((way) => area || !way.area)
        .map(({ value, name, icon }) => ({
          value,
          name,
          tooltip: says(value) ? undefined : name,
          text: (
            <>
              {icon}
              {says(value) && <span className="whitespace-nowrap">{name}</span>}
            </>
          ),
        }))}
      value={tool}
      onChange={onTool}
      className="px-2.5 text-xs pointer-coarse:px-3"
    />
  );
}

/** Kinds of ground by the name people have for them. */
const grounds: Record<string, string> = {
  park: "Park", school: "Skole", university: "Campus", college: "Campus", kindergarten: "Barnehage", hospital: "Sykehus", stadium: "Stadion", pitch: "Bane", track: "Bane",
  playground: "Lekeplass", cemetery: "Gravlund", zoo: "Dyrepark", military: "Militært", quarry: "Steinbrudd", railway: "Jernbane", theme_park: "Park", bus_station: "Terminal",
};
const kinds: Record<MapShape["kind"], string> = { building: "Bygning", plot: "Eiendom", block: "Kvartal", ground: "Område", water: "Vann" };
const shapeName = ({ kind, sort }: MapShape) => (sort && grounds[sort]) ?? kinds[kind];

/** Which of the shapes the map has at a spot the drawing takes; there and then, no menu. */
export function MapShapeChoice({ shapes, chosen, onChoose }: { shapes: readonly MapShape[]; chosen: MapShape["kind"]; onChoose: (shape: MapShape) => void }) {
  if (!shapes.length) return null;
  return (
    <div className="flex items-center rounded-xl border border-border bg-surface p-1 shadow-popover motion-safe:animate-preview-in" data-map-shapes="">
      <SegmentedChoice
        label="Hva som hentes fra kartet"
        options={shapes.map((shape) => ({
          value: shape.kind,
          text: (
            <>
              {shape.kind === "building" && <Building2 size={14} aria-hidden="true" />}
              {shapeName(shape)}
            </>
          ),
          tooltip: shape.kind === "plot" ? "Eiendomsgrensen, fra Kartverket" : undefined,
        }))}
        value={chosen}
        onChange={(kind) => {
          const shape = shapes.find((one) => one.kind === kind);
          if (shape) onChoose(shape);
        }}
        className="text-xs whitespace-nowrap"
      />
    </div>
  );
}

/** The property a spot lies on, by Kartverket's register; none where it doesn't say. */
export async function plotAt([lat, lng]: Point, signal: AbortSignal): Promise<MapShape | undefined> {
  const query = new URLSearchParams({ nord: String(lat), ost: String(lng), koordsys: "4258", utkoordsys: "4258", radius: "1", treffPerSide: "5" });
  const response = await fetch(`https://ws.geonorge.no/eiendom/v1/punkt/omrader?${query}`, { signal });
  if (!response.ok) return undefined;
  const { features = [] } = (await response.json()) as { features?: { geometry?: { type: string; coordinates: number[][][] } }[] };
  const ring = features.find(({ geometry }) => geometry?.type === "Polygon")?.geometry?.coordinates[0];
  if (!ring || ring.length < 4) return undefined;
  const round = (degrees: number) => Math.round(degrees * 1e6) / 1e6;
  return { kind: "plot", points: ring.slice(0, -1).map(([x, y]): Point => [round(y), round(x)]) };
}
