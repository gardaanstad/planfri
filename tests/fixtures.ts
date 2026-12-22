/**
 * Projects for specs to work on, made without a browser or a database: the
 * logic tests (tests/logic/) use them as they are, the specs through
 * tests/support.ts.
 */
import { randomUUID } from "node:crypto";
import { type Project, slugify, type Status } from "../app/lib/data";
import { finishIndex, type LegacyTimeline, upgradeProject } from "../app/lib/timeline";

/**
 * A seed project's page, without asking the database: seeds come first,
 * so each has its title's slug as it is.
 */
export const seedPath = (seed: Pick<Project, "title">) => `/prosjekt/${slugify(seed.title)}`;

/**
 * A timeline in a line: the usual four phases with "Nå" on `status`,
 * Ferdig dated by `year`, the rest by `phaseDates`, those in
 * `skippedPhases` left out, `shelved` a proposal set aside after it was
 * made. With where it stands read off it, to spread over a project.
 */
export function phased(
  fields: { status: Status; year?: string; shelved?: boolean; updated?: string } & Pick<
    LegacyTimeline,
    "phaseDates" | "skippedPhases" | "phaseSources"
  >,
): Pick<Project, "timeline" | "status" | "shelved" | "year"> {
  const { timeline, status, shelved, year } = upgradeProject({ year: "", ...fields });
  return { timeline, status, shelved, year };
}

/** The project with the Ferdig ahead of it (or the one it's in) due in `year`. */
export function dueIn<P extends Project>(project: P, year: string): P {
  const index = finishIndex(project.timeline);
  if (index < 0) throw new Error(`${project.id} has no Ferdig to date`);
  return upgradeProject({
    ...project,
    timeline: project.timeline.map((step, other) =>
      other === index ? { ...step, date: year } : step,
    ),
  });
}

/**
 * A spec's own project, made from a seed (or another such project) and
 * moved out of the way of the specs that look at the map: to Dovre, where
 * no seed lies and no spec looks, so it neither sits on a seed's shape nor
 * counts in Oslo, and under a title of its own, so a spec looking for the
 * seed's finds the seed. `overrides` win, a spec's own geometry included.
 */
export function apart<T extends Project>(seed: T, overrides: Partial<Project> = {}): T {
  const [lat, lng] = [62.0, 9.0];
  return {
    ...seed,
    // Begins with a letter: a digit would match a number searched for.
    title: `Prosjekt p${randomUUID().slice(0, 6)}`,
    district: "",
    city: "Dovre",
    center: [lat, lng],
    geometryType: "area",
    geometry: [
      [lat - 0.001, lng - 0.002],
      [lat + 0.001, lng - 0.002],
      [lat + 0.001, lng + 0.002],
      [lat - 0.001, lng + 0.002],
    ],
    ...overrides,
  };
}
