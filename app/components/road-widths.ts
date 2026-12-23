/**
 * How wide the map draws its roads, by their class: for the base map's own
 * (overview-style.ts) and for the projects drawn as one of them
 * (project-paint.ts), alike.
 */
export type ByClass<T> = { main: T; primary: T; secondary: T; tertiary: T; minor: T; service: T };
export type RoadClass = keyof ByClass<unknown>;

const metres: ByClass<number> = { main: 11, primary: 9, secondary: 8, tertiary: 7.5, minor: 6.5, service: 3.6 };
/** As wide as they are on the ground in southern Norway, from where streets come in drawn to scale (street-palette.ts): neither jumps as one takes over from the other. */
const toScale = (zoom: number) => Object.fromEntries(Object.entries(metres).map(([of, width]) => [of, (width * 512 * 2 ** zoom) / (40_075_017 * Math.cos((60.5 * Math.PI) / 180))])) as ByClass<number>;
/**
 * How wide a road is with its two lines, at each zoom (MapLibre's, one less
 * than the app's), and how wide a line. Seen from far off a road is one
 * line; from where its core has room, it opens into two.
 */
export const roadWidths: [zoom: number, width: ByClass<number>, edge: number][] = [
  [5, { main: 1, primary: 0, secondary: 0, tertiary: 0, minor: 0, service: 0 }, 1],
  [7, { main: 1.4, primary: 0.8, secondary: 0, tertiary: 0, minor: 0, service: 0 }, 1],
  [9, { main: 1.9, primary: 1.2, secondary: 0.7, tertiary: 0.4, minor: 0, service: 0 }, 1],
  [10, { main: 2.8, primary: 1.9, secondary: 1.1, tertiary: 0.7, minor: 0.3, service: 0 }, 1],
  [11, { main: 4, primary: 3.1, secondary: 1.9, tertiary: 1.3, minor: 0.6, service: 0 }, 1],
  [12, { main: 5.2, primary: 4.2, secondary: 3.2, tertiary: 2.4, minor: 1.2, service: 0.4 }, 1],
  [13, { main: 6.6, primary: 5.5, secondary: 4.6, tertiary: 3.7, minor: 2.4, service: 1 }, 1],
  [14, { main: 7.6, primary: 6.2, secondary: 5.6, tertiary: 5, minor: 4, service: 2 }, 1],
  ...[14.5, 15, 16, 17, 18, 19].map((zoom): [number, ByClass<number>, number] => [zoom, toScale(zoom), 1]),
];
