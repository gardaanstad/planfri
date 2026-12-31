/**
 * A project's map drawing as a small picture (map-drawing/model.ts): areas in
 * their ground's colours, every road as broad as it is, but never too thin to
 * see, those over others last and those under the ground faint, then lines
 * and what stands there. In a review those that differ are picked out in the
 * accent, over the rest.
 */
import { cx } from "../lib/cn";
import type { Point } from "../lib/data";
import { type DrawnArea, type MapDrawing, isPaved, liesOver, lineInfo, placesIn, thingInfo } from "../lib/map-drawing/model";
import { totalWidth } from "../lib/street";
import { metresPerWorld, worldOf } from "../lib/street-line";

const ground: Record<DrawnArea["surface"], string> = {
  paving: "fill-street-plaza",
  walk: "fill-street-walk",
  asphalt: "fill-street-asphalt/70",
  grass: "fill-street-green",
  planting: "fill-street-green",
  gravel: "fill-street-plaza",
  water: "fill-street-bus/40",
  building: "fill-ink/20",
  island: "fill-street-median",
  platform: "fill-street-plaza",
  cycle: "fill-street-cycle/60",
  sand: "fill-street-plaza",
};

export function DrawingThumb({ drawing, lit, width = 160, height = 120, className }: { drawing: MapDrawing; /** The elements picked out, by id. */ lit?: ReadonlySet<string>; width?: number; height?: number; className?: string }) {
  const places = placesIn(drawing);
  if (!places.length) return null;
  const all = places.map(worldOf);
  const [xs, ys] = [all.map(([x]) => x), all.map(([, y]) => y)];
  const [west, east, north, south] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = Math.min(8, height / 8);
  const perWorld = metresPerWorld(places[0][0]);
  // One bench alone isn't drawn as large as a square.
  const least = 12 / perWorld;
  const scale = Math.min((width - pad * 2) / Math.max(east - west, least), (height - pad * 2) / Math.max(south - north, least));
  const perMetre = scale / perWorld;
  const spot = (point: Point): [number, number] => {
    const [x, y] = worldOf(point);
    return [(x - (west + east) / 2) * scale + width / 2, (y - (north + south) / 2) * scale + height / 2];
  };
  const through = (points: readonly Point[]) => `M${points.map((point) => spot(point).map((value) => value.toFixed(1)).join(" ")).join("L")}`;
  const { roads, areas = [], lines = [], things = [] } = drawing;
  const isLit = ({ id }: { id: string }) => lit?.has(id);
  const area = (one: DrawnArea) => <path key={one.id} d={`${through(one.ring)}Z`} className={cx(isLit(one) ? "fill-accent/45 stroke-accent" : cx(ground[one.surface], "stroke-ink/20", lit && "opacity-50"))} strokeWidth={0.75} />;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={cx("block size-full", className)} aria-hidden="true" data-drawing-thumb>
      {areas.filter((one) => !liesOver(one)).map(area)}
      {[...roads]
        .sort((a, b) => Number(isLit(a) ?? 0) - Number(isLit(b) ?? 0) || a.level - b.level)
        .map((road) => (
          <path
            key={road.id}
            d={through(road.line)}
            fill="none"
            strokeWidth={Math.max(road.kind === "path" ? 0.75 : 1.5, totalWidth(road.lanes.filter(isPaved)) * perMetre)}
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeDasharray={road.tunnel ? "3 2" : undefined}
            className={isLit(road) ? "stroke-accent" : lit ? "stroke-ink/25" : road.kind === "path" ? "stroke-ink/35" : road.tunnel ? "stroke-ink/40" : "stroke-ink/70"}
          />
        ))}
      {areas.filter(liesOver).map(area)}
      {lines.map((one) => {
        const trees = one.kind === "trees";
        const width = trees ? Math.max(1.5, 5 * perMetre) : Math.max(0.75, (one.width ?? lineInfo[one.kind].width ?? 0.3) * perMetre);
        const every = trees ? Math.max(width * 1.15, (one.every ?? 8) * perMetre) : 0;
        return (
          <path
            key={one.id}
            d={through(one.line)}
            fill="none"
            strokeWidth={width}
            strokeLinecap={trees ? "round" : "butt"}
            strokeDasharray={trees ? `0 ${every.toFixed(1)}` : one.kind === "crossing" ? `${Math.max(0.6, 0.5 * perMetre).toFixed(2)}` : undefined}
            className={isLit(one) ? "stroke-accent" : cx(trees || one.kind === "hedge" ? "stroke-street-tree" : one.kind === "crossing" ? "stroke-surface" : "stroke-ink/50", lit && "opacity-50")}
          />
        );
      })}
      {things.map((one) => {
        const { size, group } = thingInfo[one.kind];
        const [x, y] = spot(one.at);
        const radius = Math.max(isLit(one) ? 1.5 : 0.75, ((one.size ?? size) / 2) * perMetre * (group === "vehicle" ? 0.4 : 1));
        return <circle key={one.id} cx={x} cy={y} r={radius} className={isLit(one) ? "fill-accent" : cx(group === "green" ? "fill-street-tree" : "fill-ink/40", lit && "opacity-50")} />;
      })}
    </svg>
  );
}
