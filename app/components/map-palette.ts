/**
 * The overview's colours, in each tone: what the base map's style
 * (overview-style.ts) is drawn with.
 *
 * They stay clear of the projects' (`statuses`): land and water are pale
 * and of little colour, greens yellower than Ferdigstilt's, water greener
 * than Planlegges, and nothing is as warm as Under bygging. What's built
 * already is in greys.
 */
import type { BaseTone } from "./base-style";

export type Palette = {
  /** Bare ground: mountains, and whatever nothing else covers. The projects' casings are in it (dark) or white (light). */
  land: string;
  forest: string;
  farm: string;
  /** Parks, lawns, cemeteries, golf. */
  park: string;
  pitch: string;
  sand: string;
  ice: string;
  water: string;
  shore: string;
  /** Streams and rivers, a line each. */
  stream: string;
  ferry: string;
  /** Towns seen from far off, then the ground under their streets, and that of works, yards and shops. */
  town: string;
  streets: string;
  works: string;
  /** Buildings, the taller the firmer, and their edges. */
  building: [low: string, middle: string, tall: string];
  buildingEdge: string;
  /** Squares, platforms and piers. */
  paved: string;
  /** What's between a road's two lines, and in a tunnel's; and what a road deepens to close in, for its lanes' lines to be seen on (street-palette.ts). */
  road: string;
  asphalt: string;
  tunnel: string;
  /** The two lines of a road, by its class. */
  edge: { main: string; primary: string; secondary: string; street: string };
  /** A road seen from further off, one line. */
  far: { main: string; primary: string; secondary: string; street: string };
  path: string;
  rail: string;
  railGap: string;
  border: string;
  county: string;
  /** Names, and the ground they're lifted off. */
  ink: { city: string; town: string; village: string; part: string; hamlet: string; country: string; street: string; /** Close in, on its asphalt. */ onStreet: string; water: string; peak: string; airport: string; station: string; nature: string; abroad: string };
  halo: string;
  waterHalo: string;
  /** Of a street's name close in: its asphalt. */
  streetHalo: string;
};

export const palettes: Record<BaseTone, Palette> = {
  light: {
    land: "#f5f4ef",
    forest: "#dce6d2",
    farm: "#f2eedd",
    park: "#d9e6cd",
    pitch: "#cfdfc2",
    sand: "#f3ebd3",
    ice: "#ffffff",
    water: "#cadce3",
    shore: "#a3bfca",
    stream: "#b7cfd8",
    ferry: "#9dbac6",
    town: "#dcd6c9",
    streets: "#efece5",
    works: "#e9e8e4",
    building: ["#e1ddd3", "#d9d4c9", "#d0cbbf"],
    buildingEdge: "#c9c4b8",
    paved: "#f7f5f0",
    road: "#ffffff",
    asphalt: "#d0d2ce",
    tunnel: "#f1efe9",
    edge: { main: "#a5a196", primary: "#b9b5aa", secondary: "#cbc7bd", street: "#dcd8ce" },
    far: { main: "#b0ab9f", primary: "#c3bfb4", secondary: "#d2cec4", street: "#ffffff" },
    path: "#c9c4b7",
    rail: "#adb1ae",
    railGap: "#f7f6f2",
    border: "#aeaba1",
    county: "#c2beb3",
    ink: {
      city: "#1f2622",
      town: "#363d39",
      village: "#5b625d",
      part: "#626963",
      hamlet: "#7c827c",
      country: "#a3a79f",
      street: "#7b7d76",
      onStreet: "#4f544f",
      water: "#6c8e9c",
      peak: "#857f70",
      airport: "#6d7980",
      station: "#6b726d",
      nature: "#938c7a",
      abroad: "#8c918b",
    },
    halo: "rgba(248,247,243,0.9)",
    waterHalo: "rgba(200,219,226,0.7)",
    streetHalo: "rgba(208,210,206,0.92)",
  },
  dark: {
    land: "#1a1f1c",
    forest: "#151e1a",
    farm: "#1d201a",
    park: "#18251d",
    pitch: "#1d2d23",
    sand: "#1f1e18",
    ice: "#2c3433",
    water: "#0b161d",
    shore: "#2a3c45",
    stream: "#1f313a",
    ferry: "#3d5866",
    town: "#302c25",
    streets: "#1f2220",
    works: "#212424",
    building: ["#2a2e2b", "#303531", "#393e3a"],
    buildingEdge: "#3c413d",
    paved: "#252926",
    road: "#333834",
    asphalt: "#3d433f",
    tunnel: "#1e2220",
    edge: { main: "#74776f", primary: "#575a54", secondary: "#444843", street: "#313531" },
    far: { main: "#565a53", primary: "#434741", secondary: "#3a3e39", street: "#2b2f2c" },
    path: "#373b37",
    rail: "#565c59",
    railGap: "#1a1f1c",
    border: "#4d524e",
    county: "#3a3e3a",
    ink: {
      city: "#eceee9",
      town: "#c9cdc7",
      village: "#989e98",
      part: "#a0a6a0",
      hamlet: "#7c827d",
      country: "#5f6662",
      street: "#868b85",
      onStreet: "#b9beb8",
      water: "#55717d",
      peak: "#8c8778",
      airport: "#7f8c93",
      station: "#939a94",
      nature: "#7d7868",
      abroad: "#747b76",
    },
    halo: "rgba(18,22,20,0.88)",
    waterHalo: "rgba(11,22,29,0.8)",
    streetHalo: "rgba(61,67,63,0.92)",
  },
};
