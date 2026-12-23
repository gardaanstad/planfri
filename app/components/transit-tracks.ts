/**
 * Finds the track each project made (lib/transit-projects.ts), once the
 * transit layer is on: a few milliseconds at a time, while the page has
 * nothing else to do, and each only once, until it's drawn anew. Loaded
 * with the layer.
 */
import type { ListProject } from "../lib/data";
import { type ProjectTrack, type ProjectTracks, projectTracks, trackFinder } from "../lib/transit-projects";
import { readRailways } from "../lib/transit-network";
import type { TransitRailways } from "../lib/transit";
import type { SnapNetwork } from "../lib/transit-snap";
import { type Corridor, transitCorridors } from "./gl-transit";
import { transitSnapNetwork } from "./transit-snapped";

/** The tracks found so far, by what each is worked out from. */
const known = new Map<string, ProjectTrack | null>();
const keyOf = ({ id, geometry, geometryType, categories }: ListProject) => {
  let hash = 0;
  for (const [lat, lng] of geometry) hash = (Math.imul(hash, 31) + Math.round(lat * 1e5) * 7 + Math.round(lng * 1e5)) | 0;
  return `${id} ${geometryType} ${categories.join()} ${geometry.length} ${hash}`;
};

/** A moment the page has to spare, or soon; and how long it's worked for at a time, in milliseconds. */
const spare = () =>
  new Promise<void>((resolve) => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 150 });
    else setTimeout(resolve, 20);
  });
const slice = 6;

type Read = { network: SnapNetwork; corridors: Corridor[]; railways: TransitRailways; finder: ReturnType<typeof trackFinder> };
let made: Promise<Read> | null = null;
const read = () =>
  (made ??= Promise.all([transitSnapNetwork(), transitCorridors(), readRailways()])
    .then(([network, corridors, railways]) => ({ network, corridors, railways, finder: trackFinder(network) }))
    .catch((error) => {
      made = null;
      throw error;
    }));

/** Every project's track on the network, or null once it's no longer wanted. */
export async function findTracks(projects: readonly ListProject[], unwanted: () => boolean): Promise<ProjectTracks | null> {
  const { network, corridors, railways, finder } = await read();
  const found: { project: ListProject; track: ProjectTrack }[] = [];
  let since = -Infinity;
  for (const project of projects) {
    const key = keyOf(project);
    if (!known.has(key)) {
      if (performance.now() - since > slice) {
        await spare();
        if (unwanted()) return null;
        since = performance.now();
      }
      known.set(key, finder.trackOf(project));
    }
    const track = known.get(key);
    if (track) found.push({ project, track });
  }
  return unwanted() ? null : projectTracks(network, corridors, railways, found, projects);
}
