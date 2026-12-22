import { useEffect, useRef } from "react";
import type { Point, Project } from "../lib/data";
import type { useUndo } from "./use-undo";

/** An editor's steps back (`useUndo`) taken along as the project's line is drawn anew, as what's in its draft is. */
export function useStepsRedrawn<T>({ geometry }: Pick<Project, "geometry">, { amend }: Pick<ReturnType<typeof useUndo<T>>, "amend">, along: (was: Point[], now: Point[], step: T) => T) {
  const last = useRef(geometry);
  const latest = useRef({ amend, along });
  useEffect(() => {
    latest.current = { amend, along };
  });
  useEffect(() => {
    const was = last.current;
    if (was === geometry) return;
    last.current = geometry;
    latest.current.amend((step) => latest.current.along(was, geometry, step));
  }, [geometry]);
}
