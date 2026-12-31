/**
 * Finds the track each project made (lib/transit-projects.ts), once the
 * transit layer is on: in the network's worker, and each only once, until
 * it's drawn anew. Loaded with the layer.
 */
import type { ListProject, Point } from "../lib/data";
import { mayHaveTrack, type ProjectTrack, type ProjectTracks, projectTracks } from "../lib/transit-projects";
import { transitNetwork } from "./gl-transit";
import { askTransit } from "./transit-ask";

/** The tracks found so far, by the drawing each is worked out from, and the kind it was then. */
const known = new WeakMap<Point[], { kind: string; track: ProjectTrack | null }>();
const kindOf = ({ categories }: ListProject) => categories.join();
const isKnown = (project: ListProject) => known.get(project.geometry)?.kind === kindOf(project);

/** Every project's track on the network, or null once it's no longer wanted. */
export async function findTracks(projects: readonly ListProject[], unwanted: () => boolean): Promise<ProjectTracks | null> {
  const { corridors, railways } = await transitNetwork();
  if (unwanted()) return null;
  const drawn = projects.filter(mayHaveTrack);
  const fresh = drawn.filter((project) => !isKnown(project));
  if (fresh.length) {
    const tracks = await askTransit("tracks", fresh.map(({ id, categories, geometry, geometryType, programme }) => ({ id, categories, geometry, geometryType, programme })));
    fresh.forEach((project, index) => known.set(project.geometry, { kind: kindOf(project), track: tracks[index] }));
  }
  const found = drawn.flatMap((project) => {
    const track = known.get(project.geometry)?.track;
    return track ? [{ project, track }] : [];
  });
  return unwanted() ? null : projectTracks(corridors, railways, found, projects);
}
