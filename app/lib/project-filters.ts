import type { ListProject, Point } from "./data";

/** The points that frame a project on the map. */
export const projectPoints = (project: ListProject): Point[] =>
  project.geometry.length ? project.geometry : [project.center];
