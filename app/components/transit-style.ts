/**
 * The transit layer's look, as MapLibre layers added to the base map's
 * style (see transit.ts for the data). Drawn by the base map, under the
 * projects, so it follows every pan and zoom at no cost to them.
 *
 * Each corridor draws as a casing as wide as its strands, then one line per
 * strand, offset from the middle by its slot. Trains and trams have one
 * strand a corridor (transit.ts's `oneLineModes`), in their mode's colour
 * for the tone. Stations are pills turned
 * across their corridor, as long as it is wide; names and line badges are
 * placed by MapLibre around the base map's own labels, which give way.
 *
 * Zooms here are the explorer's (256-pixel tiles, see map-view.ts); MapLibre's
 * are one less.
 */
import type maplibregl from "maplibre-gl";
import {
  oneLineModes,
  speedColor,
  speedModes,
  speedScale,
  speedUnknown,
  textOn,
  type TransitLadder,
  type TransitMode,
  transitModeColors,
  transitModeColorsDark,
  transitStrandSpacing,
  transitStrandWidths,
} from "../lib/transit";
import { imageContext } from "./map-image";
import { transitSourceData } from "./transit-data";

type Expression = maplibregl.ExpressionSpecification;
type Layer = maplibregl.LayerSpecification;
export type TransitTone = "light" | "dark";

/**
 * The network in two sources: corridors (edges.json) from one, stations
 * and names (marks.json) from another. Feature state set on a source is checked against every
 * layer drawing it, so stations fading need not go through every strand.
 */
export const transitSource = "transit";
export const transitMarkSource = "transit-marks";
/** The speed view's stretches (speeds.json), added only while it's on. */
export const transitSpeedSource = "transit-speeds";
/** The railways being built (construction.json), drawn in the speed view. */
export const transitConstructionSource = "transit-construction";
export const transitSources = [transitSource, transitMarkSource, transitSpeedSource];
const source = transitSource;
const markSource = transitMarkSource;
export const transitStationLayer = "transit-stations";
export const transitLabelLayer = "transit-labels";

type Ladder = TransitLadder;
const widths = transitStrandWidths;
const spacing = transitStrandSpacing;
/** Where each mode starts to draw. */
const minZoom: Record<TransitMode, number> = {
  rail: 8,
  metro: 10,
  tram: 11.5,
  ferry: 9,
  cable: 11.5,
};
/** Strand layers each mode needs: its corridors' most strands. */
const slots: Record<TransitMode, number> = {
  rail: 8,
  metro: 6,
  tram: 8,
  ferry: 3,
  cable: 2,
};
/** Drawing order, bottom up. */
const modes: TransitMode[] = ["ferry", "rail", "metro", "tram", "cable"];

const gl = (zoom: number) => zoom - 1;
function ramp(ladder: Ladder, value: (px: number) => Expression | number = (px) => px) {
  return [
    "interpolate",
    ["exponential", 1.3],
    ["zoom"],
    ...ladder.flatMap(([zoom, px]) => [gl(zoom), value(px)]),
  ] as unknown as Expression;
}
const get = (key: string): Expression => ["get", key];
/** A feature's shift from its corridor's middle, in strands (see transit-build.ts). */
const shift: Expression = ["coalesce", ["get", "o"], 0];
/** A strand's own shift from its slot, where it swaps places with another. */
const moved = (slot: number): Expression => ["coalesce", ["get", `d${slot}`], 0];
const is = (key: string, value: string): Expression => ["==", get(key), value];
/** From the zoom the feature names (`z`), in steps of whole base-map zooms. */
const fromZoom: Expression = [">=", ["zoom"], ["-", get("z"), 1]];
/** A value per mode, in the same zoom ladder for all. */
function byMode(pick: (mode: TransitMode) => Ladder, value: (px: number) => Expression | number = (px) => px) {
  const zooms = [...new Set(modes.flatMap((mode) => pick(mode).map(([zoom]) => zoom)))].sort((a, b) => a - b);
  const at = (mode: TransitMode, zoom: number) => {
    const ladder = pick(mode);
    if (zoom <= ladder[0][0]) return ladder[0][1];
    for (let i = 1; i < ladder.length; i++) {
      const [z1, v1] = ladder[i - 1];
      const [z2, v2] = ladder[i];
      if (zoom <= z2) return v1 + ((v2 - v1) * (zoom - z1)) / (z2 - z1);
    }
    return ladder[ladder.length - 1][1];
  };
  return [
    "interpolate",
    ["linear"],
    ["zoom"],
    ...zooms.flatMap((zoom) => [
      gl(zoom),
      ["match", get("m"), ...modes.flatMap((mode) => [mode, value(at(mode, zoom))]), value(at("rail", zoom))],
    ]),
  ] as unknown as Expression;
}

// The page's ink and accent (globals.css), for the base map's tone.
const palette: Record<
  TransitTone,
  { casing: string; overview: string; ink: string; halo: string; accent: string;
    /** The colour of every line of a mode drawn as one (`oneLineModes`). */
    one: Partial<Record<TransitMode, string>>;
  }
> = {
  light: {
    casing: "#ffffff",
    overview: transitModeColors.rail,
    one: { rail: transitModeColors.rail, tram: transitModeColors.tram },
    ink: "#1c2420",
    halo: "rgba(255,255,255,0.96)",
    accent: "#161714",
  },
  dark: {
    casing: "#050505",
    overview: transitModeColorsDark.rail!,
    one: transitModeColorsDark,
    ink: "#e6ebe8",
    halo: "rgba(0,0,0,0.9)",
    accent: "#ebe9e0",
  },
};

/**
 * Marks set as feature state (transit-state.ts), which repaint without
 * re-reading the network: `picked` on the picked station's pills;
 * `hovered` on the pills of the station under the pointer; `lit` on
 * what shows the lines brought out, the slots they run in as bits (any for
 * stations and names), and `dim` on every station and name meanwhile.
 *
 * Strands and badges fade with a plain value instead (`transitDimming`), as
 * marking all of them at once stalls the map: each strand has a twin over
 * it, drawn only while lines are brought out, showing just the lit ones.
 */
const faded = 0.16;
/**
 * While projects share the map, the network steps back behind them: the
 * strands' colours mixed toward the paper (not faded, which shows dots
 * where translucent strands overlap), badges, stations and names a little
 * lighter. Lines brought out, and the station picked or hovered, keep their
 * full strength. Set with `setTransitQuiet`.
 */
export const transitQuietState = "transitQuiet";
const quiet: Expression = ["boolean", ["global-state", transitQuietState], false];
const quietStrength = 0.45;
const quietMarks = 0.75;
const paperRgb: Record<TransitTone, [number, number, number]> = {
  light: [247, 246, 241],
  dark: [14, 14, 12],
};
/** A colour mixed toward the paper, `strength` of it left. */
function towardPaper(color: Expression | string, tone: TransitTone, strength = quietStrength): Expression {
  const rgba: Expression = ["to-rgba", ["to-color", color]];
  const channel = (i: number): Expression => [
    "+",
    ["*", strength, ["at", i, ["var", "c"]]],
    (1 - strength) * paperRgb[tone][i],
  ];
  return ["let", "c", rgba, ["rgba", channel(0), channel(1), channel(2), 1]];
}
/**
 * Lets the network step back while projects share the map, or come forward.
 * Only a change is set: setting it restyles the map, which fires
 * `styledata`, where it's set again. Before the style is in, MapLibre
 * throws: it's set once the style loads.
 */
export function setTransitQuiet(map: maplibregl.Map, on: boolean) {
  try {
    if (map.getGlobalState()[transitQuietState] === on) return;
    map.setGlobalStateProperty(transitQuietState, on);
  } catch {
    map.once("style.load", () => setTransitQuiet(map, on));
  }
}
const dim: Expression = ["boolean", ["feature-state", "dim"], false];
const hovered: Expression = ["boolean", ["feature-state", "hovered"], false];
const lit = (slot: number): Expression => [
  "==",
  ["%", ["floor", ["/", ["number", ["feature-state", "lit"], 0], 2 ** slot]], 2],
  1,
];
const litAny: Expression = [">", ["number", ["feature-state", "lit"], 0], 0];
const picked: Expression = ["boolean", ["feature-state", "picked"], false];
const markOpacity: Expression = [
  "case",
  dim,
  ["case", litAny, 1, faded * 2],
  ["any", hovered, picked],
  1,
  ["case", quiet, quietMarks, 1],
];
/** At once, as feature state is. */
const instant = { duration: 0 };
const litSuffix = "-lit";

/** The paint that fades strands and badges while lines are brought out, or brings them back. */
export function transitDimming(
  dimmed: boolean,
): [layer: string, property: string, value: number | Expression][] {
  return [
    ...modes.flatMap((mode) =>
      Array.from({ length: slots[mode] }, (_, slot): [string, string, number][] => [
        [`transit-${mode}-${slot}`, "line-opacity", dimmed ? faded : 1],
        [`transit-${mode}-${slot}${litSuffix}`, "line-opacity", dimmed ? 1 : 0],
      ]).flat(),
    ),
    ["transit-badges", "icon-opacity", dimmed ? faded : ["case", quiet, quietMarks, 1]],
  ];
}

/** The layers drawing corridors, strands and casings: what the pointer finds lines on. */
export const transitCorridorLayers = (): string[] =>
  modes.flatMap((mode) => [
    `transit-${mode}-casing`,
    ...Array.from({ length: slots[mode] }, (_, slot) => `transit-${mode}-${slot}`),
  ]);

/** The speed view's lines: what the pointer finds a limit on. */
export const transitSpeedLayers = (): string[] => [
  ...speedModes.map((mode) => `transit-speed-${mode}`),
  ...speedModes.map((mode) => `transit-building-${mode}`),
];

/** A line's width in the speed view by zoom: one line a corridor, a little wider than a strand. */
const speedWidths: Record<string, Ladder> = {
  rail: [[4, 1.3], [6, 1.9], [8, 2.5], [10, 3.1], [12, 3.8], [14, 4.8], [16, 6.2], [19, 9]],
  metro: [[10, 2], [12, 2.9], [14, 4], [16, 5.4], [19, 8.4]],
  tram: [[11.5, 1.6], [13, 2.6], [15, 3.6], [17, 4.8], [19, 6.8]],
};
/** Where each mode starts to draw in the speed view: trains from the whole country. */
const speedMinZoom: Record<string, number> = { rail: 4, metro: minZoom.metro, tram: minZoom.tram };

/**
 * The speed view (speeds.json): each corridor one line, coloured by the
 * limit as `speedColor` blends it, grey where none is known; and plates
 * along the longer stretches with the limit on them, in its colour, as
 * the roads carry their numbers.
 */
function speedLayers(tone: TransitTone) {
  const colors = palette[tone];
  const speed: Expression = ["number", get("v"), 0];
  const color: Expression = [
    "case",
    ["==", speed, 0],
    ["to-color", speedUnknown[tone]],
    // Colours as such, to blend inside `towardPaper` too.
    ["interpolate", ["linear"], speed, ...speedScale[tone].flatMap(([kmh, hex]) => [kmh, ["to-color", hex]])],
  ] as unknown as Expression;
  // Railways being built (construction.json) under those running, dashed
  // on a pale band; each mode's trains under metros under trams, as the
  // network draws them.
  const linesOf = (from: string, id: (mode: TransitMode) => string, building: boolean): Layer[] =>
    speedModes.flatMap((mode): Layer[] => {
      const width = speedWidths[mode];
      const filter: Expression = is("m", mode);
      return [
        {
          id: `${id(mode)}-casing`,
          type: "line",
          source: from,
          minzoom: gl(Math.max(speedMinZoom[mode], minZoom.rail)),
          filter,
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": colors.casing,
            "line-width": ramp(width, (px) => px + 2.4),
            ...(building ? { "line-opacity": 0.85 } : {}),
          },
        },
        {
          id: id(mode),
          type: "line",
          source: from,
          minzoom: gl(speedMinZoom[mode]),
          filter,
          layout: { "line-join": "round", "line-cap": building ? "butt" : "round" },
          paint: {
            // Stepping back behind projects, less than the network does:
            // here the colour is what's read.
            "line-color": ["case", quiet, towardPaper(color, tone, 0.8), color],
            "line-width": ramp(width),
            ...(building ? { "line-dasharray": [2.2, 1.3] } : {}),
          },
        },
      ];
    });
  const lines = [
    ...linesOf(transitConstructionSource, (mode) => `transit-building-${mode}`, true),
    ...linesOf(transitSpeedSource, (mode) => `transit-speed-${mode}`, false),
  ];
  const platesOf = (from: string, id: string, after: number): Layer => ({
    id,
    type: "symbol",
    source: from,
    filter: [
      "all",
      ["has", "t"],
      [">=", ["zoom"], ["match", get("m"), "rail", gl(8), gl(13)]],
    ] as Expression,
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 420,
      "icon-image": ["concat", "transit-speed:", tone, ":", ["to-string", speed]],
      "icon-rotation-alignment": "viewport",
      "icon-pitch-alignment": "viewport",
      // Well apart, so a limit isn't read twice in a glance.
      "icon-padding": 24,
      // The fastest first, where they're too close for both.
      "symbol-sort-key": ["-", 400 + after, speed],
    },
    paint: { "icon-opacity": ["case", quiet, quietMarks, 1] },
  });
  // The lines running first; the railways being built after, where there's room.
  const plates = [
    platesOf(transitConstructionSource, "transit-building-plates", 1000),
    platesOf(transitSpeedSource, "transit-speed-plates", 0),
  ];
  return { lines, plates };
}

/**
 * Keeps the base map's labels (road numbers, street and place names) off
 * the lines: marks unseen along every line as wide as it's drawn, close
 * together, that the map places whatever else is there and that what's
 * placed after them must keep clear of. Laid above the base map's labels,
 * so placed before them; below the layer's own names and plates, so placed
 * after those, which go where they need to be.
 */
function keepClear(speeds: boolean): Layer[] {
  const layer = (
    id: string,
    from: string,
    mode: TransitMode,
    zoom: number,
    across: (s: number, w: number) => Expression | number,
    space: Ladder,
    width: Ladder,
  ): Layer => ({
    id,
    type: "symbol",
    source: from,
    minzoom: gl(Math.max(zoom, minZoom.rail)),
    filter: speeds ? is("m", mode) : (["all", is("k", "e"), is("m", mode)] as Expression),
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 8,
      "icon-image": "transit-clear:light:1",
      "icon-size": [
        "interpolate",
        ["exponential", 1.3],
        ["zoom"],
        ...space.flatMap(([at, s], i) => [gl(at), ["/", across(s, width[i][1]), pillUnit]]),
      ] as unknown as Expression,
      "icon-rotation-alignment": "map",
      "icon-keep-upright": false,
      "icon-allow-overlap": true,
      "icon-padding": 0,
    },
  });
  if (speeds)
    return [transitSpeedSource, transitConstructionSource].flatMap((from) =>
      speedModes.map((mode) =>
        layer(
          `transit-clear-${from}-${mode}`,
          from,
          mode,
          speedMinZoom[mode],
          (_, w) => w + 2.4,
          speedWidths[mode],
          speedWidths[mode],
        ),
      ),
    );
  return modes.map((mode) =>
    layer(
      `transit-clear-${mode}`,
      source,
      mode,
      minZoom[mode],
      // The casing's width: its strands, and a margin either side.
      (s, w) => ["+", ["*", ["-", get("n"), 1], s], w + 2.4] as Expression,
      spacing(mode),
      widths[mode],
    ),
  );
}

/** The layers, bottom up: lines go under the base map's labels, the rest on top. */
function transitLayers(tone: TransitTone, speeds = false) {
  const colors = palette[tone];
  /** A strand's colour: its lines', or its mode's where all of the mode's lines are one. */
  const strandColor = (mode: TransitMode, slot: number): Expression | string =>
    (oneLineModes.has(mode) && colors.one[mode]) || get(`c${slot}`);
  const lines: Layer[] = [
    // Zoomed out, railways are one quiet line each.
    {
      id: "transit-overview",
      type: "line",
      source,
      maxzoom: gl(minZoom.rail),
      filter: ["all", is("k", "e"), is("m", "rail")],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["case", quiet, towardPaper(colors.overview, tone), colors.overview],
        "line-width": ramp([[4, 0.8], [6, 1.1], [8, 1.5]]),
        "line-opacity": 0.9,
      },
    },
  ];
  for (const mode of modes) {
    const width = widths[mode];
    const space = spacing(mode);
    const filter: Expression = ["all", is("k", "e"), is("m", mode)];
    const dashed = mode === "ferry" || mode === "cable";
    lines.push({
      id: `transit-${mode}-casing`,
      type: "line",
      source,
      minzoom: gl(minZoom[mode]),
      filter,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": colors.casing,
        // Its strands' middle, and their span with a margin either side.
        "line-offset": ramp(space, (s) => ["*", shift, s]),
        "line-width": [
          "interpolate",
          ["exponential", 1.3],
          ["zoom"],
          ...space.flatMap(([zoom, s], i) => [
            gl(zoom),
            ["+", ["*", ["-", get("n"), 1], s], width[i][1] + (dashed ? 1.5 : 2.4)],
          ]),
        ] as unknown as Expression,
        "line-opacity": dashed ? 0.55 : 1,
      },
    });
    for (let i = 0; i < slots[mode]; i++) {
      const strand = {
        type: "line",
        source,
        minzoom: gl(minZoom[mode]),
        filter: [...filter, [">", get("n"), i]] as Expression,
        layout: { "line-join": "round", "line-cap": dashed ? "butt" : "round" },
      } as const;
      const paint = {
        // Slot i of n, from the middle, the bundle's own shift and the
        // strand's, where it swaps places.
        "line-offset": ramp(space, (s) => [
          "*",
          ["+", ["-", i, ["/", ["-", get("n"), 1], 2]], shift, moved(i)],
          s,
        ]),
        "line-opacity-transition": instant,
        ...(dashed ? { "line-dasharray": mode === "ferry" ? [2.5, 2] : [1, 1.5] } : {}),
      } satisfies maplibregl.LineLayerSpecification["paint"];
      lines.push(
        {
          ...strand,
          id: `transit-${mode}-${i}`,
          paint: {
            ...paint,
            "line-color": [
              "case",
              quiet,
              towardPaper(strandColor(mode, i), tone),
              strandColor(mode, i),
            ],
            "line-width": ramp(width),
            "line-opacity": 1,
          },
        },
        // Its twin, laid out as it is so the map draws both from one set of
        // shapes: unseen until lines are brought out, then only theirs, the
        // rest drawn without width.
        {
          ...strand,
          id: `transit-${mode}-${i}${litSuffix}`,
          paint: {
            ...paint,
            "line-color": strandColor(mode, i),
            "line-width": ramp(width, (px) => ["case", lit(i), px, 0]),
            "line-opacity": 0,
          },
        },
      );
    }
  }
  // In the speed view, the network's lines give way to one a corridor, and
  // its stations, of what runs on rails, to a pill across it.
  const view = speedLayers(tone);
  const onRails: Expression = ["in", get("m"), ["literal", speedModes]];
  const marks = (filter: Expression): Expression =>
    speeds ? (["all", filter, onRails] as Expression) : filter;
  const symbols: Layer[] = [
    ...keepClear(speeds),
    {
      // A ring around the pills of the station under the pointer, in ink:
      // turned and placed as the pill is.
      id: "transit-hovered",
      type: "symbol",
      source: markSource,
      filter: marks(["all", is("k", "s"), fromZoom]),
      layout: {
        ...pillLayout(tone, "transit-ring", speeds),
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: {
        "icon-opacity": ["case", hovered, 1, 0],
        "icon-opacity-transition": instant,
      },
    },
    {
      // A halo, the picked station's pill grown: turned and placed as the
      // pill is, and only shown on it.
      id: "transit-picked",
      type: "symbol",
      source: markSource,
      filter: marks(["all", is("k", "s"), fromZoom]),
      layout: {
        ...pillLayout(tone, "transit-halo", speeds),
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: {
        "icon-opacity": ["case", ["boolean", ["feature-state", "picked"], false], 1, 0],
        "icon-opacity-transition": { duration: 0 },
      },
    },
    ...(speeds ? view.plates : [{
      id: "transit-badges",
      type: "symbol",
      source,
      filter: [
        "all",
        is("k", "e"),
        ["has", "b"],
        [
          ">=",
          ["zoom"],
          ["match", get("m"), "rail", gl(12), "metro", gl(12), gl(14)],
        ],
      ] as Expression,
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 520,
        "icon-image": ["concat", "transit-badge:", tone, ":", get("b")],
        "icon-rotation-alignment": "viewport",
        "icon-padding": 8,
        "icon-size": ["interpolate", ["linear"], ["zoom"], gl(12), 0.9, gl(16), 1],
      },
      paint: { "icon-opacity": ["case", quiet, quietMarks, 1], "icon-opacity-transition": instant },
    } as Layer]),
    {
      id: transitLabelLayer,
      type: "symbol",
      source: markSource,
      filter: marks(["all", is("k", "t"), fromZoom]),
      layout: {
        "text-field": get("name"),
        "text-font": [
          "case",
          [">=", get("r"), 3],
          ["literal", ["Noto Sans Bold"]],
          ["literal", ["Noto Sans Regular"]],
        ],
        "text-size": [
          "interpolate",
          ["linear"],
          ["zoom"],
          gl(9),
          ["match", get("r"), 4, 12.5, 3, 11.5, 10.5],
          gl(15),
          ["match", get("r"), 4, 14, 3, 13, 12],
        ],
        "text-variable-anchor": ["left", "right", "top", "bottom"],
        // Clear of the station's pill, however long and however turned:
        // a turned pill keeps the room of its box squared to the screen, as
        // far out as its half diagonal.
        "text-radial-offset": byMode(spacing, (s) => [
          "+",
          [
            "/",
            ["*", ["sqrt", ["+", ["^", ["+", ["-", speeds ? 1 : ["min", get("n"), 8], 1], 1.5], 2], 1.5 ** 2]], s],
            2 * 12,
          ],
          0.35,
        ]),
        "text-justify": "auto",
        "text-max-width": 9,
        "text-padding": 3,
        "symbol-sort-key": ["-", 10, get("r")],
      },
      paint: {
        "text-color": colors.ink,
        "text-halo-color": colors.halo,
        // A crisp, solid halo: a blurred one softens the letters' edges.
        "text-halo-width": 1.6,
        "text-halo-blur": 0,
        "text-opacity": markOpacity,
      },
    },
    // Last, so placed first: the names find room around the stations.
    {
      id: transitStationLayer,
      type: "symbol",
      source: markSource,
      filter: marks(["all", is("k", "s"), fromZoom]),
      layout: {
        ...pillLayout(tone, "transit-pill", speeds),
        "icon-allow-overlap": true,
        // Its room no wider than itself: names keep just clear of it, the
        // smaller ones of the quieter stations too.
        "icon-padding": 0,
        "symbol-sort-key": get("r"),
      },
      paint: { "icon-opacity": markOpacity },
    },
  ];
  return { lines: speeds ? view.lines : lines, symbols };
}

/**
 * A station's pill: across its strands, as long as they are wide, turned
 * to its corridor and moved with the bundle's shift there; in the speed
 * view, across its one line.
 */
function pillLayout(
  tone: TransitTone,
  image: string,
  single = false,
): maplibregl.SymbolLayerSpecification["layout"] {
  if (single)
    return {
      "icon-image": `${image}:${tone}:1`,
      "icon-size": byMode(spacing, (s) => s / pillUnit),
      "icon-rotate": get("a"),
      "icon-rotation-alignment": "map",
      "icon-pitch-alignment": "map",
    };
  return {
    "icon-image": ["concat", `${image}:`, tone, ":", ["to-string", ["min", get("n"), 8]]],
    "icon-size": byMode(spacing, (s) => s / pillUnit),
    "icon-rotate": get("a"),
    "icon-rotation-alignment": "map",
    "icon-pitch-alignment": "map",
    // Along the pill, which runs across the corridor: one strand's shift
    // is a slot, `pillUnit` before icon-size scales it.
    "icon-offset": [
      "interpolate",
      ["linear"],
      shift,
      -8,
      ["literal", [-8 * pillUnit, 0]],
      8,
      ["literal", [8 * pillUnit, 0]],
    ],
  };
}

/**
 * The style with the transit layer in it: its sources, lines over every
 * road, rail, bridge and building of the base map (under its boundaries
 * and labels), and its own symbols above everything. The styles put labels
 * between their layers too (Dark names water before its roads), so it's
 * the last layer drawn as a shape that counts, not the first label.
 */
export function withTransit(
  style: maplibregl.StyleSpecification,
  tone: TransitTone,
  /** Whether its lines, stations and names show; hidden, the network stays loaded. */
  shown = true,
  /** Whether it starts stepped back (`setTransitQuiet`). */
  quiet = false,
  /** The speed view: each corridor one line, coloured by its speed limit. */
  speeds = false,
): maplibregl.StyleSpecification {
  const { lines, symbols } = transitLayers(tone, speeds);
  const hide = (layer: Layer) =>
    shown ? layer : ({ ...layer, layout: { ...layer.layout, visibility: "none" } } as Layer);
  const lastShape = style.layers.findLastIndex(
    (layer) => layer.type !== "symbol" && !layer.id.startsWith("boundary"),
  );
  const at = lastShape + 1;
  // The base map's own railways step back: the layer draws them, and what
  // it leaves out (sidings, freight) stays as a hint.
  const base = style.layers.map((layer) =>
    shown && layer.type === "line" && /rail/.test(layer.id)
      ? ({ ...layer, paint: { ...layer.paint, "line-opacity": 0.35 } } as Layer)
      : layer,
  );
  return {
    ...style,
    // Whether the network steps back (`setTransitQuiet`); the map keeps
    // what it was set to.
    state: { ...style.state, [transitQuietState]: { default: quiet } },
    // The raster map has no fonts of its own.
    glyphs: style.glyphs ?? "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      ...style.sources,
      [source]: {
        type: "geojson",
        // Corridors and marks are files of their own, so MapLibre's worker
        // reads and indexes each once.
        data: transitSourceData("edges"),
        // Offset strands reach past their tile.
        buffer: 96,
        tolerance: 0.3,
      },
      [markSource]: { type: "geojson", data: transitSourceData("marks") },
      // Read only once the speed view is first shown.
      ...(speeds
        ? {
            [transitSpeedSource]: { type: "geojson", data: transitSourceData("speeds"), buffer: 64, tolerance: 0.3 },
            [transitConstructionSource]: {
              type: "geojson",
              data: transitSourceData("construction"),
              buffer: 64,
              tolerance: 0.3,
            },
          }
        : {}),
    },
    layers: [...base.slice(0, at), ...lines.map(hide), ...base.slice(at), ...symbols.map(hide)],
  };
}

// ---------------------------------------------------------------------------
// Images, drawn when the map first asks for them.

/** The pill's slot spacing, in image pixels; icon-size scales it to the map's. */
const pillUnit = 10;
const ratio = 2;

function canvas(width: number, height: number) {
  const context = imageContext();
  if (!context) return null;
  context.canvas.width = Math.ceil(width * ratio);
  context.canvas.height = Math.ceil(height * ratio);
  context.scale(ratio, ratio);
  return context;
}

/** The page's own typeface, as loaded by Next.js. */
function pageFont() {
  return getComputedStyle(document.body).fontFamily || "sans-serif";
}

function pill(map: maplibregl.Map, id: string, tone: TransitTone, n: number) {
  // Thicker than a strand, as long as the strands are wide.
  const thick = pillUnit * 1.5;
  const length = (n - 1) * pillUnit + thick;
  const border = 2.2;
  const pad = 1;
  const context = canvas(length + pad * 2, thick + pad * 2);
  if (!context) return;
  context.beginPath();
  context.roundRect(pad + border / 2, pad + border / 2, length - border, thick - border, 0);
  context.fillStyle = tone === "light" ? "#ffffff" : "#161816";
  context.fill();
  context.lineWidth = border;
  context.strokeStyle = tone === "light" ? "#2a302c" : "#e2e6e3";
  context.stroke();
  map.addImage(id, context.getImageData(0, 0, context.canvas.width, context.canvas.height), {
    pixelRatio: ratio,
  });
}

function badge(map: maplibregl.Map, id: string, tone: TransitTone, spec: string) {
  const chips = spec.split(",").map((part) => {
    const [code, color] = part.split("~");
    return { code, color: `#${color}` };
  });
  const font = `600 10.5px ${pageFont()}`;
  const measure = canvas(1, 1);
  if (!measure) return;
  measure.font = font;
  const height = 15;
  const gap = 2;
  const pad = 1.5;
  const widths = chips.map(({ code }) => Math.max(height, Math.ceil(measure.measureText(code).width) + 9));
  const width = widths.reduce((sum, w) => sum + w, 0) + gap * (chips.length - 1) + pad * 2;
  const context = canvas(width, height + pad * 2);
  if (!context) return;
  // A backing so the chips read over the strands.
  context.beginPath();
  context.roundRect(0, 0, width, height + pad * 2, 0);
  context.fillStyle = tone === "light" ? "#ffffff" : "#050505";
  context.fill();
  context.font = font;
  context.textAlign = "center";
  context.textBaseline = "middle";
  let x = pad;
  chips.forEach(({ code, color }, i) => {
    context.beginPath();
    context.roundRect(x, pad, widths[i], height, 0);
    context.fillStyle = color;
    context.fill();
    context.fillStyle = textOn(color);
    context.fillText(code, x + widths[i] / 2, pad + height / 2 + 0.5);
    x += widths[i] + gap;
  });
  map.addImage(id, context.getImageData(0, 0, context.canvas.width, context.canvas.height), {
    pixelRatio: ratio,
  });
}

/**
 * A speed limit's plate: the limit on its colour, a border just inside
 * the edge, as the roads' numbers are signed (road-style.ts).
 */
function speedPlate(map: maplibregl.Map, id: string, tone: TransitTone, kmh: number) {
  const fill = speedColor(kmh, tone);
  const ink = textOn(fill);
  // The limit, then its unit a little smaller and lighter.
  const font = `600 10px ${pageFont()}`;
  const unitFont = `500 8.5px ${pageFont()}`;
  const measure = canvas(1, 1);
  if (!measure) return;
  const number = String(kmh);
  const unit = "km/t";
  const space = 2.5;
  measure.font = font;
  const numberWidth = measure.measureText(number).width;
  measure.font = unitFont;
  const unitWidth = measure.measureText(unit).width;
  const height = 16;
  const width = Math.ceil(numberWidth + space + unitWidth) + 11;
  const context = canvas(width, height);
  if (!context) return;
  context.beginPath();
  context.roundRect(0, 0, width, height, 3);
  context.fillStyle = fill;
  context.fill();
  context.beginPath();
  context.roundRect(1.5, 1.5, width - 3, height - 3, 2.25);
  context.lineWidth = 1;
  context.strokeStyle = ink;
  context.globalAlpha = 0.85;
  context.stroke();
  context.globalAlpha = 1;
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  context.fillStyle = ink;
  // On one baseline, centred by the figures' own height.
  context.font = font;
  const { actualBoundingBoxAscent } = context.measureText("0");
  const baseline = (height + actualBoundingBoxAscent) / 2;
  const left = (width - (numberWidth + space + unitWidth)) / 2;
  context.fillText(number, left, baseline);
  context.font = unitFont;
  context.globalAlpha = 0.8;
  context.fillText(unit, left + numberWidth + space, baseline);
  context.globalAlpha = 1;
  map.addImage(id, context.getImageData(0, 0, context.canvas.width, context.canvas.height), {
    pixelRatio: ratio,
  });
}

/**
 * Nothing to see: what the lines' keep-clear marks show (`keepClear`),
 * a square `pillUnit` across that icon-size scales to the lines' width.
 */
function blank(map: maplibregl.Map, id: string) {
  const context = canvas(pillUnit, pillUnit);
  if (!context) return;
  map.addImage(id, context.getImageData(0, 0, context.canvas.width, context.canvas.height), {
    pixelRatio: ratio,
  });
}

/** The hovered station's ring: its pill grown a little, in ink, behind it. */
function ring(map: maplibregl.Map, id: string, tone: TransitTone, n: number) {
  const grow = 5;
  const thick = pillUnit * 1.5 + grow * 2;
  const length = (n - 1) * pillUnit + thick;
  const border = 2.5;
  const pad = 1;
  const context = canvas(length + pad * 2, thick + pad * 2);
  if (!context) return;
  const ink = palette[tone].ink;
  context.beginPath();
  context.roundRect(pad + border / 2, pad + border / 2, length - border, thick - border, 0);
  context.globalAlpha = 0.1;
  context.fillStyle = ink;
  context.fill();
  context.globalAlpha = 0.7;
  context.lineWidth = border;
  context.strokeStyle = ink;
  context.stroke();
  map.addImage(id, context.getImageData(0, 0, context.canvas.width, context.canvas.height), {
    pixelRatio: ratio,
  });
}

/** The picked station's halo: its pill grown, in the accent, behind it. */
function halo(map: maplibregl.Map, id: string, tone: TransitTone, n: number) {
  const grow = 9;
  const thick = pillUnit * 1.5 + grow * 2;
  const length = (n - 1) * pillUnit + thick;
  const border = 3;
  const pad = 1;
  const context = canvas(length + pad * 2, thick + pad * 2);
  if (!context) return;
  const accent = palette[tone].accent;
  context.beginPath();
  context.roundRect(pad + border / 2, pad + border / 2, length - border, thick - border, 0);
  context.globalAlpha = 0.2;
  context.fillStyle = accent;
  context.fill();
  context.globalAlpha = 1;
  context.lineWidth = border;
  context.strokeStyle = accent;
  context.stroke();
  map.addImage(id, context.getImageData(0, 0, context.canvas.width, context.canvas.height), {
    pixelRatio: ratio,
  });
}

/** Draws a transit image the map asks for; false if it isn't one. */
export function addTransitImage(map: maplibregl.Map, id: string) {
  if (map.hasImage(id)) return true;
  const [kind, tone, ...more] = id.split(":");
  const rest = more.join(":");
  if (tone !== "light" && tone !== "dark") return false;
  if (kind === "transit-pill" || kind === "transit-halo" || kind === "transit-ring") {
    const draw = kind === "transit-pill" ? pill : kind === "transit-halo" ? halo : ring;
    draw(map, id, tone, Math.max(1, Math.min(8, Number(rest) || 1)));
    return true;
  }
  if (kind === "transit-badge" && rest) {
    badge(map, id, tone, rest);
    return true;
  }
  if (kind === "transit-clear") {
    blank(map, id);
    return true;
  }
  if (kind === "transit-speed" && Number(rest) > 0) {
    speedPlate(map, id, tone, Number(rest));
    return true;
  }
  return false;
}
