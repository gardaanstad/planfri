/**
 * The transit layer's files of features (edges, marks, speeds,
 * construction) as the site serves them: GeoJSON's properties as they are,
 * but its coordinates as whole steps of 1e-5 degrees (a metre or so), each
 * point the change from the one before it, through the whole file. Most
 * steps are a few digits where GeoJSON spells out every degree, so a file
 * is about half the size compressed, and reads back as plain GeoJSON.
 *
 *   { t: "LineString" | "Point", i?: first id, f: [[properties, [dx, dy, dx, dy, …]], …] }
 *
 * Features with ids number them in order from `i`, as the build does.
 *
 * MapLibre reads them through the `transitpack://` protocol (see
 * transit-data.ts), unpacked in its own workers, so the page's thread
 * neither reads nor hands over the network: `transitPackCode` is run there
 * as it is written, so it refers to nothing outside itself.
 */

type Position = [number, number];
type PackedFeature = [properties: Record<string, string | number>, steps: number[]];
export type TransitPacked = { t: "LineString" | "Point"; i?: number; f: PackedFeature[] };

type Feature = {
  type: "Feature";
  id?: number;
  properties: Record<string, string | number>;
  geometry: { type: "LineString"; coordinates: Position[] } | { type: "Point"; coordinates: Position };
};
type Collection = { type: "FeatureCollection"; features: Feature[] };

const scale = 1e5;

/** A collection of one kind of geometry, packed; features with ids must number them in order. */
export function packFeatures(collection: { features: Feature[] }): TransitPacked {
  const { features } = collection;
  const type = features[0]?.geometry.type ?? "Point";
  const first = features[0]?.id;
  features.forEach((feature, place) => {
    if (feature.geometry.type !== type) throw new Error(`Mixed geometry: ${feature.geometry.type}`);
    if (feature.id !== (first === undefined ? undefined : first + place)) throw new Error(`Ids out of order at ${place}`);
  });
  let x = 0;
  let y = 0;
  const packed = features.map((feature): PackedFeature => {
    const points = feature.geometry.type === "Point" ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    const steps: number[] = [];
    for (const [lon, lat] of points) {
      const [px, py] = [Math.round(lon * scale), Math.round(lat * scale)];
      steps.push(px - x, py - y);
      [x, y] = [px, py];
    }
    return [feature.properties, steps];
  });
  return { t: type, ...(first === undefined ? {} : { i: first }), f: packed };
}

/**
 * The unpacking and MapLibre's loader for `transitpack://` addresses (the
 * file's address with the page's scheme, `https:`, left out), as one
 * function that uses nothing from outside it: the page calls it, and
 * MapLibre's workers run its text (see transit-data.ts).
 */
export function transitPackCode(scheme = "https:") {
  const scale = 1e5;
  const prefix = "transitpack:";
  function unpack(packed: TransitPacked): Collection {
    let x = 0;
    let y = 0;
    const point = (steps: number[], k: number): Position => {
      x += steps[k];
      y += steps[k + 1];
      return [x / scale, y / scale];
    };
    const features = packed.f.map(([properties, steps], place): Feature => {
      let geometry: Feature["geometry"];
      if (packed.t === "Point") geometry = { type: "Point", coordinates: point(steps, 0) };
      else {
        const coordinates: Position[] = [];
        for (let k = 0; k < steps.length; k += 2) coordinates.push(point(steps, k));
        geometry = { type: "LineString", coordinates };
      }
      const feature: Feature = { type: "Feature", properties, geometry };
      if (packed.i !== undefined) feature.id = packed.i + place;
      return feature;
    });
    return { type: "FeatureCollection", features };
  }
  async function load(params: { url: string }, abort: AbortController) {
    const response = await fetch(scheme + params.url.slice(prefix.length), { signal: abort.signal });
    if (!response.ok) throw new Error(`${response.status} ${params.url}`);
    return { data: unpack((await response.json()) as TransitPacked) };
  }
  return { unpack, load, prefix };
}

export const { unpack: unpackFeatures } = transitPackCode();

/** A packed file (lib/transit.ts's `transitFiles`), read and unpacked on the page. */
export async function readPacked<T>(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status}`);
  return unpackFeatures((await response.json()) as TransitPacked) as T;
}
