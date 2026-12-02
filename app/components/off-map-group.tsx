"use client";
import { ViewOffIcon } from "./icons";
import type { ReactNode } from "react";

/**
 * The list's projects out of the map's view, below a heading that sets them
 * apart from those in it.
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
      {/* Between the rows in view and the rest, which keep their own
          dividers above and below it. */}
      <div
        className="flex w-full items-center justify-center gap-1.5 border-b border-border py-2.5 text-xs leading-4.5 font-medium text-muted"
      >
        <ViewOffIcon size={14} aria-hidden="true" className="shrink-0" />
        Ikke synlige på kartet
      </div>
      {/* A list of their own, so a project coming into view is one row
          moving across rather than every row before it moving down. */}
      <ol aria-label={label}>
        {children}
      </ol>
    </>
  );
}
