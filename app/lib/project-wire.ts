/**
 * The explorer's list of projects as it travels: from `/api/projects?v=`
 * (see `app/api/projects/route.ts`), and into a page's first render. Each
 * project as `ListProject` has it, but its center and shape in one short
 * string, `g`, which is most of what would be sent: a point is two numbers
 * of six decimals as JSON, a few letters here. Read back once, where it
 * arrives (`decodeList`), so the rest of the app sees the same projects.
 *
 * The coordinates go as millionths of a degree (the snapshot rounds them so,
 * about 10 cm), each the change from the point before it, zigzagged and
 * written five bits to a letter of base64url, the sixth bit saying more
 * follow: Google's polyline encoding, in letters that need no escaping.
 */
import type { ListProject, Point } from "./data";

export type WireProject = Omit<ListProject, "center" | "geometry"> & {
  /** Its center, then its shape's points. */
  g: string;
};

/** What `/api/projects?v=` answers. */
export type WireList = (WireProject | ListProject)[];

const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const values = new Int8Array(128).fill(-1);
for (let i = 0; i < digits.length; i++) values[digits.charCodeAt(i)] = i;
const scale = 1e6;

function writeNumber(value: number) {
  let rest = value < 0 ? ~(value << 1) : value << 1;
  let out = "";
  while (rest >= 32) {
    out += digits[(rest & 31) | 32];
    rest >>>= 5;
  }
  return out + digits[rest];
}

/** Points as a string; undefined if one isn't a coordinate. */
export function encodePoints(points: Point[]): string | undefined {
  let out = "";
  let lat = 0;
  let lng = 0;
  for (const point of points) {
    const a = Math.round(point[0] * scale);
    const b = Math.round(point[1] * scale);
    // Within what 32-bit arithmetic holds of a step between two points
    // (any coordinate is; NaN isn't).
    if (!(Math.abs(a) <= 5e8 && Math.abs(b) <= 5e8)) return undefined;
    out += writeNumber(a - lat) + writeNumber(b - lng);
    lat = a;
    lng = b;
  }
  return out;
}

export function decodePoints(text: string): Point[] {
  const points: Point[] = [];
  let at = 0;
  const read = () => {
    let value = 0;
    let shift = 0;
    let digit;
    do {
      digit = values[text.charCodeAt(at++)];
      value |= (digit & 31) << shift;
      shift += 5;
    } while (digit & 32);
    return value & 1 ? ~(value >>> 1) : value >>> 1;
  };
  let lat = 0;
  let lng = 0;
  while (at < text.length) {
    lat += read();
    lng += read();
    points.push([lat / scale, lng / scale]);
  }
  return points;
}

/** Lists already read back, and those a server encoded, by their wire form. */
const read = new WeakMap<WireList, ListProject[]>();

// `g` stands where `center` was, and reads back there, so a project read
// back has its keys in the order it had (the provider compares projects
// as JSON).
export function encodeList(list: ListProject[]): WireList {
  const wire = list.map((project): WireProject | ListProject => {
    const g = encodePoints([project.center, ...project.geometry]);
    if (g === undefined) return project;
    const sent: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(project))
      if (key === "center") sent.g = g;
      else if (key !== "geometry") sent[key] = value;
    return sent as WireProject;
  });
  // Rendering with it on the server reads `list` itself.
  read.set(wire, list);
  return wire;
}

/** The projects as the app reads them; the same array for the same list. */
export function decodeList(wire: WireList): ListProject[] {
  let list = read.get(wire);
  if (!list) {
    list = wire.map((sent) => {
      if (!("g" in sent)) return sent;
      const project: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(sent))
        if (key === "g") {
          const [center, ...geometry] = decodePoints(value as string);
          project.center = center;
          project.geometry = geometry;
        } else project[key] = value;
      return project as ListProject;
    });
    read.set(wire, list);
  }
  return list;
}

/**
 * Where the list a hash names is read: the same for good, so browsers and
 * the CDN keep it (see `app/api/projects/route.ts`).
 */
export const listUrl = (hash: string) => `/api/projects?v=${encodeURIComponent(hash)}`;
