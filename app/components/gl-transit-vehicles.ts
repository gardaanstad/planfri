/**
 * The transit layer's live vehicles on the map's own renderer: their host
 * (transit-vehicles.ts's `VehicleHost`). They're drawn by their own code
 * (transit-vehicle-layer.ts) on a canvas of their own over the map's,
 * under its markers, each time the map draws a frame (at the view that
 * frame shows) and as often between as they glide; an open bus's route
 * is drawn by the map, under the candidates and projects.
 */
import { pointOfWorld } from "./gl-map/camera";
import type { GlMap } from "./gl-map/gl-map";
import type { ProjectStroke } from "./gl-map/shapes";
import { transitSnapNetwork } from "./gl-transit";
import { worldOf } from "./map-view";
import { rgbaOf } from "./project-paint";
import type { VehicleLayerHost } from "./transit-vehicle-layer";
import type { VehicleHost } from "./transit-vehicles";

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
    layer: vehicleCanvas(map),
  };
}

/** The vehicles' canvas over the map's, drawn with the map's frames and as often between as asked. */
function vehicleCanvas(map: GlMap): VehicleLayerHost {
  const view = () => {
    // As the screen is now: the page zoomed, or on another one.
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const camera = map.drawnCamera ?? map.getCamera();
    return { zoom: camera.zoom, center: pointOfWorld(camera.x, camera.y), width: camera.width, height: camera.height, ratio };
  };
  // A frame of the vehicles alone, while they glide and the map stands still.
  let request = () => {};
  return {
    container: map.container,
    canvas: map.canvas,
    view,
    attach(layer) {
      const canvas = document.createElement("canvas");
      canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
      canvas.setAttribute("aria-hidden", "true");
      map.canvas.after(canvas);
      const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, alpha: true, antialias: true });
      if (!gl) {
        canvas.remove();
        return () => {};
      }
      layer.onAdd(gl);
      // Its context taken by the browser: made anew once there's one again.
      canvas.addEventListener("webglcontextlost", (event) => {
        event.preventDefault();
        layer.onRemove();
      });
      canvas.addEventListener("webglcontextrestored", () => {
        layer.onAdd(gl);
        request();
      });
      let frame = 0;
      const draw = () => {
        frame = 0;
        const { width, height, ratio } = view();
        const w = Math.round(width * ratio);
        const h = Math.round(height * ratio);
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        layer.render(gl);
      };
      const drawn = () => {
        cancelAnimationFrame(frame);
        draw();
      };
      map.on("render", drawn);
      request = () => {
        frame ||= requestAnimationFrame(draw);
      };
      return () => {
        cancelAnimationFrame(frame);
        request = () => {};
        map.off("render", drawn);
        layer.onRemove();
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        canvas.remove();
      };
    },
    redraw: () => request(),
    // Half a pixel of the screen's: a frame here is the vehicles' alone.
    step: 0.5 / Math.min(window.devicePixelRatio || 1, 2),
    onResize(listener) {
      map.on("resize", listener);
      return () => map.off("resize", listener);
    },
  };
}
