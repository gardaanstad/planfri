/**
 * The overview map's roads: main roads stand out from streets, and carry
 * their numbers on plates like Norway's road signs.
 *
 * Zooms here are the base map's, one less than the explorer's (Leaflet's).
 */
import type maplibregl from "maplibre-gl";

type Expression = maplibregl.ExpressionSpecification;
type Layer = maplibregl.LayerSpecification;
export type RoadTone = "light" | "dark";

const roadClass: Expression = ["get", "class"];
/** A value by the road's class, among those the style draws as major. */
const byClass = (trunk: unknown, primary: unknown, other: unknown) =>
  ["match", roadClass, "trunk", trunk, "primary", primary, other] as Expression;

/**
 * A road's fill and the edge around it. Motorways and trunk roads (most
 * European roads and riksveier) are the furthest from the land's tone,
 * primary roads halfway there, and the rest as quiet as streets. Warm greys:
 * a hue would read as a project, whose colours are their statuses. In a
 * tunnel they're an outline, near the land's tone.
 */
type RoadColours = { fill: string; edge: string };
const colours: Record<RoadTone, Record<"main" | "primary" | "tunnel" | "other", RoadColours>> = {
  light: {
    main: { fill: "#b4aea4", edge: "#958f85" },
    primary: { fill: "#d5d0c7", edge: "#b9b3a9" },
    tunnel: { fill: "#e3e1db", edge: "#cbc7bf" },
    other: { fill: "#ffffff", edge: "#d3d3ce" },
  },
  dark: {
    main: { fill: "#625d55", edge: "#0c0c0c" },
    primary: { fill: "#423f3a", edge: "#0c0c0c" },
    tunnel: { fill: "#24221f", edge: "#3b3833" },
    other: { fill: "#121212", edge: "rgba(60,60,60,0.8)" },
  },
};
/**
 * Zoomed out, roads are plain lines: the lesser of them this, and main ones
 * fainter the more of them there are in view.
 */
const far: Record<RoadTone, { main: string; other: string }> = {
  light: { main: "#c3beb5", other: "#dcdcd7" },
  dark: { main: "#4a4640", other: "#2a2a2a" },
};

/** Ramps are narrower than the road they leave. */
const ramp = (width: unknown): Expression =>
  ["*", width, ["case", ["==", ["get", "ramp"], 1], 0.6, 1]] as Expression;
/** Values by zoom, growing by `base` between them (1 evenly). */
const byZoom = (base: number, ...stops: [number, unknown][]): Expression =>
  ["interpolate", ["exponential", base], ["zoom"], ...stops.flat()] as Expression;

const inTunnel: Expression = ["==", ["get", "brunnel"], "tunnel"];
/** A colour, or another in a tunnel. */
const orTunnel = (tunnel: string, colour: unknown): Expression =>
  ["case", inTunnel, tunnel, colour] as Expression;
/** Greater roads over lesser where they cross, and tunnels under them all. */
const order = { "line-sort-key": ["case", inTunnel, -1, byClass(2, 1, 0)] };

function roadLayer(id: string, tone: RoadTone) {
  const { main, primary, tunnel, other } = colours[tone];
  // Tunnels on lesser roads look as their roads do.
  const major = (part: keyof RoadColours) =>
    byClass(orTunnel(tunnel[part], main[part]), orTunnel(tunnel[part], primary[part]), other[part]);
  switch (id) {
    case "highway_major_subtle":
      return {
        layout: order,
        paint: {
          "line-color": byZoom(
            1,
            [6, byClass(far[tone].main, primary.fill, far[tone].other)],
            [9, byClass(main.fill, primary.fill, far[tone].other)],
          ),
          "line-width": byZoom(
            1,
            [6, byClass(0.8, 0.4, 0)],
            [8, byClass(1.7, 1.3, 1)],
            [11, byClass(2.8, 2.2, 1.6)],
          ),
        },
      };
    case "highway_major_casing":
      return {
        layout: order,
        paint: {
          "line-color": major("edge"),
          "line-width": byZoom(
            1.3,
            [11, ramp(byClass(4.6, 3.8, 3.2))],
            [20, ramp(byClass(26, 24, 23))],
          ),
        },
      };
    case "highway_major_inner":
      return {
        layout: order,
        paint: {
          "line-color": major("fill"),
          "line-width": byZoom(
            1.3,
            [11, ramp(byClass(3.4, 2.6, 2.1))],
            [20, ramp(byClass(22, 21, 20))],
          ),
        },
      };
    case "highway_motorway_subtle":
      return { paint: { "line-color": far[tone].main } };
    case "highway_motorway_casing":
      return {
        layout: order,
        paint: {
          "line-color": byZoom(
            1,
            [6, orTunnel(tunnel.edge, far[tone].main)],
            [9, orTunnel(tunnel.edge, main.edge)],
          ),
          "line-width": byZoom(1.4, [5.8, 0], [6, ramp(2.6)], [20, ramp(36)]),
        },
      };
    case "highway_motorway_inner":
      return {
        layout: order,
        paint: {
          "line-color": byZoom(
            1,
            [6, orTunnel(tunnel.fill, far[tone].main)],
            [9, orTunnel(tunnel.fill, main.fill)],
          ),
          "line-width": byZoom(1.4, [4, ramp(2)], [6, ramp(1.8)], [20, ramp(30)]),
        },
      };
  }
}

// ---------------------------------------------------------------------------
// Road numbers.

/**
 * The numbers signed as riksveier, white on green as European roads are;
 * any other is a fylkesvei's, black on white. The map's data doesn't tell
 * them apart. From NVDB (vegobjekttype 915, Vegsystem: riksveg,
 * eksisterende), December 2026.
 */
const riksveier = new Set(
  (
    "2 3 4 5 7 9 13 15 19 22 25 36 41 52 70 73 77 80 83 85 92 94 110 150 159 162 163 191 " +
    "204 226 291 350 354 400 426 444 509 555 580 651 658 706 827"
  ).split(" "),
);
type SignKind = "green" | "white" | "ring";
function signKind(number: string, abroad: boolean): SignKind {
  if (/^E ?\d/.test(number)) return "green";
  if (/^ring/i.test(number)) return "ring";
  return !abroad && riksveier.has(number) ? "green" : "white";
}
/** The signs' own colours, dimmed in the dark. */
const signs: Record<RoadTone, Record<"green" | "white", { plate: string; ink: string }>> = {
  light: {
    green: { plate: "#007a4d", ink: "#ffffff" },
    white: { plate: "#ffffff", ink: "#2b2b29" },
  },
  dark: {
    green: { plate: "#0a6142", ink: "#e6ebe8" },
    white: { plate: "#b5b4b0", ink: "#171716" },
  },
};
const signPrefix = "planfri-road";
const signFont = () =>
  `600 10px ${getComputedStyle(document.body).fontFamily || "sans-serif"}`;

/**
 * A road's numbers as plates side by side ("E 6;E 16", "150;Ring 3"), drawn
 * when the map first asks for them: a border runs just inside a green
 * plate's edge, around a white one's, and a ring road's has round ends.
 */
export function addRoadSign(map: maplibregl.Map, id: string) {
  const [prefix, tone, where, ...rest] = id.split(":");
  if (prefix !== signPrefix || (tone !== "light" && tone !== "dark")) return false;
  if (map.hasImage(id)) return true;
  const numbers = [...new Set(rest.join(":").split(";").map((part) => part.trim()))].filter(Boolean);
  const context = document.createElement("canvas").getContext("2d");
  if (!context || !numbers.length) return true;
  const font = signFont();
  context.font = font;
  const height = 16;
  const gap = 2;
  const plates = numbers.map((number) => {
    const kind = signKind(number, where === "abroad");
    // The E stands a little apart from its number, as on the signs.
    const text = number.replace(/^E ?(?=\d)/, "E ");
    const pad = kind === "ring" ? 7 : 5;
    return { kind, text, width: Math.max(height, Math.ceil(context.measureText(text).width) + pad * 2) };
  });
  const width = plates.reduce((sum, plate) => sum + plate.width, 0) + gap * (plates.length - 1);
  const ratio = 2;
  // Sizing the canvas clears what was set on it.
  context.canvas.width = width * ratio;
  context.canvas.height = height * ratio;
  context.scale(ratio, ratio);
  context.font = font;
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  let x = 0;
  for (const { kind, text, width: plateWidth } of plates) {
    const { plate, ink } = signs[tone][kind === "green" ? "green" : "white"];
    const radius = kind === "ring" ? height / 2 : 3;
    const inset = kind === "green" ? 1.5 : 1;
    context.beginPath();
    context.roundRect(x, 0, plateWidth, height, radius);
    context.fillStyle = plate;
    context.fill();
    context.beginPath();
    context.roundRect(x + inset, inset, plateWidth - inset * 2, height - inset * 2, radius - inset / 2);
    context.lineWidth = 1;
    context.strokeStyle = ink;
    context.stroke();
    context.fillStyle = ink;
    // Centred by the figures' own height.
    const { actualBoundingBoxAscent } = context.measureText("0");
    context.fillText(text, x + plateWidth / 2, (height + actualBoundingBoxAscent) / 2);
    x += plateWidth + gap;
  }
  map.addImage(id, context.getImageData(0, 0, context.canvas.width, context.canvas.height), {
    pixelRatio: ratio,
  });
  return true;
}

/** A road's network, where it's another country's own ("SE:RV"); E roads have none. */
const network: Expression = ["to-string", ["get", "route_1_network"]];
const abroad: Expression = [
  "all",
  ["in", ":", network],
  ["!=", ["slice", network, 0, 3], "NO:"],
];

function signLayer(layer: maplibregl.SymbolLayerSpecification, tone: RoadTone) {
  const ref: Expression = ["to-string", ["get", "ref"]];
  const of = (...classes: string[]): Expression => ["in", roadClass, ["literal", classes]];
  return {
    id: layer.id,
    type: "symbol",
    source: layer.source,
    "source-layer": layer["source-layer"],
    filter: [
      "all",
      ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false],
      ["has", "ref"],
      // Long ones abroad are lists rather than numbers.
      ["<=", ["length", ref], 14],
      // Fylkesveier from 1000 up carry no number on the road.
      ["<", ["to-number", ref, 0], 1000],
      // European roads first, then more as there's room for them.
      [
        "step",
        ["zoom"],
        ["all", of("motorway", "trunk"), ["==", ["slice", ref, 0, 1], "E"]],
        8,
        of("motorway", "trunk"),
        10,
        of("motorway", "trunk", "primary"),
        12,
        of("motorway", "trunk", "primary", "secondary"),
      ],
    ],
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 350,
      "icon-image": [
        "concat",
        `${signPrefix}:${tone}:`,
        ["case", abroad, "abroad", "norway"],
        ":",
        ref,
      ],
      "icon-rotation-alignment": "viewport",
      "icon-pitch-alignment": "viewport",
      // Wide, so the same number isn't twice in a junction.
      "icon-padding": 8,
      "symbol-sort-key": [
        "match",
        roadClass,
        "motorway",
        0,
        "trunk",
        1,
        "primary",
        2,
        3,
      ],
    },
  } as maplibregl.SymbolLayerSpecification;
}

/** An overview layer with its roads' look; any other as it is. */
export function withRoads(layer: Layer, tone: RoadTone): Layer {
  if (layer.id === "highway_name_motorway" && layer.type === "symbol") return signLayer(layer, tone);
  const road = roadLayer(layer.id, tone);
  if (!road) return layer;
  return {
    ...layer,
    layout: { ...layer.layout, ...road.layout },
    paint: { ...layer.paint, ...road.paint },
  } as Layer;
}
/** Whether a layer is the road numbers' plates, drawn at full strength. */
export const isRoadSigns = (layer: Layer) => layer.id === "highway_name_motorway";
