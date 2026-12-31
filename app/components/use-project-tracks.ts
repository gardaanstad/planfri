"use client";
import { useEffect, useState } from "react";
import type { ListProject } from "../lib/data";
import type { ProjectTracks } from "../lib/transit-projects";

/**
 * Which project made each stretch of the transit network, while the layer's
 * on: found after the network is drawn, and again as the projects change,
 * those found before standing until then. Not from rough shapes: once the
 * list is in whole (lib/server/list-parts.ts).
 */
export function useProjectTracks(on: boolean, projects: readonly ListProject[]) {
  const [tracks, setTracks] = useState<ProjectTracks | null>(null);
  useEffect(() => {
    if (!on || projects.some((project) => project.partial)) return;
    let gone = false;
    const soon = setTimeout(() => {
      import("./transit-tracks")
        .then(({ findTracks }) => findTracks(projects, () => gone))
        .then((found) => {
          if (found && !gone) setTracks(found);
        })
        .catch(() => {
          // The network goes without, as it did before they were found.
        });
    }, 300);
    return () => {
      gone = true;
      clearTimeout(soon);
    };
  }, [on, projects]);
  return on ? tracks : null;
}
