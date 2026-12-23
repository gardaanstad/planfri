/**
 * The transit layer's live vehicles on the map's own renderer: their host
 * (transit-vehicles.ts's `VehicleHost`). The map draws them itself, in its
 * worker, with its lines and stations; an open bus's route is drawn under
 * the candidates and projects.
 */
import type { GlMap } from "./gl-map/gl-map";
import type { Drawn } from "./gl-map/renderer";
import type { ProjectStroke } from "./gl-map/shapes";
import { transitSnapNetwork } from "./transit-snapped";
import { worldOf } from "./map-view";
import { rgbaOf } from "./project-paint";
import type { VehicleHost } from "./transit-vehicles";

export { showVehicles } from "./transit-vehicles";
export { collapseVehicleStrands } from "./transit-vehicle-glide";

export function glVehicleHost(map: GlMap): VehicleHost {
  const surface = map.surface;
  return {
    surface,
    bounds() {
      const { width, height } = surface.view();
      const [north, west] = surface.unproject([0, 0]);
      const [south, east] = surface.unproject([width, height]);
      return { south, west, north, east };
    },
    network: transitSnapNetwork,
    route(paths, color) {
      if (!paths?.length) {
        map.setDraws("route", [], []);
        map.setGeometries("route", []);
        return;
      }
      const geometries = paths.map((path, index) => ({ key: `route:${index}:${color}`, area: false, points: path.flatMap((point) => worldOf(point)) }));
      map.setGeometries("route", geometries);
      // A casing in the page's surface under the line in its colour.
      const surfaceColor = getComputedStyle(map.container).getPropertyValue("--color-surface").trim() || "#ffffff";
      const stroke = (key: string, css: string, width: number, opacity: number): ProjectStroke => ({
        key,
        fill: false,
        color: rgbaOf(css),
        opacity,
        width,
        join: "round",
        cap: "round",
      });
      map.setDraws("route", [...geometries.map(({ key }) => stroke(key, surfaceColor, 7, 0.85)), ...geometries.map(({ key }) => stroke(key, color, 4, 0.9))], []);
    },
    show: (vehicles) => map.setVehicles(vehicles),
    // Gone with the map, or with the vehicles: nothing's drawn of them then.
    onDrawn: (listener) => void map.on("render", (drawn?: Drawn) => drawn?.vehicles && listener()),
  };
}
