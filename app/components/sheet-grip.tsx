/**
 * The handle at the top of every sheet and drawer from a phone's bottom
 * edge. It darkens under a pointer over its strip (`group/handle`).
 * `data-sheet-grip` lets globals.css hide it where it can't be taken hold
 * of (the list at full height).
 */
export function SheetGrip() {
  return (
    <span
      aria-hidden="true"
      data-sheet-grip=""
      className="h-1 w-9 shrink-0 rounded-full bg-ink/15 transition-colors group-hover/handle:bg-ink/25 motion-reduce:transition-none"
    />
  );
}
