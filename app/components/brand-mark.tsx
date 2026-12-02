import { cn } from "../lib/cn";

/**
 * The logo in the header: an elevated railway, drawn isometric. A trough
 * carrying the track runs on through the tile on one hammerhead pier, the T
 * of pier and deck centred in it. It is the app icon (`app/icon.svg`): ink on
 * paper, and paper on ink in dark mode.
 *
 * Hovering its link (a `group`) runs the sleepers along the deck. They loop
 * after one sleeper, so they stop where they started. Motion is all it adds,
 * so reduced motion keeps it still.
 */
// The paths come from an isometric projection of a 64-unit tile; the deck and
// its sleepers run well past the tile's edges, which is what lets them loop.
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={cn("shrink-0 overflow-hidden rounded-none", className)}
      aria-hidden="true"
    >
      <rect width="64" height="64" className="fill-brand" />
      <path
        d="M38.37 51.09L32 54.77L32 32.69L38.37 29.01Z"
        strokeWidth="0.35"
        strokeLinejoin="round"
        className="fill-brand-deck-side stroke-brand-deck-side"
      />
      <path
        d="M25.63 51.09L32 54.77L32 32.69L25.63 29.01ZM42.76 26.48L27.62 35.22L27.62 30.62L42.76 21.88ZM21.24 31.54L27.62 35.22L27.62 30.62L21.24 26.94Z"
        strokeWidth="0.35"
        strokeLinejoin="round"
        className="fill-brand-deck-shade stroke-brand-deck-shade"
      />
      <path
        d="M87.37 48.1L72.24 56.84L72.24 52.7L87.37 43.96Z"
        strokeWidth="0.35"
        strokeLinejoin="round"
        className="fill-brand-deck-side stroke-brand-deck-side"
      />
      <path
        d="M-23.37 1.64L72.24 56.84L72.24 52.7L-23.37 -2.5Z"
        strokeWidth="0.35"
        strokeLinejoin="round"
        className="fill-brand-deck-shade stroke-brand-deck-shade"
      />
      <path d="M-8.24 -11.24L87.37 43.96L72.24 52.7L-23.37 -2.5Z" className="fill-brand-deck" />
      <path
        d="M87.37 43.96L86.1 44.7L86.1 41.94L87.37 41.2ZM-9.51 -10.5L86.1 44.7L86.1 41.94L-9.51 -13.26Z"
        strokeWidth="0.35"
        strokeLinejoin="round"
        className="fill-brand-deck-side stroke-brand-deck-side"
      />
      <path d="M-8.24 -14L87.37 41.2L86.1 41.94L-9.51 -13.26Z" className="fill-brand-deck" />
      <path
        d="M-9.2 -7.69L-17.23 -3.06M-4.02 -4.7L-12.05 -0.07M1.16 -1.71L-6.87 2.92M6.33 1.28L-1.69 5.91M11.51 4.27L3.49 8.9M16.69 7.26L8.67 11.89M21.87 10.25L13.84 14.88M27.05 13.24L19.02 17.87M32.23 16.23L24.2 20.86M37.41 19.22L29.38 23.85M42.59 22.21L34.56 26.84M47.77 25.2L39.74 29.83M52.94 28.19L44.92 32.82M58.12 31.18L50.1 35.81M63.3 34.17L55.27 38.8M68.48 37.16L60.45 41.79M73.66 40.15L65.63 44.78M78.84 43.14L70.81 47.77"
        strokeWidth="1.7"
        className="fill-none stroke-brand-sleeper group-hover:animate-mark-rail motion-reduce:animate-none"
      />
      <path
        d="M-13.22 -8.36L82.39 46.83M-18.39 -5.37L77.22 49.83"
        strokeWidth="1.6"
        className="fill-none stroke-brand"
      />
      <path
        d="M73.51 51.96L72.24 52.7L72.24 49.94L73.51 49.2Z"
        strokeWidth="0.35"
        strokeLinejoin="round"
        className="fill-brand-deck-side stroke-brand-deck-side"
      />
      <path
        d="M-23.37 -2.5L72.24 52.7L72.24 49.94L-23.37 -5.26Z"
        strokeWidth="0.35"
        strokeLinejoin="round"
        className="fill-brand-deck-shade stroke-brand-deck-shade"
      />
      <path d="M-22.1 -6L73.51 49.2L72.24 49.94L-23.37 -5.26Z" className="fill-brand-deck" />
    </svg>
  );
}
