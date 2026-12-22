/**
 * The ground Gatebilde lays under and round its streets, as a plan shows
 * it: lawns, woods, beds and pitches in green, and the houses, paler than
 * what's round them, a fine edge along their walls and a shadow to the
 * south-east. Its colours in both tones, apart from the base map's own
 * (base-style.ts), which stays as it is, and from what's on the streets
 * (street-look.ts), and where in the streets' order it's drawn.
 */
import { orderOf, type StreetTone } from "./street-look";
import { streetTileZoom } from "./street-tiles";

/** The zoom (MapLibre's) of the base map's tiles it's read from: OpenFreeMap's deepest, which a map draws wherever streets show. */
export const groundZoom = 14;
/** The one a tile of streets lies in. */
export const groundKeyOf = ({ x, y }: { x: number; y: number }) => {
  const down = streetTileZoom - groundZoom;
  return `${groundZoom}/${x >> down}/${y >> down}`;
};

export const groundPaints = ["land", "lawn", "wood", "pitch", "bed", "shadow", "house", "wall"] as const;
export type GroundPaint = (typeof groundPaints)[number];

export const groundPalette: Record<StreetTone, Record<GroundPaint, string>> = {
  light: {
    land: "#f4f3ee",
    lawn: "#dbe5cd",
    wood: "#c6d8b4",
    pitch: "#cfdfc4",
    bed: "#c9d9b6",
    shadow: "#3c4038",
    house: "#ffffff",
    wall: "#cfccc3",
  },
  dark: {
    land: "#121412",
    lawn: "#1b2618",
    wood: "#1f2f1b",
    pitch: "#1f2c1f",
    bed: "#22301d",
    shadow: "#000000",
    house: "#1d201f",
    wall: "#383c39",
  },
};

/** How strong each of a shadow's two layers is, the short one lying in the long: soft at its end. */
const shadowStrength: Record<StreetTone, number> = { light: 0.085, dark: 0.225 };

/** Where each is drawn: what grows under all of the base map's shapes, houses over the sidewalks and under kerbs and asphalt. */
export const groundOrder: Record<Exclude<GroundPaint, "land">, number> = {
  lawn: -4,
  wood: -3,
  pitch: -2,
  bed: -1,
  shadow: orderOf(0, "ground") + 0.25,
  house: orderOf(0, "ground") + 0.5,
  wall: orderOf(0, "ground") + 0.75,
};
/** Whether an order is one of those the base map's shapes lie over. */
export const underBase = (order: number) => order < 0;

/** Each paint's colour as 0–1 RGBA, premultiplied, in `groundPaints` order. */
export const groundRgba = (tone: StreetTone) =>
  groundPaints.map((paint) => {
    const alpha = paint === "shadow" ? shadowStrength[tone] : 1;
    const hex = groundPalette[tone][paint];
    return [...[1, 3, 5].map((i) => (Number.parseInt(hex.slice(i, i + 2), 16) / 255) * alpha), alpha];
  });
