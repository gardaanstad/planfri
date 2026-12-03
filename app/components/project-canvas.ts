import L from "leaflet";

type Shape = L.Polyline & { _path: SVGPathElement };
type Twin = L.Polyline & {
  _parts: L.Point[][];
  _updatePath(): void;
  hidden?: boolean;
  clipped?: boolean;
  painted?: string;
};
type SvgInternals = {
  _addPath(layer: Shape): void;
  _removePath(layer: Shape): void;
};
type CanvasInternals = {
  _ctx: CanvasRenderingContext2D;
  _drawing: boolean;
  _drawFirst?: { layer: Twin; next: CanvasInternals["_drawFirst"] } | null;
};

// Attributes on a path that change how it looks: Leaflet's own, the
// classes and inline style ProjectMap sets, and a district band's clip.
const looks = [
  "class",
  "style",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "fill",
  "fill-opacity",
  "clip-path",
];

/**
 * An area's hatching (`--hatch` on its path: "diagonal", or "sparse" for
 * the same lines half as far apart again), as a canvas pattern in its fill
 * colour: fine lines up to the right, drawn at the screen's density.
 * Leaflet's canvas sets its fill opacity around it.
 */
const patterns = new Map<string, CanvasPattern | null>();
function hatch(kind: string, color: string) {
  const key = `${kind} ${color}`;
  if (patterns.has(key)) return patterns.get(key) ?? undefined;
  // Leaflet scales its canvas by two on any high-density screen.
  const scale = window.devicePixelRatio > 1 ? 2 : 1;
  const size = (kind === "sparse" ? 9 : 6) * scale;
  const tile = document.createElement("canvas");
  tile.width = tile.height = size;
  const context = tile.getContext("2d");
  if (!context) return undefined;
  context.strokeStyle = color;
  context.lineWidth = 1.25 * scale;
  context.beginPath();
  // Up to the right, and on through the corners, so tiles join.
  for (const offset of [-size, 0, size]) {
    context.moveTo(offset - 1, size + 1);
    context.lineTo(offset + size + 1, -1);
  }
  context.stroke();
  const pattern = context.createPattern(tile, "repeat");
  pattern?.setTransform(new DOMMatrix().scale(1 / scale));
  patterns.set(key, pattern);
  return pattern ?? undefined;
}

/**
 * Shapes drawn as SVG and painted on a canvas. The SVG stays: it takes the
 * pointer and focus, carries each project's classes and data, and CSS
 * styles it as before, but it is transparent, and a canvas beside it paints
 * each path the way its computed style has it. Firefox redraws a moving SVG
 * on every frame of a pan, at a cost that grows with the shapes' size on
 * screen, so panning zoomed in was choppy there; a canvas just slides along.
 * Paths whose class is `project-hit` are invisible anyway and aren't painted.
 */
export function mirroredSvg(map: L.Map, name: string, zIndex: string) {
  const pane = map.getPane(name) ?? map.createPane(name, map.getPane("overlayPane"));
  pane.style.zIndex = zIndex;
  // See project-map.css: the SVG goes transparent, the canvas lets the
  // pointer through to it.
  pane.classList.add("is-mirrored");
  // The transparent SVG reaches half a screen past the view, so a pan
  // re-projects it about half as often as Leaflet's 0.1 would.
  const renderer = L.svg({ pane: name, padding: 0.5 });
  const canvas = L.canvas({ pane: name, padding: 0.2 });
  const drawing = canvas as unknown as CanvasInternals;
  const twins = new Map<Element, Twin>();

  type Look = { look: L.PathOptions; pattern?: CanvasPattern; hidden: boolean; painted: string };
  const read = (element: Element): Look => {
    const style = getComputedStyle(element);
    const dashes = style.strokeDasharray;
    const look: L.PathOptions = {
      stroke: style.stroke !== "none",
      color: style.stroke,
      opacity: Number(style.strokeOpacity),
      weight: parseFloat(style.strokeWidth),
      fill: style.fill !== "none",
      fillColor: style.fill,
      fillOpacity: Number(style.fillOpacity),
      dashArray: dashes === "none" ? undefined : dashes.replaceAll("px", ""),
      lineCap: style.strokeLinecap as L.LineCapShape,
      lineJoin: style.strokeLinejoin as L.LineJoinShape,
    };
    const hatched = style.getPropertyValue("--hatch").trim();
    const pattern = hatched && look.fill ? hatch(hatched, style.fill) : undefined;
    const hidden = style.display === "none";
    return { look, pattern, hidden, painted: `${JSON.stringify(look)} ${hatched} ${hidden}` };
  };
  const apply = (element: Element, { look, pattern, hidden, painted: seen }: Look) => {
    const twin = twins.get(element);
    if (!twin) return;
    // A district's band is clipped to its outline, which has its geometry.
    const clipped = element.hasAttribute("clip-path");
    const painted = `${seen} ${clipped}`;
    if (painted === twin.painted) return;
    twin.painted = painted;
    twin.hidden = hidden;
    twin.clipped = clipped;
    // Undefined would leave the old dashes in place.
    twin.setStyle({
      ...look,
      // Leaflet hands the fill colour to the canvas as it is: a pattern too.
      ...(pattern && { fillColor: pattern as unknown as string }),
      dashArray: look.dashArray ?? (null as unknown as string),
    });
  };
  const paint = (element: Element) => {
    if (twins.has(element)) apply(element, read(element));
  };
  /**
   * Every path, as when a project opens or the base map's tone changes.
   * Paths alike in their attributes (classes, inline style, Leaflet's
   * presentation attributes) look alike, so each such set reads its
   * computed style once; the hovered and focused path read their own.
   */
  const paintAll = () => {
    const own = new Set<Element>(pane.querySelectorAll(":hover"));
    if (document.activeElement) own.add(document.activeElement);
    const alike = new Map<string, Look>();
    for (const element of twins.keys()) {
      if (own.has(element)) {
        paint(element);
        continue;
      }
      const key = looks.map((name) => element.getAttribute(name) ?? "").join("\u0000");
      let look = alike.get(key);
      if (!look) alike.set(key, (look = read(element)));
      apply(element, look);
    }
  };
  // The canvas stacks its paths in the order the SVG does.
  const restack = () => {
    const wanted = [...pane.querySelectorAll("path")]
      .map((path) => twins.get(path))
      .filter((twin) => twin !== undefined);
    const stacked: Twin[] = [];
    for (let order = drawing._drawFirst; order; order = order.next)
      stacked.push(order.layer);
    if (wanted.every((twin, index) => stacked[index] === twin)) return;
    for (const twin of wanted) twin.bringToFront();
  };

  const svg = renderer as unknown as SvgInternals;
  const addPath = svg._addPath.bind(renderer);
  const removePath = svg._removePath.bind(renderer);
  svg._addPath = (layer) => {
    addPath(layer);
    if (twins.has(layer._path) || layer._path.classList.contains("project-hit")) return;
    const Kind = layer instanceof L.Polygon ? L.Polygon : L.Polyline;
    const twin = new Kind(layer.getLatLngs() as L.LatLngExpression[], {
      ...layer.options,
      className: undefined,
      interactive: false,
      renderer: canvas,
    }) as unknown as Twin;
    const draw = twin._updatePath.bind(twin);
    twin._updatePath = () => {
      if (twin.hidden) return;
      if (!twin.clipped || !drawing._drawing) return draw();
      const context = drawing._ctx;
      context.save();
      context.beginPath();
      for (const part of twin._parts) {
        part.forEach((point, index) =>
          index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y),
        );
        context.closePath();
      }
      context.clip();
      draw();
      context.restore();
    };
    twins.set(layer._path, twin);
    twin.addTo(map);
    // Its look is read once the batch of changes it came in is done.
  };
  svg._removePath = (layer) => {
    twins.get(layer._path)?.remove();
    twins.delete(layer._path);
    removePath(layer);
  };

  const root = pane.closest("[data-project-map]");
  // Changes to the paths are read in one go after each batch of them, so
  // drawing many projects reads styles once.
  const observer = new MutationObserver((records) => {
    const changed = new Set<Element>();
    let moved = false;
    let everything = false;
    for (const record of records) {
      if (record.type === "childList") {
        moved = true;
        for (const node of record.addedNodes)
          if (node instanceof SVGPathElement) changed.add(node);
      } else if (record.target instanceof SVGPathElement) changed.add(record.target);
      // The map's root (a project open, the base map's tone) or the pane
      // restyle every path. Leaflet restyling its renderers' <svg> and
      // <canvas> as the map moves changes no path's look.
      else if (record.target === root || record.target === pane) everything = true;
    }
    if (moved) restack();
    if (everything) paintAll();
    else for (const element of changed) paint(element);
  });
  observer.observe(pane, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: looks,
  });
  // A project open, and the base map's tone, restyle every path.
  if (root)
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-selection", "data-base-tone"],
    });
  // Hover and focus restyle a path without changing it.
  let frame = 0;
  const pending = new Set<Element>();
  const later = (event: Event) => {
    if (!(event.target instanceof SVGPathElement)) return;
    pending.add(event.target);
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      for (const element of pending) paint(element);
      pending.clear();
    });
  };
  for (const type of ["pointerover", "pointerout", "focusin", "focusout"])
    pane.addEventListener(type, later);

  return {
    renderer,
    remove() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      for (const type of ["pointerover", "pointerout", "focusin", "focusout"])
        pane.removeEventListener(type, later);
      for (const twin of twins.values()) twin.remove();
      twins.clear();
      renderer.remove();
      canvas.remove();
    },
  };
}
