"use client";
import type { ReactNode } from "react";

/**
 * The list's projects out of the map's view, after those in it. Nothing
 * marks where they start: the order says it.
 */
export default function OffMapGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <>
      {/* A list of their own, so a project coming into view is one row
          moving across rather than every row before it moving down. */}
      <ol aria-label={label}>
        {children}
      </ol>
    </>
  );
}
